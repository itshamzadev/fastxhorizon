const mongoose = require('mongoose');

const { ObjectId } = mongoose.Schema.Types;

/** One conversation per customer and store. Unread counters are per side. */
const ChatThreadSchema = new mongoose.Schema({
  customerId: { type: ObjectId, ref: 'User', required: true },
  merchantId: { type: ObjectId, ref: 'Merchant', required: true, index: true },
  official: { type: Boolean, default: false }, // answered by staff in the admin panel
  lastText: { type: String, maxlength: 200, default: '' },
  lastFrom: { type: String, enum: ['customer', 'store'], default: 'customer' },
  lastMessageAt: { type: Date, default: Date.now, index: true },
  unreadCustomer: { type: Number, default: 0 },
  unreadStore: { type: Number, default: 0 },
  // Messages refused because they held contact details.
  refusedCustomer: { type: Number, default: 0 },
  refusedStore: { type: Number, default: 0 },
  blockedAt: { type: Date, default: null },
  blockedBy: { type: String, maxlength: 160, default: '' },
}, { timestamps: true });
ChatThreadSchema.index({ customerId: 1, merchantId: 1 }, { unique: true });

const ChatMessageSchema = new mongoose.Schema({
  threadId: { type: ObjectId, ref: 'ChatThread', required: true },
  from: { type: String, enum: ['customer', 'store'], required: true },
  by: { type: String, maxlength: 160, default: '', select: false }, // staff email, for the admin only
  body: { type: String, required: true, maxlength: 1000 },
  product: { _id: false, id: ObjectId, name: String, image: String },
}, { timestamps: { createdAt: true, updatedAt: false } });
ChatMessageSchema.index({ threadId: 1, _id: 1 });

module.exports = {
  ChatThread: mongoose.model('ChatThread', ChatThreadSchema),
  ChatMessage: mongoose.model('ChatMessage', ChatMessageSchema),
};
