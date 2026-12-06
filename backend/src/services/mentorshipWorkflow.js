const crypto = require('crypto');
const mongoose = require('mongoose');
const User = require('../models/User');
const FacultyProject = require('../models/FacultyProject');
const FacultyMeeting = require('../models/FacultyMeeting');
const MentorAllocation = require('../models/MentorAllocation');
const MentorRequest = require('../models/MentorRequest');
const MeetingSlotLock = require('../models/MeetingSlotLock');
const approvals = require('../agentic/approvals');
const { emit } = require('../agentic/events');
const { notify } = require('../agentic/tools/notify');
const { makeCtx, AGENTS } = require('../agentic/agents/context');
const { record } = require('../agentic/actionLog');

/**
 * Two-pathway mentorship engagement.
 *
 *   student picks an AI-recommended mentor or browses the real mentor directory
 *        -> MentorRequest (pending)
 *        -> mentor proposes a meeting (mentor_proposed_meeting / awaiting_student_confirmation)
 *        -> student confirms (meeting_confirmed, request accepted)
 *        -> faculty coordinator approves (existing Tier-3 approval, type mentor_allocation)
 *        -> MentorAllocation is created/activated and the Workflow Agent is told to onboard.
 *
 * Cancellation and rescheduling are explicit transitions with a full audit timeline. A confirmed
 * meeting's times are never overwritten by a reschedule request: the proposed change is stored in
 * `pendingChange` and only applied when the other party confirms it.
 */

const AGENT = AGENTS.mentor;
const REQUEST_STATUSES = MentorRequest.REQUEST_STATUSES || ['pending', 'meeting_proposed', 'awaiting_confirmation', 'accepted', 'declined', 'cancelled', 'withdrawn', 'timed_out'];
const MEETING_STATUSES = MentorRequest.MEETING_STATUSES || [];
const ACTIVE_REQUEST_STATUSES = ['pending', 'meeting_proposed', 'awaiting_confirmation'];
const OPEN_ALLOCATION_STATUSES = ['approved', 'allocated'];
const DEFAULT_WINDOW_DAYS = 7;
const MIN_DURATION_MINUTES = 5;
const MAX_DURATION_MINUTES = 480;

function fail(message, status = 400) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function idOf(value) {
  return value == null ? '' : String(value);
}

function plain(doc) {
  return doc && typeof doc.toObject === 'function' ? doc.toObject() : doc;
}

function clean(text, max = 1000) {
  return String(text == null ? '' : text).trim().slice(0, max);
}

function ctxFor(request, user, correlationId = null) {
  return makeCtx(AGENT, {
    trigger: user ? { type: 'user', ref: idOf(user.id) } : { type: 'event', ref: 'mentorship.workflow' },
    projectId: request?.projectId || null,
    applicationId: request?.applicationId || null,
    correlationId,
  });
}

function versionOf(request) {
  return (Array.isArray(request.timeline) ? request.timeline.length : 0) + 1;
}

function timelineEntry({ action, from = null, to = null, user = null, note = '', meta = {} }) {
  return {
    at: new Date(),
    action,
    from,
    to,
    byUserId: user ? idOf(user.id) : null,
    byRole: user ? user.role || null : null,
    note: clean(note, 500),
    meta,
  };
}

/** Request status implied by a meeting state. Keeps the two state machines consistent. */
function requestStatusForMeeting(meetingStatus) {
  switch (meetingStatus) {
    case 'pending_mentor_response':
      return 'pending';
    case 'mentor_proposed_meeting':
    case 'awaiting_student_confirmation':
      return 'meeting_proposed';
    case 'reschedule_requested':
    case 'awaiting_mentor_confirmation':
      return 'awaiting_confirmation';
    case 'meeting_confirmed':
    case 'meeting_completed':
      return 'accepted';
    case 'declined':
      return 'declined';
    case 'cancelled':
    case 'expired':
      return 'cancelled';
    default:
      return 'pending';
  }
}

/** Strict but friendly time validation. Returns UTC instants; the UI is responsible for display. */
function validateMeetingTimes({ startUtc, endUtc, now = new Date() }) {
  const start = new Date(startUtc);
  const end = new Date(endUtc);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw fail('Choose a valid date and time.');
  if (end <= start) throw fail('The meeting must end after it starts.');
  if (start.getTime() < now.getTime() - 60_000) throw fail('Choose a time in the future.');
  const duration = (end.getTime() - start.getTime()) / 60_000;
  if (duration < MIN_DURATION_MINUTES || duration > MAX_DURATION_MINUTES) {
    throw fail(`A meeting must last between ${MIN_DURATION_MINUTES} minutes and ${MAX_DURATION_MINUTES / 60} hours.`);
  }
  return { start, end, durationMinutes: Math.round(duration) };
}

/** Confirmed meetings only. A proposal does not block anyone's calendar; a confirmed booking does. */
async function assertNoConflict({ attendeeUserIds, start, end, excludeMeetingId = null }) {
  const clause = {
    attendeeUserIds: { $in: attendeeUserIds.map(String) },
    outcome: { $ne: 'cancelled' },
    startUtc: { $lt: end },
    endUtc: { $gt: start },
    $or: [
      { meetingWorkflowStatus: { $in: ['meeting_confirmed', 'meeting_completed'] } },
      { meetingWorkflowStatus: null, invitationStatus: { $in: ['Sent', 'Confirmed', 'Accepted'] } },
    ],
  };
  if (excludeMeetingId) clause.id = { $ne: excludeMeetingId };
  const clash = await FacultyMeeting.findOne(clause).select('id title startUtc endUtc attendeeUserIds').lean();
  if (clash) throw fail('That time overlaps a meeting one of you already has confirmed. Please choose another slot.');

  // A second confirmed/pending change on the same request must not collide either.
  const pending = await FacultyMeeting.findOne({
    mentorRequestId: { $exists: true, $ne: null },
    meetingWorkflowStatus: 'meeting_confirmed',
    startUtc: { $lt: end },
    endUtc: { $gt: start },
    attendeeUserIds: { $in: attendeeUserIds.map(String) },
    ...(excludeMeetingId ? { id: { $ne: excludeMeetingId } } : {}),
  }).select('id').lean();
  if (pending) throw fail('That time overlaps a confirmed mentorship meeting. Please choose another slot.');
}

