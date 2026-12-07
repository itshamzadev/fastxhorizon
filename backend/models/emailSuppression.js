const mongoose = require('mongoose');

/**
 * Addresses that must not receive some or all email.
 *   unsubscribed  marketing only (transactional email still goes out)
 *   bounced       hard bounce verified by the mail server: nothing is sent
 *   complaint     spam complaint: marketing only
 *   manual        added by an admin: marketing only
 */
const schema = new mongoose.Schema({
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  reason: { type: String, enum: ['unsubscribed', 'bounced', 'complaint', 'manual'], required: true },
  scope: { type: String, enum: ['marketing', 'all'], default: 'marketing' },
  source: { type: String, default: '', maxlength: 120 },
  detail: { type: String, default: '', maxlength: 300 },
}, { timestamps: true });

module.exports = mongoose.model('EmailSuppression', schema);
