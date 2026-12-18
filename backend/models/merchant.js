const mongoose = require('mongoose');

/**
 * A merchant is one store on the marketplace. Exactly one merchant is the
 * protected first-party FASTXHORIZON Official Store (kind 'official'); all
 * others are third-party sellers owned by a customer account (User).
 *
 * Private data (CNIC, bank details, documents) never lives here: it is kept
 * in SellerApplication / SellerBankAccount / SellerDocument, which are never
 * returned by public endpoints.
 */
const AddressSchema = new mongoose.Schema({
  line1: { type: String, trim: true, maxlength: 200, default: '' },
  line2: { type: String, trim: true, maxlength: 200, default: '' },
  city: { type: String, trim: true, maxlength: 80, default: '' },
  district: { type: String, trim: true, maxlength: 80, default: '' },
  province: { type: String, trim: true, maxlength: 80, default: '' },
  postalCode: { type: String, trim: true, maxlength: 12, default: '' },
  country: { type: String, trim: true, maxlength: 60, default: 'Pakistan' },
}, { _id: false });

const MerchantSchema = new mongoose.Schema({
  kind: { type: String, enum: ['official', 'third_party'], required: true, index: true },
  // The official store cannot be deleted, suspended or converted.
  protected: { type: Boolean, default: false },
  slug: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 60 },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  displayName: { type: String, required: true, trim: true, maxlength: 100 },
  legalName: { type: String, trim: true, maxlength: 160, default: '' },
  ownerUserId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
  applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerApplication', default: null },
  sellerType: { type: String, trim: true, default: '' },
  status: { type: String, enum: ['pending', 'active', 'restricted', 'suspended', 'terminated'], default: 'pending', index: true },
  statusReason: { type: String, trim: true, maxlength: 500, default: '' },
  // Set only by backend logic / authorised admins. Never writable by sellers.
  badge: { type: String, enum: ['official', 'verified_seller', 'verified_business', null], default: null },
  // Only meaningful for the official store (always 0). Third-party sellers use
  // the global marketplace rate from MarketplaceSetting; a rate is snapshotted
  // per order line at checkout.
  commissionBpsOverride: { type: Number, default: null },
  withdrawalsApplicable: { type: Boolean, default: true },
  description: { type: String, trim: true, maxlength: 2000, default: '' },
  logo: { type: String, trim: true, maxlength: 500, default: '' },
  banner: { type: String, trim: true, maxlength: 500, default: '' },
  contactEmail: { type: String, trim: true, lowercase: true, maxlength: 160, default: '' },
  contactPhone: { type: String, trim: true, maxlength: 30, default: '' },
  operatingAddress: { type: AddressSchema, default: () => ({}) },
  returnAddress: { type: AddressSchema, default: () => ({}) },
  pickupAddress: { type: AddressSchema, default: () => ({}) },
  policies: {
    returns: { type: String, trim: true, maxlength: 3000, default: '' },
    shipping: { type: String, trim: true, maxlength: 3000, default: '' },
  },
  shippingMode: { type: String, enum: ['seller_managed', 'platform_managed'], default: 'seller_managed' },
  rating: { type: Number, min: 0, max: 5, default: 0 },
  numReviews: { type: Number, min: 0, default: 0 },
  // Per-merchant finance lock (withdrawals). Mongo here is standalone, so
  // balance-changing withdrawal operations are serialised per merchant.
  financeLock: {
    token: { type: String, default: null },
    expiresAt: { type: Date, default: null },
  },
  approvedAt: { type: Date, default: null },
  approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
}, { timestamps: true });

MerchantSchema.index({ ownerUserId: 1 }, { unique: true, partialFilterExpression: { ownerUserId: { $type: 'objectId' } } });
// At most one official merchant can ever exist.
MerchantSchema.index({ kind: 1 }, { unique: true, partialFilterExpression: { kind: 'official' }, name: 'one_official_merchant' });

function guardProtected(next) {
  const update = this.getUpdate ? this.getUpdate() : null;
  if (!update) return next();
  const set = { ...(update.$set || {}), ...update };
  const query = this.getQuery();
  // Updates that could weaken the official store are refused unless they
  // explicitly exclude it from the query.
  const touchesStatus = ['status', 'kind', 'protected', 'badge', 'commissionBpsOverride'].some((key) => Object.prototype.hasOwnProperty.call(set, key));
  if (!touchesStatus) return next();
  if (query && query.kind === 'third_party') return next();
  this.where({ protected: { $ne: true } });
  return next();
}

MerchantSchema.pre('findOneAndUpdate', guardProtected);
MerchantSchema.pre('updateOne', guardProtected);
MerchantSchema.pre('updateMany', guardProtected);
MerchantSchema.pre('deleteOne', { document: false, query: true }, function preventDelete(next) { this.where({ protected: { $ne: true } }); next(); });
MerchantSchema.pre('deleteMany', function preventDelete(next) { this.where({ protected: { $ne: true } }); next(); });
MerchantSchema.pre('findOneAndDelete', function preventDelete(next) { this.where({ protected: { $ne: true } }); next(); });
MerchantSchema.pre('deleteOne', { document: true, query: false }, function preventDocDelete(next) {
  if (this.protected) return next(new Error('OFFICIAL_STORE_PROTECTED'));
  return next();
});
MerchantSchema.pre('save', function protectOfficial(next) {
  if (!this.isNew && this.protected) {
    if (this.isModified('kind') && this.kind !== 'official') return next(new Error('OFFICIAL_STORE_PROTECTED'));
    if (this.isModified('status') && this.status !== 'active') return next(new Error('OFFICIAL_STORE_PROTECTED'));
    if (this.isModified('protected') && !this.protected) return next(new Error('OFFICIAL_STORE_PROTECTED'));
    if (this.isModified('badge') && this.badge !== 'official') return next(new Error('OFFICIAL_STORE_PROTECTED'));
  }
  if (this.kind === 'third_party' && this.badge === 'official') return next(new Error('OFFICIAL_BADGE_RESERVED'));
  return next();
});

module.exports = mongoose.model('Merchant', MerchantSchema);
module.exports.AddressSchema = AddressSchema;
