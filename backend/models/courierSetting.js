const mongoose = require('mongoose');

/**
 * Admin-editable M&P settings. Credentials are NOT here (environment only).
 * Production booking needs BOTH MNP_ENABLED=true on the server AND
 * `enabled` here, and `enabled` can only be switched on after a successful
 * connection test.
 */
const CourierSettingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'mnp' },
  enabled: { type: Boolean, default: false },
  defaultService: { type: String, default: '', maxlength: 50 },
  autoSync: { type: Boolean, default: true },
  syncIntervalMinutes: { type: Number, default: null, min: 5, max: 1440 },
  // Non-COD (prepaid) bookings stay off until M&P confirms how a zero COD
  // amount is handled on this account.
  allowPrepaidBooking: { type: Boolean, default: false },
  // Courier-confirmed milestones (dispatched, out for delivery, delivered,
  // failed, returned) are copied onto the order timeline and emailed.
  applyMilestonesToOrders: { type: Boolean, default: true },
  defaultWeightKg: { type: Number, default: 0.5, min: 0.01, max: 99 },
  connection: {
    ok: { type: Boolean, default: false },
    testedAt: { type: Date, default: null },
    message: { type: String, default: '' },
    accounts: { type: [{ accountNo: String, isCod: Boolean }], default: [] },
    accountFound: { type: Boolean, default: false },
  },
  citiesSyncedAt: { type: Date, default: null },
  cityCount: { type: Number, default: 0 },
  sync: {
    lockedUntil: { type: Date, default: null },
    lockOwner: { type: String, default: '' },
    lastRunAt: { type: Date, default: null },
    lastFinishedAt: { type: Date, default: null },
    lastResult: { type: mongoose.Schema.Types.Mixed, default: null },
    lastError: { type: String, default: '' },
  },
  updatedBy: { type: String, default: '' },
}, { timestamps: true });

module.exports = mongoose.model('CourierSetting', CourierSettingSchema);
