const mongoose = require('mongoose');

/**
 * Rows of the M&P Payment Report (Reports/Payment_Report) exactly as M&P
 * returned them. One row per (PaymentID, serial, instrument). These are the
 * only source used to show settled amounts, deductions and net payable.
 */
const CourierPaymentSchema = new mongoose.Schema({
  provider: { type: String, enum: ['mnp'], default: 'mnp' },
  rowKey: { type: String, required: true },
  paymentId: { type: String, required: true, index: true },
  serialNo: { type: Number, default: 0 },
  paidOn: { type: Date, default: null, index: true },
  rrAmount: { type: Number, default: 0 },
  invoiceAmount: { type: Number, default: 0 },
  netPayable: { type: Number, default: 0 },
  instrumentMode: { type: String, default: '' },
  instrumentNumber: { type: String, default: '' },
  fetchedAt: { type: Date, default: Date.now },
}, { timestamps: true });

CourierPaymentSchema.index({ provider: 1, rowKey: 1 }, { unique: true });

module.exports = mongoose.model('CourierPayment', CourierPaymentSchema);
