const test = require('node:test');
const assert = require('node:assert');
const h = require('./testing/harness');
const { models } = h;
const mentorship = require('../services/mentorshipWorkflow');
const mentorAgent = require('./agents/mentorAgent');
const approvals = require('./approvals');

const rows = (Model) => h.mem.store(Model);
const future = (days, hour = 10) => {
  const d = new Date(Date.now() + days * 86_400_000);
  d.setUTCHours(hour, 0, 0, 0);
  return d;
};
const range = (days, hour = 10, minutes = 45) => {
  const start = future(days, hour);
  return { startUtc: start, endUtc: new Date(start.getTime() + minutes * 60_000) };
};
const asStudent = (u) => ({ id: String(u._id), role: 'student', name: u.name });
const asMentor = (u) => ({ id: String(u._id), role: 'mentor', name: u.name });
const asCoordinator = (u) => ({ id: String(u._id), role: 'faculty', name: u.name });

function setup({ capacity = 3 } = {}) {
  const student = h.person('student', 'Asha Rao');
  const mentor = h.person('mentor', 'Dr Anil Rao', { profile: { expertise: ['AgriTech', 'IoT'], stages: ['Prototype'], maxMentees: capacity } });
  const coordinator = h.person('faculty', 'Dr Neha Sharma', { facultyRole: 'coordinator' });
  h.mem.seed(models.FacultyProject, {
    id: 'proj-1',
    title: 'AgriSense',
    domain: 'AgriTech',
    stage: 'Prototype',
    leadStudent: 'Asha Rao',
    ownerUserId: String(student._id),
    coordinatorUserId: String(coordinator._id),
    assignedCoordinatorName: coordinator.name,
  });
  return { student, mentor, coordinator };
}

async function create({ student, mentor, pathway = 'ai_recommended', message = 'Help us reach pilot customers.' }) {
  return mentorship.createRequest({
    projectId: 'proj-1',
    mentorUserId: String(mentor._id),
    studentUserId: String(student._id),
    studentName: student.name,
    pathway,
    message,
    requestedExpertise: ['AgriTech'],
    reasons: ['Expertise overlap with this startup: AgriTech'],
    score: 82,
    actor: asStudent(student),
  });
}

async function confirmedMeeting(ctx) {
  const request = await create(ctx);
  const times = range(10);
  await mentorship.proposeMeeting({ requestId: String(request._id), user: asMentor(ctx.mentor), ...times, agenda: 'First session' });
  return mentorship.confirmMeeting({ requestId: String(request._id), user: asStudent(ctx.student) });
}

test.beforeEach(() => h.resetAll());

test('1. student-selected pathway creates a pending request, not an allocation, and notifies the mentor and coordinator', async () => {
  const ctx = setup();
  const request = await create({ ...ctx, pathway: 'student_selected' });

  assert.strictEqual(request.status, 'pending');
  assert.strictEqual(request.meetingStatus, 'pending_mentor_response');
  assert.strictEqual(request.pathway, 'student_selected');
  assert.strictEqual(request.studentUserId, String(ctx.student._id));
  assert.strictEqual(rows(models.MentorAllocation).length, 0, 'a request never creates an allocation');

  const notices = rows(models.AgentNotification);
  assert.ok(notices.some((n) => n.recipientUserId === String(ctx.mentor._id) && n.severity === 'action'));
  assert.ok(notices.some((n) => n.recipientUserId === String(ctx.coordinator._id)));
  assert.ok(h.published.some((e) => e.eventType === 'mentor.request.created' && e.payload.requestId === String(request._id)));
});

test('2. the AI-recommended pathway keeps its score and explanation on the request', async () => {
  const ctx = setup();
  const request = await create({ ...ctx, pathway: 'ai_recommended' });
  assert.strictEqual(request.pathway, 'ai_recommended');
  assert.strictEqual(request.score, 82);
  assert.ok(request.reasons.some((r) => /AgriTech/.test(r)));
});

test('3. a second open request for the same startup and mentor is refused', async () => {
  const ctx = setup();
  await create(ctx);
  await assert.rejects(() => create(ctx), (error) => error.status === 409 && /already an open mentorship request/i.test(error.message));
});