async function acquireMeetingSlotLocks(attendeeUserIds, meetingId) {
  const now = new Date();
  const ownerToken = crypto.randomBytes(16).toString('hex');
  const acquired = [];
  const expiresAt = new Date(now.getTime() + 30_000);

  for (const attendeeId of [...new Set(attendeeUserIds.map(String).filter(Boolean))].sort()) {
    const id = `meeting-confirm:${attendeeId}`;
    try {
      const claimed = await MeetingSlotLock.findOneAndUpdate(
        { id, $or: [{ expiresAt: { $exists: false } }, { expiresAt: { $lte: now } }] },
        { $set: { id, ownerToken, meetingId, expiresAt } },
        { upsert: true, returnDocument: 'after' }
      ).lean();
      if (!claimed || idOf(claimed.ownerToken) !== ownerToken) throw fail('Another meeting confirmation is in progress. Please retry.', 409);
      acquired.push(id);
    } catch (error) {
      await releaseMeetingSlotLocks(acquired, ownerToken);
      if (error && (error.code === 11000 || /duplicate/i.test(error.message))) {
        throw fail('Another meeting confirmation is in progress. Please retry.', 409);
      }
      throw error;
    }
  }
  return { ownerToken, acquired };
}

async function releaseMeetingSlotLocks(lockIds, ownerToken) {
  for (const id of lockIds) {
    await MeetingSlotLock.deleteOne({ id, ownerToken });
  }
}

async function mentorCapacity(mentorUserId, excludeProjectId = null) {
  const mentor = await User.findOne({ _id: idOf(mentorUserId), role: 'mentor', status: 'active', isSoftDeleted: { $ne: true } })
    .select('_id name email profile')
    .lean();
  if (!mentor) throw fail('That mentor account is not available.', 404);
  if (mentor.profile?.availability === 'unavailable') throw fail('That mentor is not accepting new startups right now.', 409);
  const capacity = Number(mentor.profile?.maxMentees ?? mentor.profile?.capacity ?? 3);
  const allocated = await MentorAllocation.countDocuments({
    allocatedMentorUserId: idOf(mentor._id),
    status: { $in: OPEN_ALLOCATION_STATUSES },
    ...(excludeProjectId ? { projectId: { $ne: excludeProjectId } } : {}),
  });
  const reserved = await MentorRequest.countDocuments({
    mentorUserId: idOf(mentor._id),
    status: 'accepted',
    allocationId: null,
    ...(excludeProjectId ? { projectId: { $ne: excludeProjectId } } : {}),
  });
  const load = allocated + reserved;
  return { mentor, capacity, load, free: capacity - load };
}

async function coordinatorFor(project) {
  if (!project) return { userIds: [], names: [] };
  const ids = [project.coordinatorUserId].filter(Boolean).map(String);
  if (!ids.length) return { userIds: [], names: [] };
  const users = await User.find({ _id: { $in: ids }, status: 'active', isSoftDeleted: { $ne: true } }).select('_id name').lean();
  return { userIds: users.map((u) => idOf(u._id)), names: users.map((u) => u.name) };
}

async function loadProject(projectId) {
  const project = await FacultyProject.findOne({ id: String(projectId) }).lean();
  if (!project) throw fail('This startup record was not found.', 404);
  return project;
}

async function loadRequest(requestId) {
  if (!mongoose.isValidObjectId(String(requestId || ''))) throw fail('This mentorship request was not found.', 404);
  const request = await MentorRequest.findById(requestId).lean();
  if (!request) throw fail('This mentorship request was not found.', 404);
  return request;
}

function assertParty(request, user) {
  const uid = idOf(user?.id);
  if (!uid) throw fail('Sign in to continue.', 401);
  if (idOf(request.mentorUserId) === uid) return 'mentor';
  if (idOf(request.studentUserId) === uid) return 'student';
  throw fail('You do not have permission to change this mentorship request.', 403);
}

async function pushTimeline(requestId, entry, extra = {}) {
  await MentorRequest.updateOne({ _id: requestId }, { $push: { timeline: entry }, $set: { ...extra } });
}

// ---------------------------------------------------------------------------
// 1. Request creation (both pathways)
// ---------------------------------------------------------------------------

