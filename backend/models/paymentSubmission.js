const mongoose = require('mongoose');

const schema = new mongoose.Schema({
  // 'order': proof for an order. 'wallet_topup': money sent to add to the
  // customer's FXH Wallet; it has no order, and orderNumber holds its TU- number.
  kind: { type: String, enum: ['order', 'wallet_topup'], default: 'order', index: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required() { return this.kind !== 'wallet_topup'; }, default: null, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
  orderNumber: { type: String, required: true, index: true },
  email: { type: String, required: true, lowercase: true, index: true },
  methodKey: { type: String, required: true },
  amount: { type: Number, required: true, min: 0 },
  currency: { type: String, enum: ['PKR'], default: 'PKR' },
  state: { type: String, enum: ['PENDING_SUBMISSION', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'CANCELLED'], default: 'PENDING_VERIFICATION', index: true },
  methodSnapshot: { type: mongoose.Schema.Types.Mixed, required: true },
  values: { type: mongoose.Schema.Types.Mixed, default: {} },
  evidence: [{ fieldId: String, name: String, mimeType: String, size: Number, data: { type: String, select: false } }],
  referenceFingerprint: { type: String, index: true, sparse: true },
  // Set while the submission is pending or verified; removed on rejection.
  // The unique index makes a transaction reference usable by one live
  // submission only, even under concurrent requests.
  activeReference: { type: String, default: undefined },
  attempt: { type: Number, min: 1, default: 1 },
  previousSubmissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentSubmission', default: null },
  rejectionReason: { type: String, maxlength: 500, default: '' },
  verificationNote: { type: String, maxlength: 500, default: '' },
  receivedAmount: { type: Number, min: 0, default: null },
  history: [{
    _id: false,
    action: { type: String, required: true },
    at: { type: Date, default: Date.now },
    actor: { type: String, enum: ['customer', 'admin', 'system'], required: true },
    adminEmail: { type: String, default: '' },
    note: { type: String, maxlength: 500, default: '' },
  }],
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  decidedAt: { type: Date, default: null },
}, { timestamps: true });

schema.index({ orderId: 1, state: 1 });
schema.index({ activeReference: 1 }, { unique: true, sparse: true });
schema.index({ methodKey: 1, state: 1, createdAt: -1 });

module.exports = mongoose.model('PaymentSubmission', schema);