test('4. a mentor who is already at capacity cannot be requested', async () => {
  const ctx = setup({ capacity: 1 });
  h.mem.seed(models.MentorAllocation, {
    id: 'alloc-other',
    projectId: 'proj-other',
    projectTitle: 'Other startup',
    status: 'allocated',
    allocatedMentorUserId: String(ctx.mentor._id),
  });
  await assert.rejects(() => create(ctx), (error) => error.status === 409 && /capacity/i.test(error.message));
});

test('5. only the requested mentor may propose a meeting', async () => {
  const ctx = setup();
  const request = await create(ctx);
  const otherMentor = h.person('mentor', 'Dr Bina Shah', { profile: { expertise: ['AgriTech'], maxMentees: 3 } });
  await assert.rejects(
    () => mentorship.proposeMeeting({ requestId: String(request._id), user: asMentor(otherMentor), ...range(10) }),
    (error) => error.status === 403
  );
});

test('6. accepting without a meeting is refused; the legacy respond endpoint only records a decline', async () => {
  const ctx = setup();
  const request = await create(ctx);
  await assert.rejects(
    () => mentorAgent.respond({ requestId: String(request._id), user: asMentor(ctx.mentor), decision: 'accept' }),
    (error) => error.status === 400 && /propose a first meeting/i.test(error.message)
  );

  await mentorAgent.respond({ requestId: String(request._id), user: asMentor(ctx.mentor), decision: 'decline', note: 'Not my area' });
  const updated = rows(models.MentorRequest).find((r) => String(r._id) === String(request._id));
  assert.strictEqual(updated.status, 'declined');
  assert.strictEqual(updated.meetingStatus, 'declined');
  assert.ok(rows(models.AgentNotification).some((n) => n.recipientUserId === String(ctx.student._id) && /declined/i.test(n.title)));
});

test('7. the mentor proposing a meeting moves the request to meeting_proposed and stores a pending meeting', async () => {
  const ctx = setup();
  const request = await create(ctx);
  const times = range(10);
  const out = await mentorship.proposeMeeting({ requestId: String(request._id), user: asMentor(ctx.mentor), ...times, agenda: 'Kick-off' });

  assert.strictEqual(out.request.status, 'meeting_proposed');
  assert.strictEqual(out.request.meetingStatus, 'awaiting_student_confirmation');
  assert.strictEqual(out.meeting.meetingWorkflowStatus, 'awaiting_student_confirmation');
  assert.strictEqual(out.meeting.startUtc.getTime(), times.startUtc.getTime());
  assert.ok(out.request.meetingId, 'the request links to the meeting');
  assert.ok(h.published.some((e) => e.eventType === 'mentor.meeting.proposed'));
});

test('8. only the founder can confirm the mentor-proposed meeting', async () => {
  const ctx = setup();
  const request = await create(ctx);
  await mentorship.proposeMeeting({ requestId: String(request._id), user: asMentor(ctx.mentor), ...range(10) });

  await assert.rejects(
    () => mentorship.confirmMeeting({ requestId: String(request._id), user: asMentor(ctx.mentor) }),
    (error) => error.status === 403 && /waiting for the student/i.test(error.message)
  );
});

test('9. founder confirmation creates a Tier-3 coordinator approval, never an allocation', async () => {
  const ctx = setup();
  const { request, meeting, approvalId } = await confirmedMeeting(ctx);

  assert.strictEqual(request.status, 'accepted');
  assert.strictEqual(request.meetingStatus, 'meeting_confirmed');
  assert.strictEqual(meeting.meetingWorkflowStatus, 'meeting_confirmed');
  assert.ok(approvalId);
  assert.strictEqual(rows(models.MentorAllocation).length, 0);

  const approval = rows(models.Approval).find((a) => String(a._id) === String(approvalId));
  assert.strictEqual(approval.type, 'mentor_allocation');
  assert.strictEqual(approval.status, 'pending');
  assert.strictEqual(approval.payload.source, 'mentorship_request');
  assert.deepStrictEqual(approval.assignedUserIds, [String(ctx.coordinator._id)]);
  assert.ok(h.published.some((e) => e.eventType === 'mentor.meeting.confirmed'));
});

