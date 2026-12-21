const mongoose = require('mongoose');

const UNIT_STATUSES = ['AVAILABLE', 'RESERVED', 'SOLD', 'SHIPPED', 'RETURNED', 'DAMAGED', 'LOST', 'QUARANTINED', 'INACTIVE'];

/**
 * One physical piece with its own FXH Code. `_id` is the number in the code
 * and is never given to another piece. Name, price and stock stay in the
 * product; a unit does not change stock.
 */
const schema = new mongoose.Schema({
  _id: { type: Number, min: 1, max: 0xffffffff },
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
  status: { type: String, enum: UNIT_STATUSES, default: 'AVAILABLE' },
}, { timestamps: true });

module.exports = mongoose.model('ProductUnit', schema);
