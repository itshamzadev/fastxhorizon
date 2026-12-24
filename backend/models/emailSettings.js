const mongoose = require('mongoose');

/**
 * Single settings document (key 'v1') for the email system. No secrets live
 * here: SMTP credentials stay in environment variables (Coolify secrets).
 */
const verificationSchema = new mongoose.Schema({
  testedAt: { type: Date, default: null },
  testJobId: { type: mongoose.Schema.Types.ObjectId, default: null },
  testRecipient: { type: String, default: '' },
  acceptedAt: { type: Date, default: null },
  confirmedAt: { type: Date, default: null },
  confirmedBy: { type: String, default: '' },
  // The address that was tested. Seller email is only "verified" while the
  // effective seller address still equals the tested one.
  address: { type: String, default: '' },
  note: { type: String, default: '', maxlength: 300 },
}, { _id: false });

const scheduleSchema = new mongoose.Schema({
  enabled: { type: Boolean, default: false },
  hour: { type: Number, min: 0, max: 23, default: 21 },
  minute: { type: Number, min: 0, max: 59, default: 0 },
  weekday: { type: Number, min: 0, max: 6, default: 0 },
  dayOfMonth: { type: Number, min: 1, max: 28, default: 1 },
  attachCsv: { type: Boolean, default: true },
}, { _id: false });

const schema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'v1' },

  // Production activation. Customer and internal automation only runs when
  // active; emails for events before activationCutoffAt are never sent.
  active: { type: Boolean, default: false },
  activatedAt: { type: Date, default: null },
  activatedBy: { type: String, default: '' },
  activationCutoffAt: { type: Date, default: null },
  deactivatedAt: { type: Date, default: null },
  deactivatedBy: { type: String, default: '' },
  deactivationReason: { type: String, default: '', maxlength: 300 },

  // Seller email automation: a separate switch and cutoff. Default OFF.
  // Seller emails need BOTH the global switch above and this one; turning
  // this off never affects customer, internal or report email.
  sellerActive: { type: Boolean, default: false },
  sellerActivatedAt: { type: Date, default: null },
  sellerActivatedBy: { type: String, default: '' },
  sellerActivationCutoffAt: { type: Date, default: null },
  sellerDeactivatedAt: { type: Date, default: null },
  sellerDeactivatedBy: { type: String, default: '' },
  sellerDeactivationReason: { type: String, default: '', maxlength: 300 },

  automations: { type: Map, of: Boolean, default: {} },
  marketingPaused: { type: Boolean, default: false },

  recipients: {
    management: { type: [String], default: [] },
    orders: { type: [String], default: [] },
    payments: { type: [String], default: [] },
    inventory: { type: [String], default: [] },
    support: { type: [String], default: [] },
    system: { type: [String], default: [] },
  },
  alertCooldownMinutes: { type: Number, min: 5, max: 1440, default: 60 },
  highValueOrderThreshold: { type: Number, min: 0, default: 50000 },
  lowStockThreshold: { type: Number, min: 0, max: 1000, default: 2 },

  reports: {
    daily: { type: scheduleSchema, default: () => ({ enabled: false, hour: 21, minute: 0 }) },
    weekly: { type: scheduleSchema, default: () => ({ enabled: false, hour: 21, minute: 0, weekday: 0 }) },
    monthly: { type: scheduleSchema, default: () => ({ enabled: false, hour: 9, minute: 0, dayOfMonth: 1 }) },
  },

  rateLimits: {
    perMinute: { type: Number, min: 1, max: 300, default: 30 },
    perDay: { type: Number, min: 10, max: 10000, default: 1500 },
    marketingPerHour: { type: Number, min: 1, max: 2000, default: 200 },
  },
  retentionDays: { type: Number, min: 7, max: 730, default: 180 },

  senderVerification: { type: Map, of: verificationSchema, default: {} },
  lastVerification: {
    at: { type: Date, default: null },
    ok: { type: Boolean, default: null },
    mode: { type: String, default: '' },
    message: { type: String, default: '', maxlength: 500 },
    by: { type: String, default: '' },
  },
}, { timestamps: true });

module.exports = mongoose.model('EmailSettings', schema);
