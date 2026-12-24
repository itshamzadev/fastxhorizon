const mongoose = require('mongoose');

/**
 * Durable email outbox. One document per message. Business code only inserts
 * jobs (idempotently); the worker leases and sends them.
 *
 * Status meanings (shown honestly in the admin UI):
 *   queued / scheduled    waiting to be sent (scheduled = runAt in the future)
 *   processing            leased by a worker
 *   smtp_accepted         the provider accepted the message (NOT proof of inbox delivery)
 *   retry_scheduled       temporary failure or deferral; will retry with backoff
 *   uncertain             the outcome is unknown (connection lost while sending);
 *                         never retried automatically to avoid duplicates
 *   failed                permanent failure or retries exhausted
 *   bounced               a verified bounce was recorded
 *   suppressed            not sent: recipient suppressed, unsubscribed or not allowed
 *   cancelled             cancelled by an admin or by a safety rule
 */
const STATUSES = ['queued', 'scheduled', 'processing', 'smtp_accepted', 'retry_scheduled', 'uncertain', 'failed', 'bounced', 'suppressed', 'cancelled'];
const TERMINAL = ['smtp_accepted', 'failed', 'bounced', 'suppressed', 'cancelled'];
const CATEGORIES = ['security', 'account', 'payment', 'order', 'billing', 'support', 'internal', 'report', 'marketing', 'system', 'test', 'seller'];

const historySchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  status: { type: String, required: true },
  note: { type: String, default: '', maxlength: 300 },
}, { _id: false });

const schema = new mongoose.Schema({
  idempotencyKey: { type: String, required: true, unique: true, maxlength: 300 },
  templateId: { type: String, required: true, index: true },
  templateVersion: { type: Number, default: 1 },
  category: { type: String, enum: CATEGORIES, required: true, index: true },
  eventKey: { type: String, default: '', index: true },
  priority: { type: Number, min: 1, max: 9, default: 5 },
  sender: { type: String, required: true },
  fromAddress: { type: String, required: true },
  fromName: { type: String, default: 'FASTXHORIZON' },
  to: { type: String, required: true, lowercase: true, trim: true, maxlength: 254, index: true },
  replyTo: { type: String, default: '' },
  subject: { type: String, default: '', maxlength: 250 },
  // Template variables without secrets. Secrets (codes, reset links) are kept
  // only in `sealed` (encrypted) and removed once the job is finished.
  vars: { type: mongoose.Schema.Types.Mixed, default: {} },
  sealed: { type: String, default: null, select: false },
  attachments: [{ _id: false, kind: { type: String, enum: ['invoice', 'report_csv'] }, ref: String }],
  manual: { type: Boolean, default: false },
  // Test messages (admin tests, campaign tests) may be sent before activation.
  isTest: { type: Boolean, default: false },
  createdBy: { type: String, default: '' },
  status: { type: String, enum: STATUSES, default: 'queued', index: true },
  runAt: { type: Date, default: Date.now, index: true },
  expiresAt: { type: Date, default: null },
  attempts: { type: Number, default: 0 },
  maxAttempts: { type: Number, default: 6 },
  lastAttemptAt: { type: Date, default: null },
  sendStartedAt: { type: Date, default: null },
  leaseOwner: { type: String, default: null },
  leaseUntil: { type: Date, default: null },
  acceptedAt: { type: Date, default: null },
  providerMessageId: { type: String, default: '' },
  transportResponse: { type: String, default: '', maxlength: 500 },
  failureCode: { type: String, default: '' },
  failureReason: { type: String, default: '', maxlength: 500 },
  related: {
    orderId: { type: mongoose.Schema.Types.ObjectId, default: null },
    orderNumber: { type: String, default: '' },
    userId: { type: mongoose.Schema.Types.ObjectId, default: null },
    submissionId: { type: mongoose.Schema.Types.ObjectId, default: null },
    refundId: { type: mongoose.Schema.Types.ObjectId, default: null },
    invoiceId: { type: mongoose.Schema.Types.ObjectId, default: null },
    messageId: { type: mongoose.Schema.Types.ObjectId, default: null },
    campaignId: { type: mongoose.Schema.Types.ObjectId, default: null },
    subscriberId: { type: mongoose.Schema.Types.ObjectId, default: null },
    // Seller email: the store owner the email belongs to, and the store.
    sellerUserId: { type: mongoose.Schema.Types.ObjectId, default: null },
    merchantId: { type: mongoose.Schema.Types.ObjectId, default: null },
  },
  // Environment + database that created the job. A worker never sends jobs
  // created elsewhere (e.g. production jobs inside a restored local copy).
  origin: { type: String, required: true },
  history: { type: [historySchema], default: [] },
  // Finished jobs are removed after the retention period (TTL index).
  purgeAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ status: 1, priority: 1, runAt: 1 });
schema.index({ 'related.campaignId': 1, status: 1 });
schema.index({ 'related.orderId': 1 });
schema.index({ createdAt: -1 });
schema.index({ acceptedAt: -1, category: 1 });
schema.index({ purgeAt: 1 }, { expireAfterSeconds: 0 });

module.exports = mongoose.model('EmailJob', schema);
module.exports.STATUSES = STATUSES;
module.exports.TERMINAL = TERMINAL;
module.exports.CATEGORIES = CATEGORIES;
