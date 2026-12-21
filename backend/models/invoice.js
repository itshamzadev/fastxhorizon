const mongoose = require('mongoose');

/**
 * Invoices, receipts and credit notes. The document is an immutable snapshot
 * of the order at issue time; the PDF is generated from this snapshot on
 * demand, so no files are stored. One document per (order, kind): a unique
 * index prevents duplicates even under concurrent requests.
 */
const lineSchema = new mongoose.Schema({
  name: String, sku: String, variant: String, quantity: Number, unitPrice: Number, lineTotal: Number,
}, { _id: false });

const schema = new mongoose.Schema({
  number: { type: String, required: true, unique: true },
  kind: { type: String, enum: ['invoice', 'credit_note'], required: true },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true },
  orderNumber: { type: String, required: true, index: true },
  refundId: { type: mongoose.Schema.Types.ObjectId, ref: 'Refund', default: null },
  issuedAt: { type: Date, default: Date.now },
  customer: { name: String, email: String, phone: String, address: String },
  lines: { type: [lineSchema], default: [] },
  currency: { type: String, default: 'PKR' },
  subtotal: { type: Number, required: true },
  discount: { type: Number, default: 0 },
  shipping: { type: Number, default: 0 },
  tax: { type: Number, default: 0 },
  wallet: { type: Number, default: 0 },
  total: { type: Number, required: true },
  paymentStatus: { type: String, required: true },
  paymentMethod: { type: String, default: '' },
  paymentReference: { type: String, default: '' },
  paidAt: { type: Date, default: null },
  note: { type: String, default: '', maxlength: 500 },
  createdBy: { type: String, default: 'system' },
}, { timestamps: true });

schema.index({ orderId: 1, kind: 1, refundId: 1 }, { unique: true });

module.exports = mongoose.model('Invoice', schema);
