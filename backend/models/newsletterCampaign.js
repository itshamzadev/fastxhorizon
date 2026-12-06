const mongoose = require('mongoose');

/**
 * An email sent from Admin → Newsletter to confirmed subscribers. Only
 * confirmed subscribers are ever emailed; the audience is either everyone
 * or one list (e.g. 'perfume-launch').
 */
const newsletterCampaignSchema = new mongoose.Schema(
  {
    subject: { type: String, required: true, trim: true, maxlength: 150 },
    body: { type: String, required: true, maxlength: 10000 },
    audience: { type: String, default: 'all', maxlength: 40 },
    status: { type: String, enum: ['sending', 'sent', 'failed'], default: 'sending', index: true },
    recipients: { type: Number, default: 0 },
    sent: { type: Number, default: 0 },
    failed: { type: Number, default: 0 },
    lastError: { type: String, default: '', maxlength: 500 },
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
    createdByEmail: { type: String, default: '' },
    startedAt: { type: Date, default: null },
    finishedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

module.exports = mongoose.model('NewsletterCampaign', newsletterCampaignSchema);
