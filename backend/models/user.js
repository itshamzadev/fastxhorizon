const mongoose = require('mongoose');

const UserSchema = new mongoose.Schema({
  name: {
    type: String,
    required: true
  },
  email: {
    type: String,
    required: true,
    unique: true
  },
  password: {
    type: String,
    required: true
  },
  date: {
    type: Date,
    default: Date.now
  },
  status: {
    type: String,
    enum: ['active', 'suspended'],
    default: 'active'
  },
  wishlist: [{ type: mongoose.Schema.Types.ObjectId, ref: 'Product' }],
  // Email verification is informational (it does not block sign-in), so
  // accounts created before it existed keep working.
  emailVerifiedAt: { type: Date, default: null },
  // Only hashes are stored. Raw tokens and codes exist only in the email.
  emailVerification: {
    tokenHash: { type: String, default: null, select: false },
    codeHash: { type: String, default: null, select: false },
    expiresAt: { type: Date, default: null, select: false },
    attempts: { type: Number, default: 0, select: false },
    sentAt: { type: Date, default: null, select: false },
  },
  passwordReset: {
    tokenHash: { type: String, default: null, select: false },
    expiresAt: { type: Date, default: null, select: false },
    requestedAt: { type: Date, default: null, select: false },
  },
  // Sign-in tokens issued before this moment are rejected (set on password change).
  passwordChangedAt: { type: Date, default: null }
});

UserSchema.index({ 'passwordReset.tokenHash': 1 }, { sparse: true });
UserSchema.index({ 'emailVerification.tokenHash': 1 }, { sparse: true });

module.exports = mongoose.model('User', UserSchema);
