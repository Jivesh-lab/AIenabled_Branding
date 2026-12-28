const express = require('express');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const StartupProfile = require('../models/StartupProfile');
const MentorAllocation = require('../models/MentorAllocation');
const MentorRequest = require('../models/MentorRequest');
const FacultyProject = require('../models/FacultyProject');
const TeamMembership = require('../models/TeamMembership');
const User = require('../models/User');
const { enqueueEvent } = require('../services/eventOrchestrator');
const mentorship = require('../services/mentorshipWorkflow');

const router = express.Router();

// ---------------------------------------------------------------------------
// Strict student authentication.
//
// Unlike middleware/auth.js and the faculty router, there is NO development fallback here: a request
// without a valid student token is rejected, never treated as an admin/faculty user. Super-admin is
// not given a bypass either - these endpoints return a student's own private records.
// ---------------------------------------------------------------------------
function studentOnly(req, res, next) {
  const secret = process.env.JWT_SECRET;
  if (!secret) {
    return res.status(500).json({ success: false, message: 'Server authentication is not configured.' });
  }

  const authHeader = req.headers.authorization ? req.headers.authorization.replace(/^Bearer\s+/i, '') : null;
  const cookieToken = req.cookies?.aai_token;
  const tokensToTry = [authHeader, cookieToken].filter(Boolean);
  if (tokensToTry.length === 0) {
    return res.status(401).json({ success: false, message: 'Authentication required. Please sign in.' });
  }

  let payload = null;
  for (const token of tokensToTry) {
    try {
      const decoded = jwt.verify(token, secret);
      if (decoded && decoded.sub) {
        payload = decoded;
        break;
      }
    } catch {
      // try next token
    }
  }

  if (!payload) {
    return res.status(401).json({ success: false, message: 'Your session is invalid or has expired.' });
  }

  if (payload.role !== 'student' || !payload.sub) {
    return res.status(403).json({ success: false, message: 'Access denied.' });
  }
  req.user = { id: String(payload.sub), role: 'student' };
  return next();
}

const CONFIRMED_STATUSES = ['approved', 'allocated'];
const RECOMMENDATION_STATUSES = ['recommended', 'under_review'];

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Whitelisted, student-safe view of an allocated mentor's account profile (if they have one). */
async function mentorContact(name, userId) {
  if (!name && !userId) return null;
  // The linked account is authoritative; the typed name is only a fallback for older records.
  let user = null;
  if (userId && mongoose.Types.ObjectId.isValid(userId)) {
    user = await User.findOne({ _id: userId, role: 'mentor', status: 'active', isSoftDeleted: { $ne: true } }).select('name email profile').lean();
  }
  if (!user && name) {
    user = await User.findOne({
      role: 'mentor',
      name: new RegExp(`^${escapeRegExp(name.trim())}( \\(.*\\))?$`, 'i'),
      status: 'active',
      isSoftDeleted: { $ne: true },
    })
      .select('name email profile')
      .lean();
  }
  if (!user) return null;

  const profile = user.profile || {};
  const expertise = Array.isArray(profile.expertise)
    ? profile.expertise.filter((e) => typeof e === 'string')
    : typeof profile.expertise === 'string'
      ? profile.expertise.split(',').map((e) => e.trim()).filter(Boolean)
      : [];
  return {
    email: user.email || null,
    organization: typeof profile.organization === 'string' ? profile.organization : null,
    bio: typeof profile.bio === 'string' ? profile.bio : null,
    expertise,
  };
}

