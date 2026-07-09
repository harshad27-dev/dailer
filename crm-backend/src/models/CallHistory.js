const mongoose = require('mongoose');

const callHistorySchema = new mongoose.Schema({
  callId: {
    type: String,
    required: true,
    unique: true,
    index: true
  },
  employee: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Employee',
    required: true,
    index: true
  },
  customer: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'Customer',
    required: true,
    index: true
  },
  customerPhone: {
    type: String,
    required: true
  },
  employeePhone: String,
  direction: {
    type: String,
    enum: ['outbound', 'inbound'],
    default: 'outbound'
  },

  // ── State Timestamps ──
  initiatedAt: Date,
  callingAt: Date,
  ringingAt: Date,
  connectedAt: Date,
  endedAt: Date,

  // ── Duration ──
  durationSeconds: {
    type: Number,
    default: 0
  },
  durationFormatted: {
    type: String,
    default: '0s'
  },

  // ── Status ──
  status: {
    type: String,
    enum: [
      'INITIATED',
      'CALLING',
      'RINGING',
      'CONNECTED',
      'COMPLETED',
      'FAILED',
      'MISSED',
      'REJECTED',
      'BUSY',
      'NO_ANSWER',
      'CANCELLED'
    ],
    default: 'INITIATED',
    index: true
  },

  // ── Post-Call Data ──
  callNotes: String,
  recordingUrl: String,
  disposition: {
    type: String,
    enum: ['interested', 'not_interested', 'callback', 'closed', 'no_response', null],
    default: null
  },
  followUpDate: Date,

  // ── Device Info ──
  deviceInfo: {
    simSlot: Number,
    carrierName: String,
    networkType: String,
    deviceModel: String
  },

  // ── Error Info ──
  failureReason: String

}, {
  timestamps: true
});

// Helper: format duration
callHistorySchema.methods.formatDuration = function () {
  const secs = this.durationSeconds || 0;
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remainSecs = secs % 60;
  if (mins < 60) return `${mins}m ${remainSecs}s`;
  const hrs = Math.floor(mins / 60);
  const remainMins = mins % 60;
  return `${hrs}h ${remainMins}m ${remainSecs}s`;
};

// Index for efficient queries
callHistorySchema.index({ employee: 1, createdAt: -1 });
callHistorySchema.index({ customer: 1, createdAt: -1 });

module.exports = mongoose.model('CallHistory', callHistorySchema);
