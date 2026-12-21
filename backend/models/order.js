const mongoose = require('mongoose');

const ORDER_STATUSES = [
  {
    code: 'ORDER_PLACED',
    label: 'Order placed',
    description: 'We received your order and secured the inventory in our warehouse.',
  },
  {
    code: 'PAYMENT_VERIFIED',
    label: 'Payment verified',
    description: 'Your payment cleared successfully and funds have been captured securely.',
  },
  {
    code: 'PICKING_ITEMS',
    label: 'Picking items',
    description: 'Our fulfillment team is picking each item and preparing the packaging.',
  },
  {
    code: 'QUALITY_CHECK',
    label: 'Quality assurance',
    description: 'Every component passes a quick diagnostics check before sealing the box.',
  },
  {
    code: 'PACKED_FOR_SHIPMENT',
    label: 'Packed for shipment',
    description: 'Packaging is sealed with tamper protection and awaiting carrier handoff.',
  },
  {
    code: 'HANDOFF_TO_CARRIER',
    label: 'Handed to carrier',
    description: 'Your parcel has been scanned by the carrier and is leaving our facility.',
  },
  {
    code: 'IN_TRANSIT',
    label: 'In transit',
    description: 'The shipment is moving through carrier hubs on the way to your region.',
  },
  {
    code: 'AT_LOCAL_DEPOT',
    label: 'Arrived locally',
    description: 'Your order reached the local distribution center and is being sorted.',
  },
  {
    code: 'OUT_FOR_DELIVERY',
    label: 'Out for delivery',
    description: 'A courier has your parcel on the truck and will attempt delivery today.',
  },
  {
    code: 'DELIVERED',
    label: 'Delivered',
    description: 'Delivery confirmed. Check your doorstep or reception area for the package.',
  },
  {
    code: 'DELIVERY_CONFIRMED',
    label: 'Delivery verified',
    description: 'Proof of delivery captured and your order is now closed. Enjoy your gear!',
  },
];

const OrderItemSchema = new mongoose.Schema(
  {
    productId: { type: mongoose.Schema.Types.ObjectId, ref: 'Product', required: true },
    variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
    variantOptions: { type: mongoose.Schema.Types.Mixed, default: null },
    variantId: { type: mongoose.Schema.Types.ObjectId, default: null },
    variantOptions: { type: mongoose.Schema.Types.Mixed, default: null },
    name: { type: String, required: true },
    // SKU of the exact product/variant ordered, frozen at checkout.
    sku: { type: String, default: '' },
    price: { type: Number, required: true },
    quantity: { type: Number, required: true, min: 1 },
    image: { type: String },
    // Customer artwork for a customizable product, frozen at checkout:
    // an uploaded original (CustomDesign) or "will send on WhatsApp".
    customDesign: {
      type: new mongoose.Schema({
        method: { type: String, enum: ['upload', 'whatsapp'], required: true },
        uploadId: { type: mongoose.Schema.Types.ObjectId, ref: 'CustomDesign', default: undefined },
        token: { type: String, default: undefined },
        originalName: { type: String, default: undefined },
        mimeType: { type: String, default: undefined },
        bytes: { type: Number, default: undefined },
        width: { type: Number, default: undefined },
        height: { type: Number, default: undefined },
        lowResolution: { type: Boolean, default: undefined },
      }, { _id: false }),
      default: undefined,
    },
    // Marketplace snapshot, frozen at checkout (absent on historical orders,
    // which all belong to the Official Store at 0 % commission).
    merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: undefined },
    merchantKind: { type: String, enum: ['official', 'third_party'], default: undefined },
    grossMinor: { type: Number, default: undefined },
    commissionBps: { type: Number, default: undefined },
    commissionMinor: { type: Number, default: undefined },
  },
  { _id: false }
);

const StatusEntrySchema = new mongoose.Schema(
  {
    code: { type: String, required: true },
    label: { type: String, required: true },
    description: { type: String, required: true },
    enteredAt: { type: Date, default: Date.now },
  },
  { _id: false }
);

