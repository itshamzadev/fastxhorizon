const mongoose = require('mongoose');

/**
 * Seller sub-order. A customer order (models/order.js) that contains products
 * from more than one store, or any third-party product, is split into one
 * SellerOrder per merchant. The customer keeps the single parent order number;
 * each seller sees only its own sub-order and only the delivery details it
 * needs (no customer email, no other sellers' lines).
 *
 * Money is integer paisa. Commission is snapshotted per line at checkout and
 * never recalculated from current settings.
 */
const SUB_ORDER_STATUSES = ['pending_payment', 'confirmed', 'processing', 'ready_to_dispatch', 'shipped', 'in_transit', 'delivered', 'failed_delivery', 'cancelled', 'return_requested', 'returned', 'refunded'];

const LineSchema = new mongoose.Schema({
  productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
  variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
  variantOptions: { type: mongoose.Schema.Types.Mixed, default: null },
  name: { type: String, required: true },
  sku: { type: String, default: '' },
  image: { type: String, default: '' },
  quantity: { type: Number, required: true, min: 1 },
  unitPriceMinor: { type: Number, required: true, min: 0 },
  // Seller-funded discount on this line (reduces the commission base).
  sellerDiscountMinor: { type: Number, min: 0, default: 0 },
  grossMinor: { type: Number, required: true, min: 0 },
  commissionBps: { type: Number, required: true, min: 0, max: 10000 },
  commissionMinor: { type: Number, required: true, min: 0 },
  sellerNetMinor: { type: Number, required: true },
  // Whether the stock of this line was reserved at checkout (numeric stock).
  stockReserved: { type: Boolean, default: false },
  // Whether the chosen option's own stock was reduced too (returned with it).
  variantStockReserved: { type: Boolean, default: false },
  refundedQuantity: { type: Number, min: 0, default: 0 },
  refundedMinor: { type: Number, min: 0, default: 0 },
  commissionReversedMinor: { type: Number, min: 0, default: 0 },
  restockedQuantity: { type: Number, min: 0, default: 0 },
  // Refund references already applied to this line (idempotency).
  refundKeys: { type: [String], default: [] },
  refundLog: [{ _id: false, key: String, amountMinor: Number, quantity: Number, commissionMinor: Number, at: { type: Date, default: Date.now } }],
}, { _id: true });

const ShipmentSchema = new mongoose.Schema({
  mode: { type: String, enum: ['seller_managed', 'platform_managed'], default: 'seller_managed' },
  courierName: { type: String, trim: true, maxlength: 60, default: '' },
  trackingNumber: { type: String, trim: true, maxlength: 60, default: '' },
  trackingUrl: { type: String, trim: true, maxlength: 500, default: '' },
  lines: [{ _id: false, lineId: mongoose.Schema.Types.ObjectId, quantity: Number }],
  status: { type: String, enum: ['ready_to_dispatch', 'shipped', 'in_transit', 'delivered', 'failed_delivery', 'returned'], default: 'ready_to_dispatch' },
  shippedAt: { type: Date, default: null },
  deliveredAt: { type: Date, default: null },
  createdBy: { type: String, default: '' },
}, { _id: true, timestamps: true });

const SellerOrderSchema = new mongoose.Schema({
  parentOrderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  parentOrderNumber: { type: String, required: true, index: true },
  subOrderNumber: { type: String, required: true, unique: true },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', required: true, index: true },
  merchantKind: { type: String, enum: ['official', 'third_party'], required: true },
  status: { type: String, enum: SUB_ORDER_STATUSES, default: 'pending_payment', index: true },
  paymentMethod: { type: String, default: '' },
  // Mirrors the parent order's verified payment (or COD cash received).
  paymentVerified: { type: Boolean, default: false },
  codCollectedAt: { type: Date, default: null },
  shipTo: {
    name: { type: String, default: '' },
    phone: { type: String, default: '' },
    address: { type: String, default: '' },
  },
  lines: { type: [LineSchema], default: [] },
  itemsGrossMinor: { type: Number, required: true, min: 0 },
  commissionMinor: { type: Number, required: true, min: 0 },
  sellerNetMinor: { type: Number, required: true },
  shippingChargeMinor: { type: Number, min: 0, default: 0 },
  shipments: { type: [ShipmentSchema], default: [] },
  // The parcel must be with the courier by then (3 days after confirmation).
  dispatchBy: { type: Date, default: null },
  lateNoticeAt: { type: Date, default: null },
  deliveredAt: { type: Date, default: null },
  cancelledAt: { type: Date, default: null },
  cancelReason: { type: String, maxlength: 500, default: '' },
  // Finance milestones (each written once, guarded by ledger idempotency keys).
  earningsRecordedAt: { type: Date, default: null },
  holdUntil: { type: Date, default: null },
  releasedAt: { type: Date, default: null },
  openReturn: { type: Boolean, default: false },
  // Customer return requests. Admin has final authority on every dispute.
  returnRequests: [{
    lineId: { type: mongoose.Schema.Types.ObjectId, required: true },
    quantity: { type: Number, min: 1, required: true },
    reason: { type: String, enum: ['damaged', 'wrong_item', 'not_as_described', 'missing_parts', 'size_issue', 'changed_mind', 'other'], required: true },
    details: { type: String, maxlength: 1000, default: '' },
    photos: [{ _id: false, documentKey: { type: String, select: false }, name: String, mimeType: String, size: Number }],
    status: { type: String, enum: ['requested', 'seller_accepted', 'seller_disputed', 'approved', 'rejected', 'received', 'refunded'], default: 'requested' },
    sellerResponse: { type: String, maxlength: 1000, default: '' },
    adminDecision: { type: String, maxlength: 1000, default: '' },
    customerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    createdAt: { type: Date, default: Date.now },
  }],
  history: [{
    _id: false,
    status: String,
    note: { type: String, maxlength: 500, default: '' },
    actor: { type: String, enum: ['seller', 'admin', 'system', 'customer'], default: 'system' },
    actorEmail: { type: String, default: '' },
    at: { type: Date, default: Date.now },
  }],
}, { timestamps: true });

SellerOrderSchema.index({ parentOrderId: 1, merchantId: 1 }, { unique: true });
SellerOrderSchema.index({ merchantId: 1, status: 1, createdAt: -1 });
SellerOrderSchema.index({ releasedAt: 1, holdUntil: 1 });

module.exports = mongoose.model('SellerOrder', SellerOrderSchema);
module.exports.SUB_ORDER_STATUSES = SUB_ORDER_STATUSES;