test('10. coordinator approval activates exactly one allocation and the Workflow Agent engagement event', async () => {
  const ctx = setup();
  const { request, approvalId } = await confirmedMeeting(ctx);

  const decided = await approvals.decide({ approvalId, user: asCoordinator(ctx.coordinator), decision: 'approved', comment: 'Approved for the pilot.' });
  assert.ok(decided.approval);
  const allocations = rows(models.MentorAllocation);
  assert.strictEqual(allocations.length, 1);
  assert.strictEqual(allocations[0].projectId, 'proj-1');
  assert.strictEqual(allocations[0].allocatedMentorUserId, String(ctx.mentor._id));
  assert.strictEqual(allocations[0].mentorRequestId, String(request._id));
  assert.strictEqual(allocations[0].meetingId, request.meetingId);

  const activated = rows(models.MentorRequest).find((r) => String(r._id) === String(request._id));
  assert.strictEqual(activated.allocationId, allocations[0].id);
  const project = rows(models.FacultyProject)[0];
  assert.strictEqual(project.mentorUserId, String(ctx.mentor._id));
  assert.ok(h.published.some((e) => e.eventType === 'mentor.engagement.confirmed'));

  const again = await mentorship.activateAllocation(decided.approval, asCoordinator(ctx.coordinator));
  assert.strictEqual(again.alreadyActive, true);
  assert.strictEqual(rows(models.MentorAllocation).length, 1, 'activation is idempotent');
});

test('11. a coordinator rejection closes the request and creates no allocation', async () => {
  const ctx = setup();
  const { request, approvalId } = await confirmedMeeting(ctx);

  await approvals.decide({ approvalId, user: asCoordinator(ctx.coordinator), decision: 'rejected', comment: 'Needs a different domain.' });
  const updated = rows(models.MentorRequest).find((r) => String(r._id) === String(request._id));
  assert.strictEqual(updated.status, 'declined');
  assert.strictEqual(rows(models.MentorAllocation).length, 0);
  const meeting = rows(models.FacultyMeeting).find((m) => m.id === request.meetingId);
  assert.strictEqual(meeting.meetingWorkflowStatus, 'declined');
});

test('12. a reschedule keeps the confirmed time until the other party accepts, then applies it once', async () => {
  const ctx = setup();
  const { request } = await confirmedMeeting(ctx);
  const requestId = String(request._id);
  const original = rows(models.FacultyMeeting).find((m) => m.id === request.meetingId);
  const originalStart = original.startUtc.getTime();
  const times = range(12, 15);

  const rescheduled = await mentorship.requestReschedule({ requestId, user: asStudent(ctx.student), ...times, reason: 'Class clash' });
  assert.strictEqual(rescheduled.request.meetingStatus, 'reschedule_requested');
  const pending = rows(models.FacultyMeeting).find((m) => m.id === request.meetingId);
  assert.strictEqual(pending.startUtc.getTime(), originalStart, 'the confirmed time is never silently overwritten');
  assert.strictEqual(pending.pendingChange.byRole, 'student');

  const confirmed = await mentorship.confirmMeeting({ requestId, user: asMentor(ctx.mentor) });
  assert.strictEqual(confirmed.meeting.startUtc.getTime(), times.startUtc.getTime());
  assert.strictEqual(confirmed.meeting.rescheduleCount, 1);
  assert.strictEqual(confirmed.meeting.pendingChange, null);
  assert.strictEqual(rows(models.Approval).filter((a) => a.subjectId === requestId).length, 1, 'a reschedule does not duplicate the pending approval');
  assert.ok(h.published.some((e) => e.eventType === 'mentor.meeting.rescheduled'));
});

test('13. the person who proposed a change cannot confirm it themselves', async () => {
  const ctx = setup();
  const { request } = await confirmedMeeting(ctx);
  const requestId = String(request._id);
  await mentorship.requestReschedule({ requestId, user: asStudent(ctx.student), ...range(12, 15), reason: 'Class clash' });
  await assert.rejects(
    () => mentorship.confirmMeeting({ requestId, user: asStudent(ctx.student) }),
    (error) => error.status === 403 && /other person must confirm|waiting for the mentor/i.test(error.message)
  );
});

test('14. either party can cancel before allocation; cancelling an active mentorship is refused', async () => {
  const ctx = setup();
  const { request } = await confirmedMeeting(ctx);
  const cancelled = await mentorship.cancelRequest({ requestId: String(request._id), user: asStudent(ctx.student), reason: 'Not proceeding' });
  assert.strictEqual(cancelled.request.status, 'cancelled');
  const meeting = rows(models.FacultyMeeting).find((m) => m.id === request.meetingId);
  assert.strictEqual(meeting.meetingWorkflowStatus, 'cancelled');
  assert.strictEqual(rows(models.MentorAllocation).length, 0);

  // Separate engagement: allocate first, then cancellation must be refused.
  h.resetAll();
  const second = setup();
  const engagement = await confirmedMeeting(second);
  await approvals.decide({ approvalId: engagement.approvalId, user: asCoordinator(second.coordinator), decision: 'approved' });
  await assert.rejects(
    () => mentorship.cancelRequest({ requestId: String(engagement.request._id), user: asMentor(second.mentor), reason: 'later' }),
    (error) => error.status === 409 && /already active/i.test(error.message)
  );
});

