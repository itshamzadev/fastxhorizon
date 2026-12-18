const mongoose = require('mongoose');

/**
 * Immutable seller ledger. Balances are never stored as editable numbers:
 * every balance is the sum of entries per bucket. Each entry has a unique
 * idempotency key, so replaying the same business event can never credit or
 * debit twice. Corrections are new 'adjustment' entries with a reason; no
 * entry is ever updated or deleted (guarded below).
 *
 * Buckets:
 *   pending    earnings recorded after delivery, waiting for the hold period
 *   available  withdrawable
 *   reserved   held by an open withdrawal request
 *   paid_out   paid to the seller's bank account
 */
const LEDGER_TYPES = [
  'sale',                 // + gross line amount (pending)
  'commission',           // - marketplace commission (pending)
  'withholding_tax',      // - statutory deduction (pending), only when configured
  'release',              // pending -> available (two entries, -/+)
  'refund',               // - refunded amount (pending or available)
  'commission_reversal',  // + commission returned on refund
  'withholding_reversal', // + withholding returned on refund
  'withdrawal_reserve',   // available -> reserved
  'withdrawal_release',   // reserved -> available (rejected / failed)
  'withdrawal_paid',      // reserved -> paid_out
  'withdrawal_reversal',  // paid_out -> available (bank returned the payment)
  'adjustment',           // authorised manual correction with reason
];
const BUCKETS = ['pending', 'available', 'reserved', 'paid_out'];

const LedgerEntrySchema = new mongoose.Schema({
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', required: true },
  type: { type: String, enum: LEDGER_TYPES, required: true },
  bucket: { type: String, enum: BUCKETS, required: true },
  amountMinor: { type: Number, required: true, validate: { validator: Number.isSafeInteger, message: 'amountMinor must be an integer (paisa).' } },
  currency: { type: String, enum: ['PKR'], default: 'PKR' },
  idempotencyKey: { type: String, required: true, unique: true, maxlength: 200 },
  sellerOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerOrder', default: null },
  parentOrderNumber: { type: String, default: '' },
  lineId: { type: mongoose.Schema.Types.ObjectId, default: null },
  withdrawalId: { type: mongoose.Schema.Types.ObjectId, ref: 'WithdrawalRequest', default: null },
  description: { type: String, maxlength: 300, default: '' },
  reason: { type: String, maxlength: 1000, default: '' },
  createdByType: { type: String, enum: ['system', 'admin'], default: 'system' },
  createdById: { type: mongoose.Schema.Types.ObjectId, default: null },
  createdByEmail: { type: String, default: '' },
}, { timestamps: { createdAt: true, updatedAt: false } });

LedgerEntrySchema.index({ merchantId: 1, bucket: 1 });
LedgerEntrySchema.index({ merchantId: 1, createdAt: -1 });
LedgerEntrySchema.index({ sellerOrderId: 1 });

function immutable(next) { next(new Error('LEDGER_IMMUTABLE')); }
['updateOne', 'updateMany', 'findOneAndUpdate', 'replaceOne', 'findOneAndReplace', 'deleteOne', 'deleteMany', 'findOneAndDelete'].forEach((op) => {
  LedgerEntrySchema.pre(op, immutable);
});
LedgerEntrySchema.pre('save', function onlyInsert(next) {
  if (!this.isNew) return next(new Error('LEDGER_IMMUTABLE'));
  return next();
});

module.exports = mongoose.model('LedgerEntry', LedgerEntrySchema);
module.exports.LEDGER_TYPES = LEDGER_TYPES;
module.exports.BUCKETS = BUCKETS;
