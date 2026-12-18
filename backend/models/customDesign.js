const mongoose = require('mongoose');

/**
 * A customer's own artwork for a customizable product (for example a printed
 * mug). The original file is stored byte-for-byte under the private data
 * folder (never publicly served) so it can be printed at full quality.
 * `token` is the unguessable public reference the storefront keeps in the
 * cart; the order line stores the upload id once the order is placed.
 */
const schema = new mongoose.Schema({
  token: { type: String, required: true, unique: true, index: true },
  storagePath: { type: String, required: true },
  previewPath: { type: String, required: true },
  originalName: { type: String, maxlength: 160, default: '' },
  mimeType: { type: String, required: true },
  bytes: { type: Number, required: true },
  width: { type: Number, required: true },
  height: { type: Number, required: true },
  sha256: { type: String, required: true, index: true },
  lowResolution: { type: Boolean, default: false },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', default: null, index: true },
  orderNumber: { type: String, default: '' },
  attachedAt: { type: Date, default: null },
}, { timestamps: true });

module.exports = mongoose.model('CustomDesign', schema);
