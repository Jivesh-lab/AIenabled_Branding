const mongoose = require('mongoose');

const meetingSlotLockSchema = new mongoose.Schema(
  {
    id: { type: String, required: true, unique: true },
    ownerToken: { type: String, required: true },
    meetingId: { type: String, default: null },
    expiresAt: { type: Date, required: true, index: true },
  },
  { timestamps: true }
);

module.exports = mongoose.models.MeetingSlotLock || mongoose.model('MeetingSlotLock', meetingSlotLockSchema);
