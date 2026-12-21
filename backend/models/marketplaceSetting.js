const mongoose = require('mongoose');

/**
 * Single settings document (key 'v1'). Every feature flag defaults to OFF so
 * the existing official store keeps working exactly as before until a Super
 * Admin switches marketplace features on after testing and approvals.
 */
const MarketplaceSettingSchema = new mongoose.Schema({
  key: { type: String, required: true, unique: true, default: 'v1' },
  flags: {
    marketplaceEnabled: { type: Boolean, default: false },
    sellerRegistrationEnabled: { type: Boolean, default: false },
    sellerProductPublishingEnabled: { type: Boolean, default: false },
    marketplaceCheckoutEnabled: { type: Boolean, default: false },
    sellerWithdrawalsEnabled: { type: Boolean, default: false },
    settlementProcessingEnabled: { type: Boolean, default: false },
    thirdPartyPaymentCollectionEnabled: { type: Boolean, default: false },
  },
  // Fixed marketplace commission for every third-party category: 1000 bps = 10 %.
  commissionBps: { type: Number, min: 0, max: 10000, default: 1000 },
  // Days after delivery before earnings move to "available": the same 7 days
  // in which the customer can ask for a return (services/marketplace/policies.js).
  settlementHoldDays: { type: Number, min: 0, max: 90, default: 7 },
  // Which built-in agreements replaced the draft placeholders (0 = none yet).
  policyRelease: { type: Number, default: 0 },
  minimumWithdrawalMinor: { type: Number, min: 0, default: 0 },
  // Seller applications can only be submitted from a verified email address.
  requireVerifiedEmailForSellers: { type: Boolean, default: true },
  // Price/stock edits on already-approved third-party products: when true a
  // price change goes back to review like content changes do.
  priceChangeRequiresReview: { type: Boolean, default: false },
  // Statutory deductions are configuration, never hard-coded rates. Each rule
  // must be confirmed by a qualified tax adviser before it is enabled.
  taxRules: [{
    _id: false,
    key: { type: String, required: true, maxlength: 60 },
    label: { type: String, required: true, maxlength: 160 },
    rateBps: { type: Number, min: 0, max: 10000, required: true },
    appliesTo: { type: String, enum: ['all_third_party', 'unregistered_only', 'registered_only'], default: 'all_third_party' },
    enabled: { type: Boolean, default: false },
    legalReference: { type: String, maxlength: 300, default: '' },
    confirmedBy: { type: String, maxlength: 160, default: '' },
    confirmedAt: { type: Date, default: null },
  }],
  // Policy texts (seller agreement etc.); versions are recorded on acceptance.
  policies: [{
    _id: false,
    key: { type: String, required: true, maxlength: 60 },
    title: { type: String, required: true, maxlength: 160 },
    version: { type: String, required: true, maxlength: 20 },
    body: { type: String, maxlength: 50000, default: '' },
    legallyReviewed: { type: Boolean, default: false },
    updatedAt: { type: Date, default: Date.now },
  }],
  // Optional per-seller-type document requirement overrides (keys from
  // services/marketplace/requirements.js). Empty = use the built-in default.
  documentRequirementOverrides: { type: mongoose.Schema.Types.Mixed, default: {} },
  updatedBy: { type: String, default: '' },
}, { timestamps: true, minimize: false });

module.exports = mongoose.model('MarketplaceSetting', MarketplaceSettingSchema);
