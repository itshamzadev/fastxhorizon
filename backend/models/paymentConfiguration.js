const mongoose = require('mongoose');
const { ACCOUNT_TYPES, PROVIDERS, CHANNELS } = require('../services/manualPayments');

const FieldSchema = new mongoose.Schema({
  id: { type: String, required: true, match: /^[a-zA-Z][a-zA-Z0-9_-]{0,39}$/ },
  label: { type: String, required: true, maxlength: 120 },
  type: { type: String, enum: ['text', 'textarea', 'number', 'select', 'radio', 'checkbox', 'file'], required: true },
  required: { type: Boolean, default: false },
  placeholder: { type: String, maxlength: 240, default: '' },
  helpText: { type: String, maxlength: 500, default: '' },
  order: { type: Number, min: 0, max: 100, default: 0 },
  enabled: { type: Boolean, default: true },
  options: { type: [String], default: [] },
  acceptedMimeTypes: { type: [String], default: [] },
  maxFileSizeBytes: { type: Number, min: 1, max: 5242880, default: 2097152 },
}, { _id: false });

const MethodSchema = new mongoose.Schema({
  key: { type: String, required: true, match: /^[a-z0-9][a-z0-9_-]{1,39}$/ },
  name: { type: String, required: true, maxlength: 80 },
  enabled: { type: Boolean, default: false },
  // Structured receiving-account details (shown to customers, never hardcoded in the storefront).
  provider: { type: String, enum: ['', ...PROVIDERS], default: '' },
  channel: { type: String, enum: CHANNELS, default: 'MANUAL_TRANSFER' },
  accountType: { type: String, enum: ['', ...ACCOUNT_TYPES], default: '' },
  bankName: { type: String, trim: true, maxlength: 120, default: '' },
  accountTitle: { type: String, trim: true, maxlength: 120, default: '' },
  accountNumber: { type: String, trim: true, maxlength: 40, default: '' },
  mobileNumber: { type: String, trim: true, maxlength: 20, default: '' },
  iban: { type: String, trim: true, uppercase: true, maxlength: 40, default: '' },
  logoUrl: { type: String, trim: true, maxlength: 300, default: '' },
  // Wallet "receive money" QR shown at checkout. It identifies the receiving
  // account, so replacing it requires the details to be verified again.
  qrImageUrl: { type: String, trim: true, maxlength: 300, default: '' },
  referenceFieldId: { type: String, maxlength: 40, default: 'transactionId' },
  // A method stays disabled until an admin confirms the account details and
  // that the account may be used to receive business payments.
  detailsVerified: { type: Boolean, default: false },
  detailsVerifiedAt: { type: Date, default: null },
  detailsVerifiedBy: { type: String, default: '' },
  verificationNote: { type: String, trim: true, maxlength: 500, default: '' },
  instructions: { type: String, maxlength: 2000, default: '' },
  recipientDetails: { type: String, maxlength: 1000, default: '' },
  order: { type: Number, min: 0, max: 100, default: 0 },
  version: { type: Number, min: 1, default: 1 },
  fields: { type: [FieldSchema], default: [] },
  requiredAnyOf: { type: [[String]], default: [] },
}, { _id: true });

const schema = new mongoose.Schema({
  key: { type: String, unique: true, default: 'v1' },
  automaticEnabled: { type: Boolean, default: false },
  manualEnabled: { type: Boolean, default: true },
  codEnabled: { type: Boolean, default: false },
  ordersEnabled: { type: Boolean, default: false },
  orderingDisabledMessage: { type: String, default: 'Online ordering is temporarily unavailable.', maxlength: 240 },
  ordersUpdatedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  ordersUpdatedAt: { type: Date, default: null },
  ordersUpdateReason: { type: String, trim: true, maxlength: 500, default: '' },
  manualMethods: { type: [MethodSchema], default: [] },
}, { timestamps: true });

module.exports = mongoose.model('PaymentConfiguration', schema);