async function createRequest({
  projectId,
  mentorUserId,
  studentUserId,
  studentName = '',
  pathway = 'student_selected',
  message = '',
  requestedExpertise = [],
  reasons = [],
  score = 0,
  rank = 1,
  dueAt = null,
  actor = null,
}) {
  if (!['ai_recommended', 'student_selected'].includes(pathway)) throw fail('Choose a valid mentorship pathway.');
  const project = await loadProject(projectId);
  if (idOf(project.mentorUserId) === idOf(mentorUserId)) throw fail('This mentor is already assigned to this startup.', 409);

  const capacity = await mentorCapacity(mentorUserId, project.id);
  if (capacity.free <= 0) throw fail('That mentor is at capacity right now. Please choose another mentor.', 409);

  const desiredDue = dueAt ? new Date(dueAt) : new Date(Date.now() + DEFAULT_WINDOW_DAYS * 86_400_000);
  const expertise = (Array.isArray(requestedExpertise) ? requestedExpertise : [])
    .map((e) => clean(e, 80))
    .filter(Boolean)
    .slice(0, 12);

  let request = await MentorRequest.findOne({ projectId: project.id, mentorUserId: idOf(mentorUserId) });
  if (request && ACTIVE_REQUEST_STATUSES.includes(request.status)) {
    throw fail('There is already an open mentorship request for this mentor and startup.', 409);
  }

  const initialTimeline = timelineEntry({
    action: 'request.created',
    to: 'pending',
    user: actor || { id: studentUserId, role: 'student' },
    note: message,
    meta: { pathway },
  });

  if (request) {
    request = await MentorRequest.findOneAndUpdate(
      { _id: request._id },
      {
        $set: {
          applicationId: project.applicationId || null,
          projectTitle: project.title,
          mentorName: capacity.mentor.name || '',
          mentorEmail: capacity.mentor.email || '',
          studentUserId: idOf(studentUserId),
          studentName: clean(studentName, 120),
          initiatedByUserId: idOf(actor?.id || studentUserId),
          pathway,
          message: clean(message, 1000),
          requestedExpertise: expertise.length ? expertise : [project.domain].filter(Boolean),
          rank,
          score,
          reasons: (Array.isArray(reasons) ? reasons : []).map((r) => clean(r, 240)).slice(0, 8),
          status: 'pending',
          meetingStatus: 'pending_mentor_response',
          meetingId: null,
          allocationId: null,
          coordinatorApprovalId: null,
          requestedAt: new Date(),
          dueAt: desiredDue,
          respondedAt: null,
          mentorProposedAt: null,
          studentConfirmedAt: null,
          mentorConfirmedAt: null,
          activatedAt: null,
          cancelledAt: null,
          cancelledByUserId: null,
          cancelReason: '',
          responseNote: '',
        },
        $inc: { attempt: 1 },
        $push: { timeline: initialTimeline },
      },
      { returnDocument: 'after' }
    ).lean();
  } else {
    request = plain(
      await MentorRequest.create({
        projectId: project.id,
        applicationId: project.applicationId || null,
        projectTitle: project.title,
        mentorUserId: idOf(mentorUserId),
        mentorName: capacity.mentor.name || '',
        mentorEmail: capacity.mentor.email || '',
        studentUserId: idOf(studentUserId),
        studentName: clean(studentName, 120),
        initiatedByUserId: idOf(actor?.id || studentUserId),
        pathway,
        message: clean(message, 1000),
        requestedExpertise: expertise.length ? expertise : [project.domain].filter(Boolean),
        rank,
        score,
        reasons: (Array.isArray(reasons) ? reasons : []).map((r) => clean(r, 240)).slice(0, 8),
        status: 'pending',
        meetingStatus: 'pending_mentor_response',
        requestedAt: new Date(),
        dueAt: desiredDue,
        timeline: [initialTimeline],
      })
    );
  }

  const requestId = idOf(request._id);
  const coord = await coordinatorFor(project);
  const ctx = ctxFor(request, actor || { id: studentUserId, role: 'student' });
  await notify(ctx, {
    key: `mentorship:${requestId}:created`,
    userIds: [idOf(mentorUserId)],
    title: `Mentorship request: ${project.title}`,
    message: `${request.studentName || 'A founder'} asked you to mentor ${project.title}. Propose a first meeting time to continue; the request is not an allocation until the meeting is confirmed and the coordinator approves it.`,
    link: '/workspace/mentor/dashboard',
    kind: 'mentor_request',
    severity: 'action',
    projectId: project.id,
    action: 'mentor.request',
    logSummary: `${AGENT} sent a ${pathway === 'ai_recommended' ? 'recommended' : 'student-selected'} mentorship request to ${capacity.mentor.name} for ${project.title}.`,
  });
  if (coord.userIds.length) {
    await notify(ctx, {
      key: `mentorship:${requestId}:created:coordinator`,
      userIds: coord.userIds,
      title: `New mentorship request: ${project.title}`,
      message: `${request.studentName || 'A founder'} requested ${capacity.mentor.name} as mentor. The mentor will propose a meeting; a coordinator approval will follow the confirmed meeting.`,
      link: '/workspace/faculty/coordinator',
      kind: 'mentor_request',
      severity: 'info',
      projectId: project.id,
      logSummary: `${AGENT} told the coordinator about the mentorship request for ${project.title}.`,
    });
  }

  await emit('mentor.request.created', {
    aggregateId: project.id,
    projectId: project.id,
    applicationId: project.applicationId || null,
    actorId: idOf(actor?.id || studentUserId),
    payload: { mentorUserId: idOf(mentorUserId), requestId, pathway },
    dedupe: `${requestId}:${request.attempt || 1}`,
  });

  return request;
}

// ---------------------------------------------------------------------------
// 2. Mentor proposes a meeting (the only way a mentor can "accept")
// ---------------------------------------------------------------------------

