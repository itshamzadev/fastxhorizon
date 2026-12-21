const mongoose = require('mongoose');

/** Commission handed to a salesperson. A mistake is cancelled, never deleted. */
const schema = new mongoose.Schema({
  eventId: { type: String, required: true, unique: true },
  salesperson: { type: String, required: true, index: true },
  amount: { type: Number, required: true, min: 1 },
  method: { type: String, trim: true, maxlength: 60, default: '' },
  note: { type: String, trim: true, maxlength: 300, default: '' },
  recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', required: true },
  cancelledAt: { type: Date, default: null },
  cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  cancelReason: { type: String, trim: true, maxlength: 300, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('CommissionPayout', schema);
