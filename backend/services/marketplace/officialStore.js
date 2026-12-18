const mongoose = require('mongoose');
const Merchant = require('../../models/merchant');

/**
 * The permanent first-party merchant for FASTXHORIZON (PRIVATE) LIMITED.
 * Managed from the existing admin panel; it has no seller login, no owner
 * user and no credentials of its own.
 */
const OFFICIAL_STORE = Object.freeze({
  kind: 'official',
  protected: true,
  slug: 'fastxhorizon',
  name: 'FASTXHORIZON',
  displayName: 'FASTXHORIZON Official Store',
  legalName: 'FASTXHORIZON (PRIVATE) LIMITED',
  sellerType: 'private_limited',
  status: 'active',
  badge: 'official',
  commissionBpsOverride: 0,
  withdrawalsApplicable: false,
  ownerUserId: null,
  shippingMode: 'platform_managed',
});

let cachedId = null;

/**
 * Creates the official merchant if it does not exist (idempotent: an upsert on
 * the unique `kind: 'official'` index, $setOnInsert only, so re-running never
 * changes an existing record). Returns the merchant document.
 */
async function ensureOfficialMerchant() {
  const existing = await Merchant.findOne({ kind: 'official' });
  if (existing) {
    cachedId = existing._id;
    return { merchant: existing, created: false };
  }
  try {
    const merchant = await Merchant.create({ ...OFFICIAL_STORE, approvedAt: new Date() });
    cachedId = merchant._id;
    return { merchant, created: true };
  } catch (error) {
    if (error?.code !== 11000) throw error;
    const merchant = await Merchant.findOne({ kind: 'official' });
    cachedId = merchant._id;
    return { merchant, created: false };
  }
}

/** Official merchant id, or null when it has not been created yet. */
async function getOfficialMerchantId() {
  if (cachedId) return cachedId;
  if (mongoose.connection.readyState !== 1) return null;
  const merchant = await Merchant.findOne({ kind: 'official' }).select('_id').lean();
  if (merchant) cachedId = merchant._id;
  return cachedId;
}

function isOfficialMerchantId(id) {
  if (!id) return true; // legacy products without a merchant are official
  return Boolean(cachedId) && String(cachedId) === String(id);
}

function resetCache() { cachedId = null; }

module.exports = { OFFICIAL_STORE, ensureOfficialMerchant, getOfficialMerchantId, isOfficialMerchantId, resetCache };
