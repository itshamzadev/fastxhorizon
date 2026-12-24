const mongoose = require('mongoose');

/**
 * FXH Wallet: store credit of one customer, in whole rupees. The balance and its entries
 * live in one document, so every change is a single atomic update: money can
 * never be spent twice and an entry key can never be used twice.
 */
const EntrySchema = new mongoose.Schema({
  key: { type: String, required: true, maxlength: 160 },
  type: { type: String, enum: ['credit', 'topup', 'refund', 'spent', 'returned', 'correction'], required: true },
  amount: { type: Number, required: true }, // negative when money leaves the wallet
  balanceAfter: { type: Number, default: null },
  orderNumber: { type: String, maxlength: 40, default: '' },
  note: { type: String, maxlength: 300, default: '' },
  by: { type: String, maxlength: 160, default: '' }, // staff only
  at: { type: Date, default: Date.now },
}, { _id: false });

const WalletSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  balance: { type: Number, min: 0, default: 0 },
  entries: { type: [EntrySchema], default: [] },
}, { timestamps: true });

module.exports = mongoose.model('Wallet', WalletSchema);
