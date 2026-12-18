const mongoose = require('mongoose');

const TICKET_CATEGORIES = ['account_verification', 'document_verification', 'product_approval', 'order_issue', 'shipping_issue', 'payment_issue', 'withdrawal_issue', 'returns_refunds', 'technical', 'other'];

const SellerTicketSchema = new mongoose.Schema({
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  ticketNumber: { type: String, required: true, unique: true },
  category: { type: String, enum: TICKET_CATEGORIES, required: true },
  subject: { type: String, required: true, trim: true, maxlength: 160 },
  status: { type: String, enum: ['open', 'awaiting_seller', 'awaiting_admin', 'resolved', 'closed'], default: 'awaiting_admin', index: true },
  messages: [{
    authorType: { type: String, enum: ['seller', 'admin'], required: true },
    authorName: { type: String, default: '' },
    body: { type: String, required: true, maxlength: 5000 },
    attachments: [{ _id: false, documentKey: { type: String, select: false }, name: String, mimeType: String, size: Number, sha256: String }],
    at: { type: Date, default: Date.now },
  }],
  lastMessageAt: { type: Date, default: Date.now },
}, { timestamps: true });

const SellerNotificationSchema = new mongoose.Schema({
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  type: { type: String, required: true, maxlength: 60 },
  title: { type: String, required: true, maxlength: 160 },
  body: { type: String, maxlength: 1000, default: '' },
  link: { type: String, maxlength: 300, default: '' },
  dedupeKey: { type: String, maxlength: 200 },
  readAt: { type: Date, default: null },
}, { timestamps: { createdAt: true, updatedAt: false } });

SellerNotificationSchema.index({ dedupeKey: 1 }, { unique: true, partialFilterExpression: { dedupeKey: { $type: 'string' } } });
SellerNotificationSchema.index({ userId: 1, createdAt: -1 });

const ProductApprovalEventSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true, index: true },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', required: true, index: true },
  action: { type: String, required: true, maxlength: 40 },
  fromStatus: { type: String, default: '' },
  toStatus: { type: String, default: '' },
  actorType: { type: String, enum: ['seller', 'admin', 'system'], required: true },
  actorEmail: { type: String, default: '' },
  note: { type: String, maxlength: 1000, default: '' },
  changedFields: { type: [String], default: [] },
}, { timestamps: { createdAt: true, updatedAt: false } });

module.exports = {
  SellerTicket: mongoose.model('SellerTicket', SellerTicketSchema),
  SellerNotification: mongoose.model('SellerNotification', SellerNotificationSchema),
  ProductApprovalEvent: mongoose.model('ProductApprovalEvent', ProductApprovalEventSchema),
  TICKET_CATEGORIES,
};