async function proposeMeeting({ requestId, user, startUtc, endUtc, agenda = '', mode = 'Online', location = '', timeZone = 'Asia/Kolkata' }) {
  const request = await loadRequest(requestId);
  if (assertParty(request, user) !== 'mentor') throw fail('Only the requested mentor can propose a meeting.', 403);
  if (['accepted', 'declined', 'cancelled', 'withdrawn', 'timed_out'].includes(request.status)) {
    throw fail(`This request is already ${request.status.replace(/_/g, ' ')}.`, 409);
  }
  if (request.status === 'pending' && new Date(request.dueAt) < new Date()) throw fail('This request has expired.', 410);
  const times = validateMeetingTimes({ startUtc, endUtc });
  const project = await loadProject(request.projectId);
  // Agent-created requests are addressed to the project owner; resolve them when the mentor proposes.
  if (!request.studentUserId) {
    request.studentUserId = idOf(project.ownerUserId);
    request.studentName = request.studentName || project.leadStudent || '';
    if (request.studentUserId) await MentorRequest.updateOne({ _id: request._id }, { $set: { studentUserId: request.studentUserId, studentName: request.studentName } });
  }
  if (!request.studentUserId) throw fail('This request is not linked to a founder account, so a meeting cannot be confirmed.', 409);
  const attendeeUserIds = [idOf(request.studentUserId), idOf(request.mentorUserId)].filter(Boolean);
  await assertNoConflict({ attendeeUserIds, start: times.start, end: times.end, excludeMeetingId: request.meetingId || null });

  const meetingId = request.meetingId || `mtg-${requestId}`;
  const existing = await FacultyMeeting.findOne({ id: meetingId }).lean();
  const confirmedAlready = existing && existing.meetingWorkflowStatus === 'meeting_confirmed';
  const change = {
    startUtc: times.start,
    endUtc: times.end,
    durationMinutes: times.durationMinutes,
    agenda: clean(agenda, 2000) || existing?.agenda || '',
    mode: clean(mode, 40) || 'Online',
    location: clean(location, 500) || existing?.meetingLinkOrLocation || '',
    timeZone: clean(timeZone, 80) || 'Asia/Kolkata',
    byUserId: idOf(user.id),
    byRole: 'mentor',
    requestedAt: new Date(),
  };

  const fields = {
    title: `Mentorship kick-off: ${request.projectTitle}`,
    projectId: request.projectId,
    projectTitle: request.projectTitle,
    participants: [request.studentName || 'Founder', request.mentorName || 'Mentor'],
    date: times.start.toISOString().slice(0, 10),
    startTime: times.start.toISOString().slice(11, 16),
    durationMinutes: times.durationMinutes,
    timeZone: change.timeZone,
    meetingType: 'Mentorship',
    agenda: change.agenda,
    meetingProvider: change.mode,
    meetingLinkOrLocation: change.location,
    invitationStatus: 'Proposed',
    source: 'mentorship_workflow',
    kind: 'mentorship',
    mentorRequestId: requestId,
    attendeeUserIds,
    meetingWorkflowStatus: 'awaiting_student_confirmation',
    proposedByUserId: idOf(user.id),
    proposedByRole: 'mentor',
    proposedStartUtc: times.start,
    proposedEndUtc: times.end,
    pendingChange: confirmedAlready ? change : null,
    calendarSyncStatus: 'not_applicable',
    outcome: 'pending',
  };
  // First proposal: the times ARE the proposal. For a reschedule the confirmed times stay in place.
  if (!confirmedAlready) {
    fields.startUtc = times.start;
    fields.endUtc = times.end;
  }

  const meeting = await FacultyMeeting.findOneAndUpdate(
    { id: meetingId },
    {
      $set: fields,
      $setOnInsert: { id: meetingId, dedupeKey: `mentorship:${requestId}`, responses: {}, rescheduleCount: 0 },
    },
    { upsert: true, returnDocument: 'after' }
  ).lean();

  const version = versionOf(request);
  await pushTimeline(
    request._id,
    timelineEntry({
      action: confirmedAlready ? 'meeting.reschedule_proposed' : 'meeting.proposed',
      from: request.meetingStatus,
      to: 'awaiting_student_confirmation',
      user,
      note: agenda,
      meta: { meetingId, startUtc: times.start.toISOString(), endUtc: times.end.toISOString() },
    }),
    {
      status: 'meeting_proposed',
      meetingStatus: 'awaiting_student_confirmation',
      meetingId,
      mentorProposedAt: new Date(),
      dueAt: new Date(Date.now() + DEFAULT_WINDOW_DAYS * 86_400_000),
    }
  );

  const ctx = ctxFor(request, user);
  await notify(ctx, {
    key: `mentorship:${requestId}:meeting-proposed:${version}`,
    userIds: [idOf(request.studentUserId)],
    title: `Meeting proposed: ${request.projectTitle}`,
    message: `${request.mentorName || 'Your mentor'} proposed a first meeting. Open the request to confirm it or ask for another time.`,
    link: '/workspace/student/mentorship',
    kind: 'meeting',
    severity: 'action',
    projectId: request.projectId,
    logSummary: `${AGENT} recorded ${request.mentorName}'s proposed meeting for ${request.projectTitle}.`,
  });

  await emit('mentor.meeting.proposed', {
    aggregateId: request.projectId,
    projectId: request.projectId,
    applicationId: request.applicationId || null,
    actorId: idOf(user.id),
    payload: { mentorUserId: idOf(request.mentorUserId), requestId, meetingId, startUtc: times.start.toISOString(), endUtc: times.end.toISOString() },
    dedupe: `${requestId}:${version}`,
  });

  await record({
    agent: AGENT,
    action: 'meeting.schedule',
    tier: 2,
    status: 'success',
    trigger: { type: 'user', ref: idOf(user.id) },
    projectId: request.projectId,
    summary: `${AGENT} recorded a proposed mentorship meeting for ${request.projectTitle}; the student must confirm it.`,
    result: { requestId, meetingId, startUtc: times.start.toISOString(), endUtc: times.end.toISOString() },
    audience: { userIds: [idOf(request.studentUserId)], roles: ['faculty'] },
  });

  return { request: await loadRequest(requestId), meeting };
}

// ---------------------------------------------------------------------------
// 3. Confirm a proposed meeting (either direction)
// ---------------------------------------------------------------------------

