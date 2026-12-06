const mongoose = require('mongoose');

const NoteSchema = new mongoose.Schema(
  {
    text: { type: String, required: true, maxlength: 2000 },
    by: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

/**
 * Questions and contact messages sent from the storefront (Support page and
 * "Ask a question" on a product page). Handled in Admin → Customer messages.
 */
const customerMessageSchema = new mongoose.Schema(
  {
    reference: { type: String, required: true, unique: true },
    name: { type: String, required: true, trim: true, maxlength: 80 },
    email: { type: String, default: '', lowercase: true, trim: true, maxlength: 254 },
    phone: { type: String, default: '', trim: true, maxlength: 20 },
    topic: { type: String, required: true, maxlength: 60 },
    message: { type: String, required: true, maxlength: 3000 },
    orderNumber: { type: String, default: '', trim: true, maxlength: 40 },
    product: {
      id: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', default: null },
      name: { type: String, default: '' },
      sku: { type: String, default: '' },
    },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    status: { type: String, enum: ['new', 'in_progress', 'replied', 'closed'], default: 'new', index: true },
    notes: { type: [NoteSchema], default: [] },
    handledBy: { type: String, default: '' },
    statusChangedAt: { type: Date, default: null },
  },
  { timestamps: true },
);

customerMessageSchema.index({ createdAt: -1 });

module.exports = mongoose.model('CustomerMessage', customerMessageSchema);
