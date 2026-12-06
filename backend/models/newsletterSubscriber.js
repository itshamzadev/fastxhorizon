const mongoose = require('mongoose');

const newsletterSubscriberSchema = new mongoose.Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true, index: true },
    status: { type: String, enum: ['pending', 'confirmed', 'unsubscribed'], default: 'pending', index: true },
    // Where the person first signed up, and every list they asked to join
    // (e.g. 'footer', 'perfume-launch').
    source: { type: String, default: 'footer', maxlength: 40 },
    interests: { type: [String], default: [], index: true },
    consentAt: { type: Date, required: true },
    confirmedAt: { type: Date, default: null },
    unsubscribedAt: { type: Date, default: null },
    confirmationTokenHash: { type: String, default: null, select: false, index: true },
    confirmationTokenExpiresAt: { type: Date, default: null, select: false },
  },
  { timestamps: true },
);

module.exports = mongoose.model('NewsletterSubscriber', newsletterSubscriberSchema);