async function confirmMeeting({ requestId, user }) {
  const request = await loadRequest(requestId);
  const role = assertParty(request, user);
  const meeting = request.meetingId ? await FacultyMeeting.findOne({ id: request.meetingId }).lean() : null;
  if (!meeting) throw fail('There is no proposed meeting to confirm yet.', 409);

  const waitingFor = meeting.meetingWorkflowStatus === 'awaiting_student_confirmation'
    ? 'student'
    : meeting.meetingWorkflowStatus === 'awaiting_mentor_confirmation'
      ? 'mentor'
      : meeting.meetingWorkflowStatus === 'reschedule_requested'
        ? (meeting.pendingChange?.byRole === 'student' ? 'mentor' : 'student')
        : null;
  if (!waitingFor) throw fail('This meeting is not waiting for a confirmation.', 409);
  if (waitingFor !== role) throw fail(`This meeting is waiting for the ${waitingFor} to confirm it.`, 403);
  if (idOf(meeting.pendingChange?.byUserId) === idOf(user.id) && meeting.meetingWorkflowStatus === 'reschedule_requested') {
    throw fail('You proposed this change. The other person must confirm it.', 403);
  }

  const attendeeUserIds = meeting.attendeeUserIds || [idOf(request.studentUserId), idOf(request.mentorUserId)];
  const lock = await acquireMeetingSlotLocks(attendeeUserIds, meeting.id);
  let updatedMeeting;
  let times;
  let change;
  try {
    const lockedMeeting = await FacultyMeeting.findOne({ id: meeting.id }).lean();
    if (!lockedMeeting) throw fail('There is no proposed meeting to confirm yet.', 409);
    const lockedWaitingFor = lockedMeeting.meetingWorkflowStatus === 'awaiting_student_confirmation'
      ? 'student'
      : lockedMeeting.meetingWorkflowStatus === 'awaiting_mentor_confirmation'
        ? 'mentor'
        : lockedMeeting.meetingWorkflowStatus === 'reschedule_requested'
          ? (lockedMeeting.pendingChange?.byRole === 'student' ? 'mentor' : 'student')
          : null;
    if (!lockedWaitingFor) throw fail('This meeting is not waiting for a confirmation.', 409);
    if (lockedWaitingFor !== role) throw fail(`This meeting is waiting for the ${lockedWaitingFor} to confirm it.`, 403);
    if (idOf(lockedMeeting.pendingChange?.byUserId) === idOf(user.id) && lockedMeeting.meetingWorkflowStatus === 'reschedule_requested') {
      throw fail('You proposed this change. The other person must confirm it.', 403);
    }

    change = lockedMeeting.pendingChange || null;
    const start = change ? new Date(change.startUtc) : new Date(lockedMeeting.startUtc || lockedMeeting.proposedStartUtc);
    const end = change ? new Date(change.endUtc) : new Date(lockedMeeting.endUtc || lockedMeeting.proposedEndUtc);
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) throw fail('The proposed time is incomplete. Ask the mentor to propose it again.', 409);
    times = validateMeetingTimes({ startUtc: start, endUtc: end });
    await assertNoConflict({
      attendeeUserIds,
      start: times.start,
      end: times.end,
      excludeMeetingId: lockedMeeting.id,
    });

    const confirmedBy = [...new Set([...(lockedMeeting.confirmedByUserIds || []).map(String), idOf(user.id)])];
    updatedMeeting = await FacultyMeeting.findOneAndUpdate(
      { id: lockedMeeting.id, meetingWorkflowStatus: lockedMeeting.meetingWorkflowStatus },
      {
        $set: {
          startUtc: times.start,
          endUtc: times.end,
          date: times.start.toISOString().slice(0, 10),
          startTime: times.start.toISOString().slice(11, 16),
          durationMinutes: times.durationMinutes,
          agenda: change?.agenda || lockedMeeting.agenda || '',
          meetingProvider: change?.mode || lockedMeeting.meetingProvider || 'Online',
          meetingLinkOrLocation: change?.location || lockedMeeting.meetingLinkOrLocation || '',
          timeZone: change?.timeZone || lockedMeeting.timeZone || 'Asia/Kolkata',
          meetingWorkflowStatus: 'meeting_confirmed',
          invitationStatus: 'Confirmed',
          outcome: 'pending',
          confirmedByUserIds: confirmedBy,
          pendingChange: null,
          proposedStartUtc: null,
          proposedEndUtc: null,
        },
        ...(change
          ? {
              $inc: { rescheduleCount: 1 },
              $push: {
                rescheduleHistory: {
                  at: new Date(),
                  byUserId: change.byUserId || null,
                  byRole: change.byRole || null,
                  reason: change.reason || '',
                  fromStartUtc: lockedMeeting.startUtc,
                  fromEndUtc: lockedMeeting.endUtc,
                  toStartUtc: times.start,
                  toEndUtc: times.end,
                },
              },
            }
          : {}),
      },
      { returnDocument: 'after' }
    ).lean();
    if (!updatedMeeting) throw fail('This meeting was just confirmed or changed by someone else.', 409);
  } catch (error) {
    await releaseMeetingSlotLocks(lock.acquired, lock.ownerToken);
    throw error;
  }
  await releaseMeetingSlotLocks(lock.acquired, lock.ownerToken);

  const version = versionOf(request);
  const nowFields = {
    status: 'accepted',
    meetingStatus: 'meeting_confirmed',
    meetingId: meeting.id,
    respondedAt: request.respondedAt || new Date(),
    ...[role === 'student' ? { studentConfirmedAt: new Date() } : { mentorConfirmedAt: new Date() }],
  };
  await pushTimeline(
    request._id,
    timelineEntry({
      action: change ? 'meeting.reschedule_confirmed' : 'meeting.confirmed',
      from: request.meetingStatus,
      to: 'meeting_confirmed',
      user,
      meta: { meetingId: meeting.id, startUtc: times.start.toISOString(), endUtc: times.end.toISOString() },
    }),
    nowFields
  );

  // Coordinator approval is still required before a MentorAllocation exists. An already-active
  // mentorship keeps its original approval when its meetings are later rescheduled.
  const project = await loadProject(request.projectId);
  const coord = await coordinatorFor(project);
  const versionAtConfirm = version;
  let approvalId = null;
  if (!request.allocationId) {
    const { approval } = await approvals.request({
      type: 'mentor_allocation',
      action: 'mentor.confirm_allocation',
      title: `Confirm mentor allocation: ${request.mentorName} for ${request.projectTitle}`,
      summary: `${request.mentorName} and the founder confirmed a first meeting. Approve the formal mentor allocation.`,
      requestedBy: AGENT,
      assignedRoles: ['faculty'],
      assignedUserIds: coord.userIds,
      projectId: request.projectId,
      applicationId: request.applicationId || null,
      subjectId: requestId,
      evidence: {
        source: 'mentorship_request',
        pathway: request.pathway,
        requestId,
        meetingId: meeting.id,
        meetingStartUtc: times.start.toISOString(),
        meetingEndUtc: times.end.toISOString(),
        mentor: { userId: request.mentorUserId, name: request.mentorName, score: request.score, reasons: request.reasons },
        startup: { id: project.id, title: project.title, domain: project.domain, stage: project.stage },
        timeline: [...(request.timeline || []), timelineEntry({ action: 'meeting.confirmed', to: 'meeting_confirmed', user })].slice(-8),
      },
      payload: {
        source: 'mentorship_request',
        requestId,
        meetingId: meeting.id,
        projectId: request.projectId,
        mentorUserId: request.mentorUserId,
        mentorName: request.mentorName,
        studentUserId: request.studentUserId,
      },
    });
    approvalId = idOf(approval._id);
    await MentorRequest.updateOne({ _id: request._id }, { $set: { coordinatorApprovalId: approvalId } });
  }

  const ctx = ctxFor(request, user);
  const otherId = role === 'student' ? request.mentorUserId : request.studentUserId;
  await notify(ctx, {
    key: `mentorship:${requestId}:meeting-confirmed:${versionAtConfirm}`,
    userIds: [otherId].filter(Boolean),
    title: `Meeting confirmed: ${request.projectTitle}`,
    message: request.allocationId
      ? 'The new mentorship meeting time is confirmed.'
      : 'The first mentorship meeting is confirmed. The coordinator has been asked to approve the formal mentor allocation.',
    link: role === 'student' ? '/workspace/mentor/dashboard' : '/workspace/student/mentorship',
    kind: 'meeting',
    severity: 'info',
    projectId: request.projectId,
    logSummary: request.allocationId
      ? `${AGENT} confirmed a rescheduled mentorship meeting for ${request.projectTitle}.`
      : `${AGENT} confirmed the first mentorship meeting for ${request.projectTitle}; coordinator approval is pending.`,
  });
  if (!request.allocationId && coord.userIds.length) {
    await notify(ctx, {
      key: `mentorship:${requestId}:approval-requested:${versionAtConfirm}`,
      userIds: coord.userIds,
      title: `Approve mentor allocation: ${request.projectTitle}`,
      message: `${request.mentorName} and the founder confirmed a meeting. Review the request and approve the formal allocation.`,
      link: '/workspace/faculty/coordinator',
      kind: 'approval',
      severity: 'action',
      projectId: request.projectId,
      logSummary: `${AGENT} asked the coordinator to approve the mentorship allocation for ${request.projectTitle}.`,
    });
  }

  await emit('mentor.meeting.confirmed', {
    aggregateId: request.projectId,
    projectId: request.projectId,
    applicationId: request.applicationId || null,
    actorId: idOf(user.id),
    payload: { mentorUserId: idOf(request.mentorUserId), requestId, meetingId: meeting.id },
    dedupe: `${requestId}:${versionAtConfirm}`,
  });

  return { request: await loadRequest(requestId), meeting: updatedMeeting, approvalId };
}