test('15. time validation rejects the past, inverted ranges, over-long meetings and confirmed-calendar clashes', async () => {
  const past = range(-2);
  assert.throws(() => mentorship.validateMeetingTimes(past), /future/i);
  assert.throws(
    () => mentorship.validateMeetingTimes({ startUtc: future(5), endUtc: future(5) }),
    /end after it starts/i
  );
  const long = range(5, 8, 60 * 9);
  assert.throws(() => mentorship.validateMeetingTimes(long), /between 5 minutes and 8 hours/i);

  const ctx = setup();
  const clash = range(10);
  h.mem.seed(models.FacultyMeeting, {
    id: 'mtg-clash',
    title: 'Existing meeting',
    projectId: 'proj-2',
    projectTitle: 'Another startup',
    date: clash.startUtc.toISOString().slice(0, 10),
    startUtc: clash.startUtc,
    endUtc: clash.endUtc,
    attendeeUserIds: [String(ctx.student._id)],
    outcome: 'pending',
    meetingWorkflowStatus: 'meeting_confirmed',
    invitationStatus: 'Confirmed',
  });
  await assert.rejects(
    () => mentorship.assertNoConflict({ attendeeUserIds: [String(ctx.student._id), String(ctx.mentor._id)], start: clash.startUtc, end: clash.endUtc }),
    /overlaps/i
  );
});

test('16. stale requests expire, close their pending meeting and publish a timeout event', async () => {
  const ctx = setup();
  const request = await create(ctx);
  const row = rows(models.MentorRequest).find((r) => String(r._id) === String(request._id));
  row.dueAt = new Date(Date.now() - 60_000);

  const expired = await mentorship.expireStale();
  assert.strictEqual(expired, 1);
  const updated = rows(models.MentorRequest).find((r) => String(r._id) === String(request._id));
  assert.strictEqual(updated.status, 'timed_out');
  assert.strictEqual(updated.meetingStatus, 'expired');
  assert.ok(h.published.some((e) => e.eventType === 'mentor.timed_out' && e.payload.requestId === String(request._id)));
});

test('17. concurrent student confirmations cannot confirm the same proposal twice', async () => {
  const ctx = setup();
  const request = await create(ctx);
  await mentorship.proposeMeeting({ requestId: String(request._id), user: asMentor(ctx.mentor), ...range(10) });

  const results = await Promise.allSettled([
    mentorship.confirmMeeting({ requestId: String(request._id), user: asStudent(ctx.student) }),
    mentorship.confirmMeeting({ requestId: String(request._id), user: asStudent(ctx.student) }),
  ]);

  assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.strictEqual(results.filter((r) => r.status === 'rejected').length, 1);
  const meeting = rows(models.FacultyMeeting).find((m) => m.mentorRequestId === String(request._id));
  assert.strictEqual(meeting.meetingWorkflowStatus, 'meeting_confirmed');
});

test('18. concurrent approval actions cannot create a second active mentor allocation', async () => {
  const ctx = setup();
  const request = await create(ctx);
  await mentorship.proposeMeeting({ requestId: String(request._id), user: asMentor(ctx.mentor), ...range(10) });
  const { approvalId } = await mentorship.confirmMeeting({ requestId: String(request._id), user: asStudent(ctx.student) });

  const results = await Promise.allSettled([
    approvals.decide({ approvalId, user: asCoordinator(ctx.coordinator), decision: 'approved' }),
    approvals.decide({ approvalId, user: asCoordinator(ctx.coordinator), decision: 'approved' }),
  ]);

  assert.strictEqual(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.strictEqual(rows(models.MentorAllocation).length, 1);
  assert.strictEqual(rows(models.MentorAllocation)[0].projectId, 'proj-1');
  assert.strictEqual(rows(models.MentorAllocation)[0].allocatedMentorUserId, String(ctx.mentor._id));
});