// ---------------------------------------------------------------------------
// GET /api/student/mentor-allocation/:applicationId
//
// The caller must be the founder recorded on the synced StartupProfile, or an accepted team member.
// 404 means "no mentoring record is reachable for you" (missing OR not yours - indistinguishable on
// purpose). 200 with allocation:null means the project is yours but no mentor request exists yet.
// ---------------------------------------------------------------------------
router.get('/mentor-allocation/:applicationId', studentOnly, async (req, res) => {
  try {
    const { applicationId } = req.params;
    if (!/^[A-Za-z0-9-]{1,64}$/.test(applicationId) || !mongoose.Types.ObjectId.isValid(req.user.id)) {
      return res.status(404).json({ success: false, message: 'No mentoring record is available for this application.' });
    }

    // Founder, or a teammate with an ACCEPTED membership (never a merely-listed or pending one).
    const owned = (await ownedProjectIds(req.user.id)).includes(applicationId);
    if (!owned) {
      return res.status(404).json({ success: false, message: 'No mentoring record is available for this application.' });
    }

    const [record, project] = await Promise.all([
      MentorAllocation.findOne({ projectId: applicationId }).sort({ updatedAt: -1 }).lean(),
      FacultyProject.findOne({ id: applicationId }).select('allocatedMentorName').lean(),
    ]);

    if (!record) {
      return res.json({ success: true, data: { applicationId, allocation: null } });
    }

    const confirmed = CONFIRMED_STATUSES.includes(record.status);
    const mentorName = confirmed ? record.allocatedMentorName || project?.allocatedMentorName || null : null;
    const contact = mentorName ? await mentorContact(mentorName, record.allocatedMentorUserId) : null;

    return res.json({
      success: true,
      data: {
        applicationId,
        allocation: {
          status: record.status,
          requestedExpertise: record.requestedExpertise || [],
          // A recommendation is only a proposal until the coordinator approves it.
          recommendation:
            RECOMMENDATION_STATUSES.includes(record.status) && record.recommendedMentorName
              ? { name: record.recommendedMentorName, organization: record.recommendedMentorOrg || null }
              : null,
          mentor: confirmed ? { name: mentorName, contact } : null,
          updatedAt: record.updatedAt || null,
        },
      },
    });
  } catch (err) {
    console.error('[student] mentor-allocation error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load mentor allocation.' });
  }
});

// ===========================================================================
// Tasks, meetings and meeting requests
//
// Meetings and tasks live in the faculty collections (FacultyMeeting / FacultyTask), keyed by projectId, which
// equals the application id of an approved project. A student sees a record only if its projectId belongs to a
// StartupProfile they founded; there is no other way in.
// ===========================================================================
const FacultyMeeting = require('../models/FacultyMeeting');
const FacultyTask = require('../models/FacultyTask');
const ReminderLog = require('../models/ReminderLog');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;
const STUDENT_TASK_STATUSES = ['Pending', 'In Progress', 'Completed'];
const TASK_RANK = { Pending: 0, Overdue: 0, 'In Progress': 1, Completed: 2 };
const MAX_OPEN_REQUESTS_PER_PROJECT = 5;

async function ownedProjectIds(userId) {
  if (!mongoose.Types.ObjectId.isValid(userId)) return [];

  // 1. Projects where the user is the founder (the original behaviour).
  const profiles = await StartupProfile.find({ founderId: userId }).select('applicationId _id').lean();
  const ids = new Set();
  for (const p of profiles) {
    if (p.applicationId) ids.add(p.applicationId);
    if (p._id) ids.add(String(p._id));
  }

  // 2. Projects where the user has an accepted team membership (PHASE 5 extension).
  const memberships = await TeamMembership.find({ userId: String(userId), status: 'ACCEPTED' }).select('projectId applicationId').lean();
  for (const m of memberships) {
    if (m.projectId) ids.add(m.projectId);
    if (m.applicationId) ids.add(m.applicationId);
  }

  return [...ids];
}

/** Latest reminder outcome per record. Only what was recorded: absence means "no reminder was attempted". */
async function reminderStates(kind, refIds) {
  if (refIds.length === 0) return {};
  const rows = await ReminderLog.find({ kind, refId: { $in: refIds } }).sort({ updatedAt: -1 }).lean();
  const states = {};
  for (const row of rows) {
    if (!states[row.refId]) states[row.refId] = { status: row.status, at: row.sentAt || row.updatedAt || null };
  }
  return states;
}

function meetingView(m, reminder) {
  return {
    id: m.id,
    title: m.title,
    projectId: m.projectId,
    projectTitle: m.projectTitle,
    date: m.date,
    startTime: m.startTime,
    durationMinutes: m.durationMinutes,
    timeZone: m.timeZone,
    meetingType: m.meetingType,
    agenda: m.agenda || '',
    provider: m.meetingProvider || '',
    location: m.meetingLinkOrLocation || '',
    invitationStatus: m.invitationStatus || '',
    participants: m.participants || [],
    // Notes are only released once the host has logged the meeting as held.
    notes: m.attendanceLogged ? m.notes || '' : null,
    attendanceLogged: Boolean(m.attendanceLogged),
    reminder: reminder || null,
  };
}