const OrderSchema = new mongoose.Schema(
  {
    orderNumber: { type: String, required: true, unique: true, index: true },
    idempotencyKey: { type: String, trim: true, unique: true, sparse: true, index: true },
    email: { type: String, required: true, index: true },
    userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null, index: true },
    name: { type: String, required: true },
    phone: { type: String, required: true },
    shippingAddress: { type: String, required: true },
    // Optional delivery city chosen at checkout (M&P city list when synced).
    // Absent on historical orders; the address text stays the source of truth.
    shippingCity: { type: String, trim: true, maxlength: 60, default: undefined },
    items: { type: [OrderItemSchema], default: [] },
    // Products, delivery and tax that make up the total (utils/orderCharges).
    // Absent on orders placed before delivery and tax were charged.
    subtotal: { type: Number, min: 0, default: undefined },
    shippingFee: { type: Number, min: 0, default: undefined },
    taxAmount: { type: Number, min: 0, default: undefined },
    // Paid from the customer's wallet. `total` is what is still to be paid.
    walletAmount: { type: Number, min: 0, default: undefined },
    total: { type: Number, required: true, min: 0 },
    currency: { type: String, enum: ['PKR'], default: 'PKR' },
    paymentMethod: { type: String, enum: ['automatic', 'manual', 'cod', 'wallet'], default: 'manual' },
    paymentStatus: { type: String, enum: ['pending', 'verified', 'failed', 'refunded'], default: 'pending' },
    paymentLifecycle: { type: String, enum: ['PENDING_PAYMENT_VERIFICATION', 'VERIFIED', 'REJECTED', 'REFUNDED'], default: 'PENDING_PAYMENT_VERIFICATION' },
    availabilityStatus: { type: String, enum: ['PENDING_CONFIRMATION', 'CONFIRMED', 'UNAVAILABLE'], default: 'CONFIRMED' },
    statusIndex: { type: Number, default: 0 },
    statusHistory: { type: [StatusEntrySchema], default: [] },
    estimatedDelivery: { type: Date },
    paymentSubmissionId: { type: mongoose.Schema.Types.ObjectId, ref: 'PaymentSubmission', default: null },
    stockSyncState: { type: String, enum: ['PENDING', 'APPLIED', 'ERROR'], default: 'PENDING', index: true },
    stockSyncLastError: { type: String, default: '' },
    marketingConsent: { type: Boolean, default: false },
    // Placed without signing in (no userId). Absent on older orders.
    guestCheckout: { type: Boolean, default: undefined },
    // true when the order contains third-party products and was split into
    // SellerOrder sub-orders. Absent on every historical order.
    marketplace: { type: Boolean, default: undefined },
    // Shipment details entered by staff. Never invented: emails only mention
    // a courier or tracking number after an admin recorded it here.
    courierName: { type: String, trim: true, maxlength: 60, default: '' },
    trackingNumber: { type: String, trim: true, maxlength: 60, default: '' },
    trackingUrl: { type: String, trim: true, maxlength: 500, default: '' },
    // Fulfilment milestones confirmed by staff (packed, out for delivery,
    // failed delivery attempt, returned ...), newest last.
    fulfillmentEvents: {
      type: [new mongoose.Schema({
        code: { type: String, required: true },
        note: { type: String, maxlength: 500, default: '' },
        by: { type: String, default: '' },
        at: { type: Date, default: Date.now },
      }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true }
);

OrderSchema.methods.advanceStatus = function advanceStatus() {
  if (this.statusIndex >= ORDER_STATUSES.length - 1) {
    return false;
  }

  const remaining = ORDER_STATUSES.length - 1 - this.statusIndex;
  const maxJump = Math.min(2, remaining);
  const jump = Math.max(1, Math.floor(Math.random() * (maxJump + 1)));
  const targetIndex = Math.min(this.statusIndex + jump, ORDER_STATUSES.length - 1);

  const updates = [];
  for (let i = this.statusIndex + 1; i <= targetIndex; i += 1) {
    const meta = ORDER_STATUSES[i];
    updates.push({
      code: meta.code,
      label: meta.label,
      description: meta.description,
      enteredAt: new Date(),
    });
  }

  if (updates.length) {
    this.statusHistory.push(...updates);
    this.statusIndex = targetIndex;
    return true;
  }

  return false;
};

OrderSchema.methods.ensureInitialStatus = function ensureInitialStatus() {
  if (!this.statusHistory.length) {
    const initial = ORDER_STATUSES[0];
    this.statusHistory.push({
      code: initial.code,
      label: initial.label,
      description: initial.description,
      enteredAt: new Date(),
    });
    this.statusIndex = 0;
  }
};

OrderSchema.statics.STATUS_FLOW = ORDER_STATUSES;

module.exports = mongoose.model('Order', OrderSchema);
module.exports.STATUS_FLOW = ORDER_STATUSES;
