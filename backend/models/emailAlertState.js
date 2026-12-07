const mongoose = require('mongoose');

/**
 * Cooldown and grouping state for internal alerts. While an alert key is in
 * its cooldown, further occurrences are counted instead of emailed; the next
 * email reports how many were grouped.
 */
const schema = new mongoose.Schema({
  alertKey: { type: String, required: true, unique: true, maxlength: 200 },
  lastSentAt: { type: Date, default: null },
  suppressedCount: { type: Number, default: 0 },
  lastOccurredAt: { type: Date, default: null },
  lastTitle: { type: String, default: '', maxlength: 200 },
}, { timestamps: true });

module.exports = mongoose.model('EmailAlertState', schema);
