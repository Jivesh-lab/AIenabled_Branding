const mongoose = require('mongoose');

/**
 * One request sent to one real mentor account for one startup. Its fate is always recorded.
 *
 * Two pathways share this record:
 *   - `ai_recommended`  - the Mentor-Matching Agent ranked the mentor for the startup.
 *   - `student_selected` - the student chose the mentor from the public mentor directory.
 *
 * A mentorship request is NOT an allocation. The mentor must propose a meeting, the student must
 * confirm it, and the faculty coordinator must approve the allocation before a MentorAllocation is
 * created (see services/mentorshipWorkflow.js). `status` is the request-level state machine; the
 * meeting has its own `meetingStatus` so the two never get confused in the UI.
 */

const REQUEST_STATUSES = ['pending', 'meeting_proposed', 'awaiting_confirmation', 'accepted', 'declined', 'cancelled', 'withdrawn', 'timed_out'];

const MEETING_STATUSES = [
  'pending_mentor_response',
  'mentor_proposed_meeting',
  'awaiting_student_confirmation',
  'reschedule_requested',
  'awaiting_mentor_confirmation',
  'meeting_confirmed',
  'meeting_completed',
  'declined',
  'cancelled',
  'expired',
];

const timelineEntrySchema = new mongoose.Schema(
  {
    at: { type: Date, default: Date.now },
    action: { type: String, required: true },
    from: { type: String, default: null },
    to: { type: String, default: null },
    byUserId: { type: String, default: null },
    byRole: { type: String, default: null },
    note: { type: String, default: '' },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
  },
  { _id: false }
);

const mentorRequestSchema = new mongoose.Schema(
  {
    projectId: { type: String, required: true, index: true },
    applicationId: { type: String, default: null },
    projectTitle: { type: String, default: '' },
    mentorUserId: { type: String, required: true, index: true },
    mentorName: { type: String, default: '' },
    mentorEmail: { type: String, default: '' },
    /** The founder who owns the request (students can have team members; only the owner's account is stored). */
    studentUserId: { type: String, default: null, index: true },
    studentName: { type: String, default: '' },
    initiatedByUserId: { type: String, default: null },
    pathway: { type: String, enum: ['ai_recommended', 'student_selected', 'agent_outreach'], default: 'ai_recommended', index: true },
    message: { type: String, default: '' },
    requestedExpertise: { type: [String], default: [] },
    rank: { type: Number, default: 1 },
    score: { type: Number, default: 0 },
    reasons: { type: [String], default: [] },
    status: { type: String, enum: REQUEST_STATUSES, default: 'pending', index: true },
    meetingStatus: { type: String, enum: MEETING_STATUSES, default: 'pending_mentor_response', index: true },
    meetingId: { type: String, default: null, index: true },
    allocationId: { type: String, default: null },
    coordinatorApprovalId: { type: String, default: null },
    requestedAt: { type: Date, default: Date.now },
    dueAt: { type: Date, required: true },
    respondedAt: { type: Date, default: null },
    mentorProposedAt: { type: Date, default: null },
    studentConfirmedAt: { type: Date, default: null },
    mentorConfirmedAt: { type: Date, default: null },
    activatedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledByUserId: { type: String, default: null },
    cancelReason: { type: String, default: '' },
    responseNote: { type: String, default: '' },
    attempt: { type: Number, default: 1 },
    jobId: { type: String, default: null },
    timeline: { type: [timelineEntrySchema], default: [] },
  },
  { timestamps: true }
);

// One request per startup/mentor pair. Re-requests reuse the same row so this index stays valid.
mentorRequestSchema.index({ projectId: 1, mentorUserId: 1 }, { unique: true });
mentorRequestSchema.index({ studentUserId: 1, updatedAt: -1 });
mentorRequestSchema.index({ mentorUserId: 1, status: 1 });

module.exports = mongoose.models.MentorRequest || mongoose.model('MentorRequest', mentorRequestSchema);
module.exports.REQUEST_STATUSES = REQUEST_STATUSES;
module.exports.MEETING_STATUSES = MEETING_STATUSES;