// ---------------------------------------------------------------------------
// 4. Reschedule / cancel / decline
// ---------------------------------------------------------------------------

async function requestReschedule({ requestId, user, startUtc, endUtc, reason = '' }) {
  const request = await loadRequest(requestId);
  const role = assertParty(request, user);
  if (['cancelled', 'declined', 'withdrawn', 'timed_out'].includes(request.status)) throw fail('This request is already closed.', 409);
  const meeting = request.meetingId ? await FacultyMeeting.findOne({ id: request.meetingId }).lean() : null;
  if (!meeting) throw fail('There is no meeting to reschedule yet.', 409);
  if (['cancelled', 'held', 'no_show'].includes(meeting.outcome)) throw fail('This meeting is already closed and cannot be rescheduled.', 409);
  const times = validateMeetingTimes({ startUtc, endUtc });
  await assertNoConflict({
    attendeeUserIds: meeting.attendeeUserIds || [idOf(request.studentUserId), idOf(request.mentorUserId)],
    start: times.start,
    end: times.end,
    excludeMeetingId: meeting.id,
  });

  const change = {
    startUtc: times.start,
    endUtc: times.end,
    durationMinutes: times.durationMinutes,
    byUserId: idOf(user.id),
    byRole: role,
    reason: clean(reason, 500),
    requestedAt: new Date(),
  };
  await FacultyMeeting.updateOne(
    { id: meeting.id },
    {
      $set: {
        pendingChange: change,
        meetingWorkflowStatus: 'reschedule_requested',
        proposedByUserId: idOf(user.id),
        proposedByRole: role,
        proposedStartUtc: times.start,
        proposedEndUtc: times.end,
      },
    }
  );

  const version = versionOf(request);
  await pushTimeline(
    request._id,
    timelineEntry({
      action: 'meeting.reschedule_requested',
      from: request.meetingStatus,
      to: 'reschedule_requested',
      user,
      note: reason,
      meta: { meetingId: meeting.id, startUtc: times.start.toISOString(), endUtc: times.end.toISOString() },
    }),
    { status: 'awaiting_confirmation', meetingStatus: 'reschedule_requested' }
  );

  const otherId = role === 'student' ? request.mentorUserId : request.studentUserId;
  const ctx = ctxFor(request, user);
  await notify(ctx, {
    key: `mentorship:${requestId}:reschedule:${version}`,
    userIds: [otherId].filter(Boolean),
    title: `New time proposed: ${request.projectTitle}`,
    message: `${user.name || (role === 'student' ? 'The founder' : 'The mentor')} asked to move the mentorship meeting${reason ? `: ${reason}` : '.'} Confirm the new time or propose another.`,
    link: role === 'student' ? '/workspace/mentor/dashboard' : '/workspace/student/mentorship',
    kind: 'meeting',
    severity: 'action',
    projectId: request.projectId,
    logSummary: `${AGENT} recorded a reschedule request for ${request.projectTitle}.`,
  });
  await emit('mentor.meeting.rescheduled', {
    aggregateId: request.projectId,
    projectId: request.projectId,
    applicationId: request.applicationId || null,
    actorId: idOf(user.id),
    payload: { mentorUserId: idOf(request.mentorUserId), requestId, meetingId: meeting.id },
    dedupe: `${requestId}:${version}`,
  });
  return { request: await loadRequest(requestId), meeting: await FacultyMeeting.findOne({ id: meeting.id }).lean() };
}

async function cancelRequest({ requestId, user, reason = '' }) {
  const request = await loadRequest(requestId);
  const role = assertParty(request, user);
  if (['cancelled', 'declined', 'withdrawn'].includes(request.status)) return { request, already: true };
  const allocation = await MentorAllocation.findOne({ projectId: request.projectId, allocatedMentorUserId: request.mentorUserId, status: { $in: OPEN_ALLOCATION_STATUSES } }).lean();
  if (allocation) throw fail('This mentorship is already active. Ask your faculty coordinator to change it.', 409);

  const version = versionOf(request);
  await MentorRequest.updateOne(
    { _id: request._id },
    {
      $set: { status: 'cancelled', meetingStatus: 'cancelled', cancelledAt: new Date(), cancelledByUserId: idOf(user.id), cancelReason: clean(reason, 500) },
      $push: { timeline: timelineEntry({ action: 'request.cancelled', from: request.status, to: 'cancelled', user, note: reason }) },
    }
  );
  if (request.meetingId) {
    await FacultyMeeting.updateOne(
      { id: request.meetingId, outcome: { $ne: 'cancelled' } },
      { $set: { outcome: 'cancelled', outcomeAt: new Date(), cancelledAt: new Date(), cancelledBy: idOf(user.id), meetingWorkflowStatus: 'cancelled', invitationStatus: 'Cancelled', pendingChange: null } }
    );
  }

  const otherId = role === 'student' ? request.mentorUserId : request.studentUserId;
  const project = await FacultyProject.findOne({ id: request.projectId }).select('coordinatorUserId').lean();
  const coord = await coordinatorFor(project);
  const ctx = ctxFor(request, user);
  await notify(ctx, {
    key: `mentorship:${requestId}:cancelled:${version}`,
    userIds: [otherId].filter(Boolean),
    title: `Mentorship request cancelled: ${request.projectTitle}`,
    message: `${user.name || 'The other party'} cancelled the mentorship request${reason ? `: ${reason}` : '.'}`,
    link: role === 'student' ? '/workspace/mentor/dashboard' : '/workspace/student/mentorship',
    kind: 'status',
    severity: 'info',
    projectId: request.projectId,
    logSummary: `${AGENT} recorded that the mentorship request for ${request.projectTitle} was cancelled.`,
  });
  if (coord.userIds.length) {
    await notify(ctx, {
      key: `mentorship:${requestId}:cancelled:coordinator`,
      userIds: coord.userIds,
      title: `Mentorship request cancelled: ${request.projectTitle}`,
      message: `${request.studentName || 'The founder'} and ${request.mentorName || 'the mentor'} will not proceed. No allocation was created.`,
      link: '/workspace/faculty/coordinator',
      kind: 'status',
      severity: 'info',
      projectId: request.projectId,
      logSummary: `${AGENT} told the coordinator that the mentorship request for ${request.projectTitle} was cancelled.`,
    });
  }
  await emit('mentor.request.cancelled', {
    aggregateId: request.projectId,
    projectId: request.projectId,
    applicationId: request.applicationId || null,
    actorId: idOf(user.id),
    payload: { mentorUserId: idOf(request.mentorUserId), requestId },
    dedupe: `${requestId}:${version}`,
  });
  return { request: await loadRequest(requestId) };
}

