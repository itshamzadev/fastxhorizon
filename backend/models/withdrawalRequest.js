const mongoose = require('mongoose');

const WITHDRAWAL_STATUSES = ['requested', 'under_review', 'approved', 'processing', 'paid', 'rejected', 'failed', 'reversed'];

const WithdrawalRequestSchema = new mongoose.Schema({
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', required: true, index: true },
  amountMinor: { type: Number, required: true, min: 1, validate: { validator: Number.isSafeInteger, message: 'amountMinor must be an integer (paisa).' } },
  currency: { type: String, enum: ['PKR'], default: 'PKR' },
  bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerBankAccount', required: true },
  bankSnapshot: {
    bankName: String,
    accountHolderName: String,
    accountNumberMasked: String,
    ibanMasked: String,
  },
  status: { type: String, enum: WITHDRAWAL_STATUSES, default: 'requested', index: true },
  // Seller-supplied key: a retried request returns the original instead of
  // reserving the balance twice.
  idempotencyKey: { type: String, required: true, maxlength: 120 },
  transactionReference: { type: String, trim: true, maxlength: 120, default: '' },
  adminNotes: { type: String, maxlength: 2000, default: '' },
  sellerNote: { type: String, maxlength: 500, default: '' },
  paymentProofKey: { type: String, default: '', select: false },
  history: [{
    _id: false,
    status: String,
    actor: { type: String, enum: ['seller', 'admin', 'system'] },
    actorEmail: { type: String, default: '' },
    note: { type: String, maxlength: 1000, default: '' },
    at: { type: Date, default: Date.now },
  }],
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  paidAt: { type: Date, default: null },
}, { timestamps: true });

WithdrawalRequestSchema.index({ merchantId: 1, idempotencyKey: 1 }, { unique: true });
// At most one open request per merchant (prevents duplicate withdrawals).
WithdrawalRequestSchema.index({ merchantId: 1 }, { unique: true, partialFilterExpression: { status: { $in: ['requested', 'under_review', 'approved', 'processing'] } }, name: 'one_open_withdrawal_per_merchant' });

module.exports = mongoose.model('WithdrawalRequest', WithdrawalRequestSchema);
module.exports.WITHDRAWAL_STATUSES = WITHDRAWAL_STATUSES;
