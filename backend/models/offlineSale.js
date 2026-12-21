const mongoose = require('mongoose');

const OfflineSaleSchema = new mongoose.Schema({
  saleNumber: { type: String, required: true, unique: true, index: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
  quantity: { type: Number, required: true, min: 1 },
  sellingPrice: { type: Number, required: true, min: 0 },
  discount: { type: Number, min: 0, default: 0 },
  saleDate: { type: Date, default: Date.now },
  channel: { type: String, enum: ['OFFLINE', 'WEBSITE', 'OTHER'], default: 'OFFLINE' },
  customer: { name: { type: String, default: '' }, phone: { type: String, default: '' }, paymentMethod: { type: String, default: '' } },
  // Price on the website at the time, and the money received after discount.
  listPrice: { type: Number, min: 0, default: null },
  amount: { type: Number, min: 0, default: null },
  // Who arranged the sale (id from services/shopSales.js) and their commission.
  salesperson: { type: String, default: '', index: true },
  commission: { type: Number, min: 0, default: 0 },
  // The scanned piece, when the sale was made with its tag.
  unitNumber: { type: Number, default: null, index: true },
  variantTracked: { type: Boolean, default: undefined },
  cancelledAt: { type: Date, default: null },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  cancelReason: { type: String, default: '' },
  notes: { type: String, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  inventoryEventId: { type: String, required: true, unique: true },
}, { timestamps: true });

module.exports = mongoose.model('OfflineSale', OfflineSaleSchema);
