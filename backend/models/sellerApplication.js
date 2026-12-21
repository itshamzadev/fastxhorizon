const mongoose = require('mongoose');
const { AddressSchema } = require('./merchant');

const APPLICATION_STATUSES = ['draft', 'submitted', 'under_review', 'documents_required', 'resubmitted', 'approved', 'rejected', 'suspended', 'restricted', 'terminated'];
const SELLER_TYPES = ['individual', 'local_shopkeeper', 'home_business', 'sole_proprietorship', 'partnership', 'private_limited', 'single_member_company', 'other_registered'];

const HistorySchema = new mongoose.Schema({
  action: { type: String, required: true, maxlength: 60 },
  fromStatus: { type: String, default: '' },
  toStatus: { type: String, default: '' },
  actor: { type: String, enum: ['seller', 'admin', 'system'], required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
  actorEmail: { type: String, default: '' },
  // Message visible to the applicant (rejection reason, info request).
  publicNote: { type: String, maxlength: 1000, default: '' },
  // Internal verification note, never returned to the seller.
  internalNote: { type: String, maxlength: 2000, default: '' },
  at: { type: Date, default: Date.now },
}, { _id: false });

const AgreementSchema = new mongoose.Schema({
  key: { type: String, required: true },
  version: { type: String, required: true },
  acceptedAt: { type: Date, required: true },
  ip: { type: String, default: '' },
  userAgent: { type: String, maxlength: 300, default: '' },
}, { _id: false });

const SellerApplicationSchema = new mongoose.Schema({
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null },
  status: { type: String, enum: APPLICATION_STATUSES, default: 'draft', index: true },
  sellerType: { type: String, enum: [...SELLER_TYPES, ''], default: '' },
  currentStep: { type: Number, min: 1, max: 9, default: 2 },
  personal: {
    legalName: { type: String, trim: true, maxlength: 120, default: '' },
    // CNIC is encrypted at rest; only the last four digits are kept in clear
    // for display and search by administrators.
    cnicEncrypted: { type: String, default: '', select: false },
    cnicLast4: { type: String, default: '' },
    cnicHash: { type: String, default: '', select: false },
    dateOfBirth: { type: Date, default: null },
    mobile: { type: String, trim: true, maxlength: 20, default: '' },
    address: { type: AddressSchema, default: () => ({}) },
    eligibilityConfirmed: { type: Boolean, default: false },
  },
  business: {
    legalBusinessName: { type: String, trim: true, maxlength: 160, default: '' },
    category: { type: String, trim: true, maxlength: 80, default: '' },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    address: { type: AddressSchema, default: () => ({}) },
    phone: { type: String, trim: true, maxlength: 20, default: '' },
    email: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
    website: { type: String, trim: true, maxlength: 300, default: '' },
    socialLinks: { type: [String], default: [] },
    // Unregistered sellers have no NTN; they declare that instead.
    unregisteredDeclared: { type: Boolean, default: false },
    ntn: { type: String, trim: true, maxlength: 30, default: '' },
    salesTaxNumber: { type: String, trim: true, maxlength: 30, default: '' },
    registrationNumber: { type: String, trim: true, maxlength: 40, default: '' },
    incorporationDate: { type: Date, default: null },
  },
  store: {
    name: { type: String, trim: true, maxlength: 80, default: '' },
    slug: { type: String, trim: true, lowercase: true, maxlength: 60, default: '' },
    description: { type: String, trim: true, maxlength: 2000, default: '' },
    logo: { type: String, trim: true, maxlength: 500, default: '' },
    banner: { type: String, trim: true, maxlength: 500, default: '' },
    contactEmail: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
    contactPhone: { type: String, trim: true, maxlength: 20, default: '' },
    operatingAddress: { type: AddressSchema, default: () => ({}) },
    returnAddress: { type: AddressSchema, default: () => ({}) },
    pickupAddress: { type: AddressSchema, default: () => ({}) },
  },
  bankAccountId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerBankAccount', default: null },
  agreements: { type: [AgreementSchema], default: [] },
  publicMessage: { type: String, maxlength: 1000, default: '' },
  submittedAt: { type: Date, default: null },
  decidedAt: { type: Date, default: null },
  decidedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  history: { type: [HistorySchema], default: [] },
}, { timestamps: true });

SellerApplicationSchema.index({ status: 1, submittedAt: -1 });
SellerApplicationSchema.index({ 'store.slug': 1 }, { unique: true, partialFilterExpression: { 'store.slug': { $type: 'string', $gt: '' } } });

module.exports = mongoose.model('SellerApplication', SellerApplicationSchema);
module.exports.APPLICATION_STATUSES = APPLICATION_STATUSES;
module.exports.SELLER_TYPES = SELLER_TYPES;