function taskView(t, reminder) {
  return {
    id: t.id,
    title: t.title,
    description: t.description || '',
    projectId: t.projectId,
    projectTitle: t.projectTitle,
    dueDate: t.dueDate,
    priority: t.priority,
    status: t.status,
    reminder: reminder || null,
  };
}

// GET /api/student/meetings - meetings of the caller's own projects
router.get('/meetings', studentOnly, async (req, res) => {
  try {
    const ids = await ownedProjectIds(req.user.id);
    if (ids.length === 0) return res.json({ success: true, data: [] });
    const meetings = await FacultyMeeting.find({ projectId: { $in: ids } }).sort({ date: 1, startTime: 1 }).lean();
    const reminders = await reminderStates('meeting', meetings.map((m) => m.id));
    return res.json({ success: true, data: meetings.map((m) => meetingView(m, reminders[m.id])) });
  } catch (err) {
    console.error('[student] meetings error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load meetings.' });
  }
});

// GET /api/student/tasks - tasks assigned to students on the caller's own projects
router.get('/tasks', studentOnly, async (req, res) => {
  try {
    const ids = await ownedProjectIds(req.user.id);
    if (ids.length === 0) return res.json({ success: true, data: [] });
    const tasks = await FacultyTask.find({ projectId: { $in: ids }, assignedRole: 'student' }).sort({ dueDate: 1 }).lean();
    const reminders = await reminderStates('task', tasks.map((t) => t.id));
    return res.json({ success: true, data: tasks.map((t) => taskView(t, reminders[t.id])) });
  } catch (err) {
    console.error('[student] tasks error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load tasks.' });
  }
});

// PUT /api/student/tasks/:id/status - progress a task that is assigned to the student's own project
router.put('/tasks/:id/status', studentOnly, async (req, res) => {
  try {
    const next = req.body?.status;
    if (!STUDENT_TASK_STATUSES.includes(next)) {
      return res.status(400).json({ success: false, message: `Status must be one of: ${STUDENT_TASK_STATUSES.join(', ')}.` });
    }
    const ids = await ownedProjectIds(req.user.id);
    const task = ids.length ? await FacultyTask.findOne({ id: req.params.id, assignedRole: 'student', projectId: { $in: ids } }) : null;
    if (!task) return res.status(404).json({ success: false, message: 'Task not found.' });

    const current = task.status;
    if (current === next) return res.json({ success: true, data: taskView(task) }); // idempotent repeat
    if ((TASK_RANK[next] ?? 0) < (TASK_RANK[current] ?? 0)) {
      return res.status(409).json({ success: false, message: `A ${current} task cannot be moved back to ${next}. Ask your coordinator to reopen it.` });
    }
    task.status = next;
    if (next === 'Completed') task.completedAt = new Date();
    await task.save();
    await enqueueEvent({
      eventType: next === 'Completed' ? 'task.completed' : 'task.updated',
      aggregateType: 'task',
      aggregateId: task.id,
      projectId: task.projectId,
      actorId: req.user.id,
      idempotencyKey: `student-task-status:${task.id}:${next}:${task.updatedAt?.getTime?.() || Date.now()}`,
      payload: { status: next, title: task.title },
    });
    return res.json({ success: true, data: taskView(task) });
  } catch (err) {
    console.error('[student] task status error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to update the task.' });
  }
});

