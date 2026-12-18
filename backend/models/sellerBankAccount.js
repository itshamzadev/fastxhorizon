const mongoose = require('mongoose');

/**
 * Seller payout bank account. Account number and IBAN are encrypted at rest;
 * only masked forms are stored in clear. Any change creates a NEW record in
 * 'pending_verification' and leaves the verified one in place until an admin
 * verifies the new one (which then supersedes the old one).
 */
const SellerBankAccountSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerApplication', default: null },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null, index: true },
  bankName: { type: String, required: true, trim: true, maxlength: 100 },
  accountHolderName: { type: String, required: true, trim: true, maxlength: 160 },
  accountNumberEncrypted: { type: String, required: true, select: false },
  accountNumberMasked: { type: String, required: true },
  ibanEncrypted: { type: String, required: true, select: false },
  ibanMasked: { type: String, required: true },
  branchName: { type: String, trim: true, maxlength: 120, default: '' },
  branchCode: { type: String, trim: true, maxlength: 20, default: '' },
  ownershipDocumentId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerDocument', default: null },
  status: { type: String, enum: ['pending_verification', 'verified', 'rejected', 'superseded'], default: 'pending_verification', index: true },
  reviewNote: { type: String, maxlength: 1000, default: '' },
  verifiedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  verifiedAt: { type: Date, default: null },
}, { timestamps: true });

// One verified payout account per merchant at a time.
SellerBankAccountSchema.index({ merchantId: 1 }, { unique: true, partialFilterExpression: { status: 'verified', merchantId: { $type: 'objectId' } }, name: 'one_verified_account_per_merchant' });

module.exports = mongoose.model('SellerBankAccount', SellerBankAccountSchema);
