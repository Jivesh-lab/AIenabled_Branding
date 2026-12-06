const mongoose = require('mongoose');

const facultyMeetingSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    title: { type: String, required: true },
    projectId: { type: String, required: true },
    projectTitle: { type: String, required: true },
    participants: { type: [String], default: [] },
    date: { type: String, required: true },
    startTime: { type: String, default: '14:00' },
    durationMinutes: { type: Number, default: 45 },
    timeZone: { type: String, default: 'IST (UTC+5:30)' },
    meetingType: { type: String, default: 'Milestone Review' },
    agenda: { type: String, default: '' },
    meetingProvider: { type: String, default: 'In-Person (DBITIC Lab 402)' },
    meetingLinkOrLocation: { type: String, default: 'DBIT Incubation Centre, Lab 402' },
    invitationStatus: { type: String, default: 'Sent' },
    notes: { type: String, default: '' },
    attendanceLogged: { type: Boolean, default: false },
    // Set when an agent booked the meeting: real instants, real attendee accounts and what actually happened.
    source: { type: String, default: 'manual' },
    startUtc: { type: Date, default: null, index: true },
    endUtc: { type: Date, default: null },
    attendeeUserIds: { type: [String], default: [], index: true },
    calendarMode: { type: String, enum: ['none', 'google', 'ics_email', 'sandbox'], default: 'none' },
    googleEventId: { type: String, default: null },
    googleOrganizerUserId: { type: String, default: null },
    icsUid: { type: String, default: null },
    outcome: { type: String, enum: ['pending', 'held', 'no_show', 'cancelled'], default: 'pending' },
    outcomeAt: { type: Date, default: null },
    rescheduleCount: { type: Number, default: 0 },
    kind: { type: String, default: 'general' },
    responses: { type: mongoose.Schema.Types.Mixed, default: {} },
    dedupeKey: { type: String, default: undefined },
    calendarSyncStatus: { type: String, enum: ['synced', 'pending', 'failed', 'not_applicable'], default: 'not_applicable' },
    calendarSyncError: { type: String, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: String, default: null },

    // ---- Mentorship engagement workflow ---------------------------------------------------------
    // A mentorship meeting belongs to exactly one MentorRequest. Its workflow status is separate from
    // `outcome` (which records what physically happened: held / no_show / cancelled).
    mentorRequestId: { type: String, default: null, index: true },
    meetingWorkflowStatus: {
      type: String,
      enum: [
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
      ],
      default: null,
      index: true,
    },
    proposedByUserId: { type: String, default: null },
    proposedByRole: { type: String, default: null },
    proposedStartUtc: { type: Date, default: null },
    proposedEndUtc: { type: Date, default: null },
    /** A change requested by either party. Existing confirmed times stay untouched until the other party confirms. */
    pendingChange: { type: mongoose.Schema.Types.Mixed, default: null },
    confirmedByUserIds: { type: [String], default: [] },
    rescheduleHistory: { type: [mongoose.Schema.Types.Mixed], default: [] },
  },
  { timestamps: true }
);

facultyMeetingSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });

module.exports = mongoose.models.FacultyMeeting || mongoose.model('FacultyMeeting', facultyMeetingSchema);