// POST /api/student/meeting-requests - ask for a meeting on an owned project. Creates an UNCONFIRMED request
// (invitationStatus "Requested") in the existing meeting collection; the host schedules it.
router.post('/meeting-requests', studentOnly, async (req, res) => {
  try {
    const { projectId, date, startTime = '', agenda = '' } = req.body || {};
    const today = new Date(Date.now() + 5.5 * 3600000).toISOString().slice(0, 10);
    const limit = new Date(Date.now() + 5.5 * 3600000 + 365 * 86400000).toISOString().slice(0, 10);

    if (typeof projectId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(projectId)) {
      return res.status(400).json({ success: false, message: 'Choose a project.' });
    }
    if (typeof date !== 'string' || !ISO_DATE.test(date) || date < today || date > limit) {
      return res.status(400).json({ success: false, message: 'Choose a preferred date from today to one year ahead.' });
    }
    if (startTime !== '' && !CLOCK.test(startTime)) {
      return res.status(400).json({ success: false, message: 'Enter the time as HH:MM.' });
    }
    if (typeof agenda !== 'string' || agenda.length > 500) {
      return res.status(400).json({ success: false, message: 'Keep the agenda under 500 characters.' });
    }

    const ids = await ownedProjectIds(req.user.id);
    if (!ids.includes(projectId)) {
      return res.status(404).json({ success: false, message: 'No mentoring record is available for this project.' });
    }

    const duplicate = await FacultyMeeting.findOne({ projectId, date, startTime, invitationStatus: 'Requested' }).lean();
    if (duplicate) {
      return res.status(409).json({ success: false, message: 'You have already requested a meeting for that date and time.' });
    }
    const open = await FacultyMeeting.countDocuments({ projectId, invitationStatus: 'Requested' });
    if (open >= MAX_OPEN_REQUESTS_PER_PROJECT) {
      return res.status(429).json({ success: false, message: 'You have too many open meeting requests for this project. Wait for them to be scheduled.' });
    }

    const [project, user] = await Promise.all([
      FacultyProject.findOne({ id: projectId }).select('title').lean(),
      User.findById(req.user.id).select('name').lean(),
    ]);

    const meeting = new FacultyMeeting({
      id: `meet-req-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      title: 'Meeting request',
      projectId,
      projectTitle: project?.title || 'Incubation Project',
      participants: user?.name ? [user.name] : [],
      date,
      startTime,
      meetingType: 'Student request',
      agenda: agenda.trim(),
      meetingProvider: 'To be confirmed',
      meetingLinkOrLocation: '',
      invitationStatus: 'Requested',
    });
    await meeting.save();
    await enqueueEvent({
      eventType: 'meeting.requested',
      aggregateType: 'meeting',
      aggregateId: meeting.id,
      projectId: meeting.projectId,
      actorId: req.user.id,
      idempotencyKey: `meeting-requested:${meeting.id}`,
      payload: { date: meeting.date, startTime: meeting.startTime, agenda: meeting.agenda },
    });
    return res.status(201).json({ success: true, data: meetingView(meeting) });
  } catch (err) {
    console.error('[student] meeting request error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to send the meeting request.' });
  }
});

// ===========================================================================
// TWO-PATHWAY MENTORSHIP: browse, AI recommendations, request, meeting confirmation
//
// All of these are scoped to the signed-in student's own projects and requests. A student can never
// see another founder's request, another mentor's private calendar, or an allocation before the
// coordinator has approved it.
// ===========================================================================

const ACTIVE_REQUEST = ['pending', 'meeting_proposed', 'awaiting_confirmation'];

function mentorPublicProfile(mentor, load = 0) {
  const profile = mentor.profile || {};
  const expertise = Array.isArray(profile.expertise)
    ? profile.expertise
    : typeof profile.expertise === 'string'
      ? profile.expertise.split(',').map((e) => e.trim()).filter(Boolean)
      : [];
  const capacity = Number(profile.maxMentees ?? profile.capacity ?? 3);
  return {
    id: String(mentor._id),
    name: String(mentor.name || '').replace(/\s*\([^)]*\)\s*$/, '').trim(),
    role: profile.designation || 'Mentor',
    organization: profile.organization || null,
    bio: profile.bio || null,
    expertise: expertise.slice(0, 12),
    stages: Array.isArray(profile.stages) ? profile.stages : [],
    availability: profile.availability === 'unavailable' ? 'unavailable' : load >= capacity ? 'full' : 'available',
    freeSlots: Math.max(0, capacity - load),
  };
}

async function mentorshipLoads() {
  const [allocated, reserved] = await Promise.all([
    MentorAllocation.aggregate([
      { $match: { status: { $in: ['approved', 'allocated'] }, allocatedMentorUserId: { $ne: null } } },
      { $group: { _id: '$allocatedMentorUserId', n: { $sum: 1 } } },
    ]),
    MentorRequest.aggregate([
      { $match: { status: 'accepted', allocationId: null } },
      { $group: { _id: '$mentorUserId', n: { $sum: 1 } } },
    ]),
  ]);
  const loads = {};
  allocated.forEach((r) => { loads[String(r._id)] = (loads[String(r._id)] || 0) + r.n; });
  reserved.forEach((r) => { loads[String(r._id)] = (loads[String(r._id)] || 0) + r.n; });
  return loads;
}

function awaitingParty(request, meeting) {
  if (request.status === 'pending') return 'mentor';
  if (request.status === 'meeting_proposed') return 'student';
  if (request.status === 'awaiting_confirmation') {
    if (meeting?.meetingWorkflowStatus === 'awaiting_mentor_confirmation') return 'mentor';
    if (meeting?.meetingWorkflowStatus === 'reschedule_requested') return meeting?.pendingChange?.byRole === 'student' ? 'mentor' : 'student';
    return 'student';
  }
  if (request.status === 'accepted' && !request.allocationId) return 'coordinator';
  return null;
}

function mentorshipMeetingView(meeting) {
  if (!meeting) return null;
  return {
    id: meeting.id,
    status: meeting.meetingWorkflowStatus || null,
    outcome: meeting.outcome || 'pending',
    startUtc: meeting.startUtc || null,
    endUtc: meeting.endUtc || null,
    proposedStartUtc: meeting.proposedStartUtc || null,
    proposedEndUtc: meeting.proposedEndUtc || null,
    agenda: meeting.agenda || '',
    mode: meeting.meetingProvider || '',
    location: meeting.meetingLinkOrLocation || '',
    timeZone: meeting.timeZone || 'Asia/Kolkata',
    confirmedByUserIds: (meeting.confirmedByUserIds || []).map(String),
    rescheduleCount: meeting.rescheduleCount || 0,
    pendingChange: meeting.pendingChange
      ? {
          startUtc: meeting.pendingChange.startUtc,
          endUtc: meeting.pendingChange.endUtc,
          byRole: meeting.pendingChange.byRole,
          reason: meeting.pendingChange.reason || '',
        }
      : null,
    proposedByRole: meeting.proposedByRole || null,
  };
}

function studentRequestView(request, meeting, allocation) {
  const activeAllocation = allocation && ['approved', 'allocated'].includes(allocation.status);
  return {
    id: String(request._id),
    projectId: request.projectId,
    projectTitle: request.projectTitle,
    pathway: request.pathway,
    status: request.status,
    meetingStatus: request.meetingStatus,
    mentor: { id: request.mentorUserId, name: request.mentorName },
    message: request.message || '',
    requestedExpertise: request.requestedExpertise || [],
    reasons: request.reasons || [],
    score: request.score || 0,
    requestedAt: request.requestedAt,
    dueAt: request.dueAt,
    respondedAt: request.respondedAt,
    attempt: request.attempt || 1,
    awaiting: awaitingParty(request, meeting),
    meeting: mentorshipMeetingView(meeting),
    allocation: activeAllocation
      ? { id: allocation.id, status: allocation.status, mentorName: allocation.allocatedMentorName, activatedAt: allocation.activatedAt }
      : null,
    timeline: (request.timeline || []).slice(-20),
  };
}

async function ownProject(projectId, userId) {
  if (typeof projectId !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(projectId)) return null;
  const ids = await ownedProjectIds(userId);
  if (!ids.includes(projectId)) return null;
  return FacultyProject.findOne({ id: projectId }).lean();
}

// GET /api/student/mentorship-projects - the founder's own startups that can request a mentor
router.get('/mentorship-projects', studentOnly, async (req, res) => {
  try {
    const ids = await ownedProjectIds(req.user.id);
    if (!ids.length) return res.json({ success: true, data: [] });
    const projects = await FacultyProject.find({ id: { $in: ids } }).select('id title domain stage mentorUserId allocatedMentorName ownerUserId').lean();
    const allocations = projects.length
      ? await MentorAllocation.find({ projectId: { $in: projects.map((p) => p.id) }, status: { $in: ['approved', 'allocated'] } }).lean()
      : [];
    const byProject = new Map(allocations.map((a) => [a.projectId, a]));
    return res.json({
      success: true,
      data: projects.map((p) => {
        const allocation = byProject.get(p.id) || null;
        return {
          id: p.id,
          title: p.title,
          domain: p.domain,
          stage: p.stage,
          hasMentor: Boolean(allocation || p.mentorUserId),
          mentorName: allocation?.allocatedMentorName || p.allocatedMentorName || null,
        };
      }),
    });
  } catch (err) {
    console.error('[student] mentorship projects error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load your startups.' });
  }
});

// GET /api/student/mentor-directory - real mentor accounts, public profile only (no calendars, no email)
router.get('/mentor-directory', studentOnly, async (req, res) => {
  try {
    const [mentors, loads] = await Promise.all([
      User.find({ role: 'mentor', status: 'active', isSoftDeleted: { $ne: true } }).select('_id name profile').lean(),
      mentorshipLoads(),
    ]);
    const q = String(req.query.q || '').trim().toLowerCase();
    const expertise = String(req.query.expertise || '').trim().toLowerCase();
    const data = mentors
      .map((m) => mentorPublicProfile(m, loads[String(m._id)] || 0))
      .filter((m) => {
        if (!q) return true;
        return [m.name, m.organization, m.bio, ...(m.expertise || [])].filter(Boolean).join(' ').toLowerCase().includes(q);
      })
      .filter((m) => (!expertise ? true : (m.expertise || []).some((e) => e.toLowerCase().includes(expertise))));
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[student] mentor directory error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load the mentor directory.' });
  }
});

// GET /api/student/mentor-recommendations?projectId=... - explainable AI ranking for the student's own startup
router.get('/mentor-recommendations', studentOnly, async (req, res) => {
  try {
    const project = await ownProject(String(req.query.projectId || ''), req.user.id);
    if (!project) return res.status(404).json({ success: false, message: 'No project is available for mentor matching.' });
    const mentorAgent = require('../agentic/agents/mentorAgent');
    const { getConfig } = require('../agentic/config');
    const [mentors, loads, existing] = await Promise.all([
      User.find({ role: 'mentor', status: 'active', isSoftDeleted: { $ne: true } }).select('_id name email profile').lean(),
      mentorAgent.mentorLoads(project.id),
      MentorRequest.find({ projectId: project.id, status: { $in: ACTIVE_REQUEST } }).select('mentorUserId status').lean(),
    ]);
    const excludeIds = existing.map((r) => String(r.mentorUserId));
    const ranking = mentorAgent.rankMentors({ project, mentors, loads, excludeIds, cfg: getConfig().mentor });
    const byId = new Map(mentors.map((m) => [String(m._id), m]));
    return res.json({
      success: true,
      data: {
        projectId: project.id,
        projectTitle: project.title,
        candidates: ranking.candidates.map((c) => ({
          ...c,
          profile: mentorPublicProfile(byId.get(String(c.mentorUserId)) || { _id: c.mentorUserId, name: c.name, profile: {} }, c.load),
          alreadyRequested: false,
        })),
        belowThreshold: ranking.belowThreshold.map((c) => ({ mentorUserId: c.mentorUserId, name: c.name, score: c.score, reasons: c.reasons })),
        excluded: ranking.excluded,
      },
    });
  } catch (err) {
    console.error('[student] mentor recommendations error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load mentor recommendations.' });
  }
});

// GET /api/student/mentor-requests - only the caller's own requests
router.get('/mentor-requests', studentOnly, async (req, res) => {
  try {
    await mentorship.expireStale().catch(() => 0);
    const requests = await mentorship.listForStudent(req.user.id);
    const meetings = await mentorship.meetingsForRequests(requests);
    const allocations = requests.length
      ? await MentorAllocation.find({ projectId: { $in: requests.map((r) => r.projectId) } }).lean()
      : [];
    const byAllocation = new Map(allocations.map((a) => [String(a.mentorRequestId || ''), a]));
    const byProjectMentor = new Map(allocations.map((a) => [`${a.projectId}:${a.allocatedMentorUserId}`, a]));
    return res.json({
      success: true,
      data: requests.map((r) => studentRequestView(r, meetings.get(r.meetingId), byAllocation.get(String(r._id)) || byProjectMentor.get(`${r.projectId}:${r.mentorUserId}`))),
    });
  } catch (err) {
    console.error('[student] mentor requests error:', err.message);
    return res.status(500).json({ success: false, message: 'Unable to load your mentorship requests.' });
  }
});

// POST /api/student/mentor-requests - create an AI-recommended or student-selected request
router.post('/mentor-requests', studentOnly, async (req, res) => {
  try {
    const { projectId, mentorUserId, pathway = 'student_selected', message = '', requestedExpertise = [] } = req.body || {};
    const project = await ownProject(projectId, req.user.id);
    if (!project) return res.status(404).json({ success: false, message: 'No project is available for this request.' });
    if (typeof mentorUserId !== 'string' || !mentorUserId) return res.status(400).json({ success: false, message: 'Choose a mentor.' });
    if (!['ai_recommended', 'student_selected'].includes(pathway)) return res.status(400).json({ success: false, message: 'Choose a valid mentorship pathway.' });
    if (typeof message !== 'string' || message.length > 2000) return res.status(400).json({ success: false, message: 'Keep your message under 2,000 characters.' });

    const user = await User.findById(req.user.id).select('name').lean();
    const reasons = pathway === 'ai_recommended'
      ? [`Recommended by the Mentor-Matching Agent for ${project.domain}.`]
      : [`Selected by the founder for ${project.domain}.`];
    const request = await mentorship.createRequest({
      projectId: project.id,
      mentorUserId,
      studentUserId: req.user.id,
      studentName: user?.name || project.leadStudent || '',
      pathway,
      message,
      requestedExpertise: Array.isArray(requestedExpertise) ? requestedExpertise : [project.domain],
      reasons,
      actor: { id: req.user.id, role: 'student', name: user?.name || '' },
    });
    const meeting = request.meetingId ? await FacultyMeeting.findOne({ id: request.meetingId }).lean() : null;
    return res.status(201).json({ success: true, message: 'Your mentorship request was sent. The mentor will propose a meeting time.', data: studentRequestView(request, meeting, null) });
  } catch (err) {
    const status = err.status || (err.code === 11000 ? 409 : 500);
    if (status >= 500) console.error('[student] create mentor request error:', err.message);
    return res.status(status).json({ success: false, message: status >= 500 ? 'Unable to send the mentorship request.' : err.message });
  }
});

// POST /api/student/mentor-requests/:id/confirm - confirm the mentor's proposed (or changed) time
router.post('/mentor-requests/:id/confirm', studentOnly, async (req, res) => {
  try {
    const result = await mentorship.confirmMeeting({ requestId: req.params.id, user: { id: req.user.id, role: 'student' } });
    const meeting = result.meeting;
    return res.json({
      success: true,
      message: 'Meeting confirmed. Your coordinator has been asked to approve the formal mentor allocation.',
      data: { status: result.request.status, meetingStatus: result.request.meetingStatus, meeting: mentorshipMeetingView(meeting) },
    });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[student] confirm meeting error:', err.message);
    return res.status(status).json({ success: false, message: status >= 500 ? 'Unable to confirm the meeting.' : err.message });
  }
});

// POST /api/student/mentor-requests/:id/reschedule - propose another time; the mentor must confirm it
router.post('/mentor-requests/:id/reschedule', studentOnly, async (req, res) => {
  try {
    const { startUtc, endUtc, reason = '' } = req.body || {};
    const result = await mentorship.requestReschedule({ requestId: req.params.id, user: { id: req.user.id, role: 'student' }, startUtc, endUtc, reason });
    return res.json({ success: true, message: 'The new time was sent to the mentor for confirmation.', data: { status: result.request.status, meetingStatus: result.request.meetingStatus, meeting: mentorshipMeetingView(result.meeting) } });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[student] reschedule meeting error:', err.message);
    return res.status(status).json({ success: false, message: status >= 500 ? 'Unable to propose a new time.' : err.message });
  }
});

// POST /api/student/mentor-requests/:id/cancel - either party may cancel before an allocation is active
router.post('/mentor-requests/:id/cancel', studentOnly, async (req, res) => {
  try {
    const result = await mentorship.cancelRequest({ requestId: req.params.id, user: { id: req.user.id, role: 'student' }, reason: String(req.body?.reason || '') });
    return res.json({ success: true, message: 'The mentorship request was cancelled. No allocation was created.', data: { status: result.request.status, meetingStatus: result.request.meetingStatus } });
  } catch (err) {
    const status = err.status || 500;
    if (status >= 500) console.error('[student] cancel mentorship request error:', err.message);
    return res.status(status).json({ success: false, message: status >= 500 ? 'Unable to cancel the request.' : err.message });
  }
});

module.exports = router;
module.exports.studentOnly = studentOnly;
