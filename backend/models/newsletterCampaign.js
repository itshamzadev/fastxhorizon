const mongoose = require('mongoose');

/**
 * A marketing email to confirmed subscribers (sent from marketing@).
 *
 * Lifecycle: draft → pending_approval → scheduled → sending → sent
 *            (paused while sending; cancelled at any time before it finishes)
 * Approval requires a Super Admin with password + MFA re-confirmation. Only
 * confirmed, non-suppressed subscribers are ever emailed. Campaigns created
 * before this lifecycle existed keep their old 'sending' / 'sent' / 'failed'.
 */
const STATUSES = ['draft', 'pending_approval', 'scheduled', 'sending', 'paused', 'sent', 'cancelled', 'failed'];

const newsletterCampaignSchema = new mongoose.Schema(
  {
    subject: { type: String, required: true, trim: true, maxlength: 150 },
    heading: { type: String, default: '', trim: true, maxlength: 120 },
    preheader: { type: String, default: '', trim: true, maxlength: 150 },
    body: { type: String, required: true, maxlength: 10000 },
    ctaLabel: { type: String, default: '', trim: true, maxlength: 40 },
    ctaUrl: { type: String, default: '', trim: true, maxlength: 500 },
    productSkus: { type: [String], default: [] },
    audience: { type: String, default: 'all', maxlength: 40 },
    status: { type: String, enum: STATUSES, default: 'draft', index: true },
    scheduledAt: { type: Date, default: null },
    recipients: { type: Number, default: 0 },
    queued: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    suppressed: { type: Number, default: 0 },
    lastError: { type: String, default: '', maxlength: 500 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    createdByEmail: { type: String, default: '' },
    submittedAt: { type: Date, default: null },
    submittedBy: { type: String, default: '' },
    approvedAt: { type: Date, default: null },
    approvedBy: { type: String, default: '' },
    approvedRecipients: { type: Number, default: null },
    pausedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelledBy: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('NewsletterCampaign', newsletterCampaignSchema);
module.exports.STATUSES = STATUSES;