async function declineRequest({ requestId, user, reason = '' }) {
  const request = await loadRequest(requestId);
  if (assertParty(request, user) !== 'mentor') throw fail('Only the requested mentor can decline this request.', 403);
  if (request.status !== 'pending' && request.status !== 'meeting_proposed' && request.status !== 'awaiting_confirmation') {
    throw fail(`This request is already ${request.status.replace(/_/g, ' ')}.`, 409);
  }
  const version = versionOf(request);
  await MentorRequest.updateOne(
    { _id: request._id },
    {
      $set: { status: 'declined', meetingStatus: 'declined', respondedAt: new Date(), responseNote: clean(reason, 500) },
      $push: { timeline: timelineEntry({ action: 'request.declined', from: request.status, to: 'declined', user, note: reason }) },
    }
  );
  if (request.meetingId) {
    await FacultyMeeting.updateOne(
      { id: request.meetingId, outcome: { $ne: 'cancelled' } },
      { $set: { outcome: 'cancelled', outcomeAt: new Date(), meetingWorkflowStatus: 'declined', invitationStatus: 'Declined', pendingChange: null, cancelledAt: new Date(), cancelledBy: idOf(user.id) } }
    );
  }
  const project = await FacultyProject.findOne({ id: request.projectId }).select('coordinatorUserId').lean();
  const coord = await coordinatorFor(project);
  const ctx = ctxFor(request, user);
  await notify(ctx, {
    key: `mentorship:${requestId}:declined:${version}`,
    userIds: [request.studentUserId].filter(Boolean),
    title: `Mentorship request declined: ${request.projectTitle}`,
    message: `${request.mentorName || 'The mentor'} cannot take this mentorship${reason ? `: ${reason}` : '.'} Choose another mentor from your recommendations.`,
    link: '/workspace/student/mentorship',
    kind: 'status',
    severity: 'info',
    projectId: request.projectId,
    logSummary: `${AGENT} recorded ${request.mentorName}'s decline for ${request.projectTitle}.`,
  });
  if (coord.userIds.length) {
    await notify(ctx, {
      key: `mentorship:${requestId}:declined:coordinator`,
      userIds: coord.userIds,
      title: `Mentor declined: ${request.projectTitle}`,
      message: `${request.mentorName} declined the mentorship request. The founder can choose another mentor.`,
      link: '/workspace/faculty/coordinator',
      kind: 'status',
      severity: 'info',
      projectId: request.projectId,
      logSummary: `${AGENT} told the coordinator that ${request.mentorName} declined ${request.projectTitle}.`,
    });
  }
  await emit('mentor.request.declined', {
    aggregateId: request.projectId,
    projectId: request.projectId,
    applicationId: request.applicationId || null,
    actorId: idOf(user.id),
    payload: { mentorUserId: idOf(request.mentorUserId), requestId },
    dedupe: `${requestId}:${version}`,
  });
  return { request: await loadRequest(requestId) };
}

// ---------------------------------------------------------------------------
// 5. Formal allocation (only after mentor + meeting + coordinator approval)
// ---------------------------------------------------------------------------

