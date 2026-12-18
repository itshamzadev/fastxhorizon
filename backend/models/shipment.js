const mongoose = require('mongoose');
const { STATUS_CODES } = require('../services/courier/statuses');

/**
 * One courier consignment for one order. A new collection: existing orders
 * are never rewritten (the order keeps its own status, payment status and
 * the courier/tracking fields staff already used).
 *
 * Duplicate protection: `activeOrderKey` is the order id while the shipment
 * is active (booking in progress, booked, or outcome unknown) and is removed
 * when a booking definitively failed or was voided. A unique sparse index
 * on it means one order can never have two active shipments, even when two
 * admins click "Book" at the same moment.
 */

const TrackingEventSchema = new mongoose.Schema({
  key: { type: String, required: true },
  at: { type: Date, default: null },
  rawTime: { type: String, default: '' },
  courierStatus: { type: String, default: '' },
  status: { type: String, enum: [...STATUS_CODES, null], default: null },
  location: { type: String, default: '' },
  narration: { type: String, default: '' },
  source: { type: String, enum: ['bulk', 'single'], default: 'bulk' },
  recordedAt: { type: Date, default: Date.now },
}, { _id: false });

const ActivitySchema = new mongoose.Schema({
  at: { type: Date, default: Date.now },
  by: { type: String, default: 'system' },
  action: { type: String, required: true },
  note: { type: String, default: '' },
}, { _id: false });

const ShipmentSchema = new mongoose.Schema({
  orderId: { type: mongoose.Schema.Types.ObjectId, ref: 'Order', required: true, index: true },
  orderNumber: { type: String, required: true, index: true },
  provider: { type: String, enum: ['mnp'], default: 'mnp' },
  activeOrderKey: { type: String, default: undefined },
  consignmentNumber: { type: String, default: undefined, trim: true },
  // booking: request in flight · booked · failed (M&P said no) ·
  // unknown (timeout/network: M&P may or may not have it — reconcile) · voided
  bookingState: { type: String, enum: ['booking', 'booked', 'failed', 'unknown', 'voided'], required: true, index: true },
  bookingError: { type: String, default: '' },
  bookingMessage: { type: String, default: '' },
  // manual: an existing CN booked in the M&P portal and attached here by an admin (no booking request was sent).
  bookingMode: { type: String, enum: ['single', 'bulk', 'reconciled', 'manual'], default: 'single' },
  // A manually attached CN that an admin removed again (kept for the record; the unique CN index stays free).
  detachedConsignmentNumber: { type: String, default: '' },
  status: { type: String, enum: STATUS_CODES, default: 'pending_booking', index: true },
  courierStatus: { type: String, default: '' },
  courierStatusAt: { type: Date, default: null },
  paymentType: { type: String, enum: ['cod', 'prepaid'], required: true },
  booking: {
    consigneeName: String,
    consigneePhone: String,
    consigneeEmail: String,
    consigneeAddress: String,
    destinationCity: String,
    pieces: Number,
    weight: Number,
    codAmount: Number,
    productDetails: String,
    service: String,
    fragile: Boolean,
    insuranceValue: Number,
    remarks: String,
    custRefNo: String,
  },
  originCity: { type: String, default: '' },
  destinationCity: { type: String, default: '' },
  bookedAt: { type: Date, default: null },
  bookedBy: { type: String, default: '' },
  deliveredAt: { type: Date, default: null },
  returnedAt: { type: Date, default: null },
  events: { type: [TrackingEventSchema], default: [] },
  lastSyncAt: { type: Date, default: null, index: true },
  lastSyncError: { type: String, default: '' },
  lastLiveRefreshAt: { type: Date, default: null },
  // COD settlement is confirmed ONLY from M&P payment data (PaymentID /
  // AmountPaid in tracking, matched to the Payment Report). Delivery alone
  // never marks a parcel as settled.
  settlement: {
    state: { type: String, enum: ['not_applicable', 'pending', 'settled'], default: 'pending' },
    paymentId: { type: String, default: '' },
    instrumentNumber: { type: String, default: '' },
    paymentDate: { type: Date, default: null },
    amountPaid: { type: Number, default: null },
    confirmedAt: { type: Date, default: null },
    source: { type: String, default: '' },
    // true once the PaymentID was also found in the M&P Payment Report.
    reportMatched: { type: Boolean, default: false },
  },
  lastReconcile: {
    at: { type: Date, default: null },
    found: { type: Number, default: null },
    candidates: { type: [String], default: [] },
  },
  cancellation: {
    at: { type: Date, default: null },
    by: { type: String, default: '' },
    reason: { type: String, default: '' },
    courierMessage: { type: String, default: '' },
  },
  exception: {
    reason: { type: String, default: '' },
    ticketNo: { type: String, default: '' },
    callStatus: { type: String, default: '' },
    updatedAt: { type: Date, default: null },
  },
  advices: {
    type: [new mongoose.Schema({
      at: { type: Date, default: Date.now },
      by: { type: String, default: '' },
      advice: { type: String, enum: ['hold', 'return', 'reattempt'] },
      reattempt: { type: String, default: '' },
      remarks: { type: String, default: '' },
      courierMessage: { type: String, default: '' },
    }, { _id: false })],
    default: [],
  },
  proofOfDelivery: { type: mongoose.Schema.Types.Mixed, default: null },
  // Customer notifications already queued for this shipment (dedupe).
  notified: { type: [String], default: [] },
  activity: { type: [ActivitySchema], default: [] },
}, { timestamps: true });

ShipmentSchema.index({ activeOrderKey: 1 }, { unique: true, sparse: true });
ShipmentSchema.index({ consignmentNumber: 1 }, { unique: true, sparse: true });
ShipmentSchema.index({ status: 1, lastSyncAt: 1 });
ShipmentSchema.index({ createdAt: -1 });
ShipmentSchema.index({ 'settlement.state': 1 });

module.exports = mongoose.model('Shipment', ShipmentSchema);
