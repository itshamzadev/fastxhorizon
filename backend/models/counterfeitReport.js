const mongoose = require('mongoose');

/** A customer's report that a product is fake. Only confirmed reports count. */
const CounterfeitReportSchema = new mongoose.Schema({
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', required: true, index: true },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  productName: { type: String, maxlength: 300, default: '' },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
  bought: { type: Boolean, default: false }, // this customer received the product from this seller
  details: { type: String, required: true, maxlength: 1500 },
  photos: [{ _id: false, documentKey: { type: String, select: false }, name: String, mimeType: String, size: Number }],
  status: { type: String, enum: ['open', 'confirmed', 'rejected'], default: 'open', index: true },
  decisionNote: { type: String, maxlength: 1000, default: '' },
  decidedBy: { type: String, maxlength: 160, default: '' },
  decidedAt: { type: Date, default: null },
}, { timestamps: true });

// One report per customer and product.
CounterfeitReportSchema.index({ userId: 1, productId: 1 }, { unique: true });

module.exports = mongoose.model('CounterfeitReport', CounterfeitReportSchema);