async function activateAllocation(approval, user) {
  const payload = approval.payload || {};
  if (payload.source !== 'mentorship_request' || !payload.requestId) throw fail('This approval is not a mentorship engagement.', 400);
  const request = await loadRequest(payload.requestId);
  if (request.allocationId) {
    return { allocationId: request.allocationId, alreadyActive: true };
  }
  if (request.status !== 'accepted' || request.meetingStatus !== 'meeting_confirmed') {
    throw fail('The mentorship cannot be activated before the mentor, the founder and the meeting are all confirmed.');
  }
  if (idOf(request.mentorUserId) !== idOf(payload.mentorUserId)) throw fail('The approval does not match the mentor on the request.', 409);

  const project = await loadProject(request.projectId);
  const existing = await MentorAllocation.findOne({ projectId: request.projectId, status: { $in: OPEN_ALLOCATION_STATUSES } }).lean();
  if (existing && idOf(existing.allocatedMentorUserId) !== idOf(request.mentorUserId)) {
    throw fail('This startup already has a different active mentor. A coordinator must resolve that first.', 409);
  }

  const fields = {
    status: 'allocated',
    projectTitle: project.title || request.projectTitle,
    studentName: project.leadStudent || request.studentName || '',
    studentRollNo: project.rollNumber || '',
    domain: project.domain || '',
    requestedExpertise: request.requestedExpertise || [],
    justification: `Mentorship requested by the founder, accepted by the mentor and confirmed with a first meeting${approval.decisionComment ? `: ${approval.decisionComment}` : '.'}`,
    recommendedMentorName: request.mentorName,
    allocatedMentorName: request.mentorName,
    allocatedMentorUserId: idOf(request.mentorUserId),
    coordinatorComment: approval.decisionComment || 'Approved by the faculty coordinator.',
    mentorRequestId: idOf(request._id),
    meetingId: request.meetingId,
    studentUserId: idOf(request.studentUserId),
    activatedAt: new Date(),
    source: 'student_request',
  };
  let allocationId;
  if (existing) {
    allocationId = existing.id;
    await MentorAllocation.updateOne({ id: existing.id }, { $set: fields });
  } else {
    const claimedProject = await FacultyProject.findOneAndUpdate(
      {
        id: request.projectId,
        $or: [
          { mentorUserId: null },
          { mentorUserId: '' },
          { mentorUserId: idOf(request.mentorUserId) },
        ],
      },
      { $set: { mentorUserId: idOf(request.mentorUserId), allocatedMentorName: request.mentorName } },
      { returnDocument: 'after' }
    ).lean();
    if (!claimedProject) {
      throw fail('This startup was just assigned to a mentor. A coordinator must resolve the allocation conflict.', 409);
    }
    allocationId = `alloc-${idOf(request._id)}`;
    try {
      await MentorAllocation.create({ id: allocationId, projectId: request.projectId, ...fields });
    } catch (error) {
      if (error && (error.code === 11000 || /duplicate/i.test(error.message))) {
        const concurrent = await MentorAllocation.findOne({
          projectId: request.projectId,
          status: { $in: OPEN_ALLOCATION_STATUSES },
        }).lean();
        if (!concurrent || idOf(concurrent.allocatedMentorUserId) !== idOf(request.mentorUserId)) {
          throw fail('This startup already has a different active mentor. A coordinator must resolve that first.', 409);
        }
        allocationId = concurrent.id;
        await MentorAllocation.updateOne({ id: concurrent.id }, { $set: fields });
      } else {
        throw error;
      }
    }
  }

  await FacultyProject.updateOne(
    { id: request.projectId },
    { $set: { allocatedMentorName: request.mentorName, mentorUserId: idOf(request.mentorUserId) } }
  );
  await MentorRequest.updateOne(
    { _id: request._id },
    {
      $set: { allocationId, activatedAt: new Date(), status: 'accepted' },
      $push: {
        timeline: timelineEntry({
          action: 'allocation.activated',
          from: 'meeting_confirmed',
          to: 'allocated',
          user,
          note: approval.decisionComment || '',
          meta: { allocationId, approvalId: idOf(approval._id) },
        }),
      },
    }
  );

  const ctx = ctxFor(request, user);
  await notify(ctx, {
    key: `mentorship:${idOf(request._id)}:activated`,
    userIds: [request.studentUserId, request.mentorUserId].filter(Boolean),
    title: `Mentor confirmed: ${project.title}`,
    message: `${request.mentorName} is now the confirmed mentor of ${project.title}. The Workflow Agent will coordinate the first meeting.`,
    link: '/workspace/student/mentorship',
    kind: 'status',
    severity: 'info',
    projectId: request.projectId,
    logSummary: `${AGENT} activated the mentor allocation for ${project.title} after the coordinator's approval.`,
  });

  await emit('mentor.engagement.confirmed', {
    aggregateId: request.projectId,
    projectId: request.projectId,
    applicationId: request.applicationId || null,
    actorId: idOf(user.id),
    payload: {
      mentorUserId: idOf(request.mentorUserId),
      requestId: idOf(request._id),
      meetingId: request.meetingId,
      allocationId,
    },
    dedupe: `${idOf(request._id)}:allocated`,
  });
  return { allocationId, projectId: request.projectId, meetingId: request.meetingId };
}

// ---------------------------------------------------------------------------
// 6. Expiry sweep + reads
// ---------------------------------------------------------------------------

async function expireStale({ now = new Date() } = {}) {
  const stale = await MentorRequest.find({ status: { $in: ['pending', 'meeting_proposed', 'awaiting_confirmation'] }, dueAt: { $lt: now } }).limit(100).lean();
  let expired = 0;
  for (const request of stale) {
    const version = versionOf(request);
    await MentorRequest.updateOne(
      { _id: request._id, status: request.status },
      {
        $set: { status: 'timed_out', meetingStatus: 'expired' },
        $push: { timeline: timelineEntry({ action: 'request.expired', from: request.status, to: 'timed_out', note: 'No response within the request window.' }) },
      }
    );
    if (request.meetingId) {
      await FacultyMeeting.updateOne(
        { id: request.meetingId, meetingWorkflowStatus: { $nin: ['meeting_confirmed', 'meeting_completed'] } },
        { $set: { meetingWorkflowStatus: 'expired', invitationStatus: 'Expired' } }
      );
    }
    await emit('mentor.timed_out', {
      aggregateId: request.projectId,
      projectId: request.projectId,
      applicationId: request.applicationId || null,
      payload: { mentorUserId: idOf(request.mentorUserId), requestId: idOf(request._id) },
      dedupe: `${idOf(request._id)}:${version}`,
    });
    expired += 1;
  }
  return expired;
}

async function listForStudent(studentUserId) {
  return MentorRequest.find({ studentUserId: idOf(studentUserId) }).sort({ updatedAt: -1 }).limit(100).lean();
}

async function listForMentor(mentorUserId) {
  return MentorRequest.find({ mentorUserId: idOf(mentorUserId) }).sort({ updatedAt: -1 }).limit(100).lean();
}

async function listForProjects(projectIds) {
  if (!projectIds || !projectIds.length) return [];
  return MentorRequest.find({ projectId: { $in: projectIds.map(String) } }).sort({ updatedAt: -1 }).limit(300).lean();
}

async function meetingsForRequests(requests) {
  const ids = [...new Set(requests.map((r) => r.meetingId).filter(Boolean))];
  if (!ids.length) return new Map();
  const rows = await FacultyMeeting.find({ id: { $in: ids } }).lean();
  return new Map(rows.map((m) => [m.id, m]));
}

module.exports = {
  // transition API
  createRequest,
  proposeMeeting,
  confirmMeeting,
  requestReschedule,
  cancelRequest,
  declineRequest,
  activateAllocation,
  expireStale,
  // reads
  listForStudent,
  listForMentor,
  listForProjects,
  meetingsForRequests,
  mentorCapacity,
  assertNoConflict,
  // pure helpers (unit-tested)
  validateMeetingTimes,
  requestStatusForMeeting,
  // constants
  ACTIVE_REQUEST_STATUSES,
  OPEN_ALLOCATION_STATUSES,
  DEFAULT_WINDOW_DAYS,
};
