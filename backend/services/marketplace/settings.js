const MarketplaceSetting = require('../../models/marketplaceSetting');

const FLAG_KEYS = [
  'marketplaceEnabled',
  'sellerRegistrationEnabled',
  'sellerProductPublishingEnabled',
  'marketplaceCheckoutEnabled',
  'sellerWithdrawalsEnabled',
  'settlementProcessingEnabled',
  'thirdPartyPaymentCollectionEnabled',
];

// Placeholder policy texts. They are clearly marked as drafts: FASTXHORIZON's
// legal adviser must review and replace them before public activation.
const DEFAULT_POLICIES = [
  ['seller_agreement', 'Seller Agreement'],
  ['marketplace_terms', 'Marketplace Terms and Conditions'],
  ['privacy_policy', 'Privacy Policy'],
  ['commission_policy', 'Commission Policy'],
  ['listing_policy', 'Product Listing Policy'],
  ['prohibited_products', 'Prohibited Products Policy'],
  ['return_refund_policy', 'Return and Refund Policy'],
  ['settlement_policy', 'Settlement Policy'],
  ['tax_obligations', 'Tax Obligations Acknowledgement'],
].map(([key, title]) => ({
  key,
  title,
  version: '0.1-draft',
  body: `DRAFT — ${title}. This text has not been approved by FASTXHORIZON's legal adviser and must be replaced by the approved policy before seller registration is opened to the public.`,
  legallyReviewed: false,
}));

let cache = null;
let cacheAt = 0;
const TTL_MS = 5000;

async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cacheAt < TTL_MS) return cache;
  let doc = await MarketplaceSetting.findOne({ key: 'v1' }).lean();
  if (!doc) {
    try {
      await MarketplaceSetting.create({ key: 'v1', policies: DEFAULT_POLICIES });
    } catch (error) { if (error?.code !== 11000) throw error; }
    doc = await MarketplaceSetting.findOne({ key: 'v1' }).lean();
  }
  cache = doc;
  cacheAt = Date.now();
  return doc;
}

function invalidate() { cache = null; cacheAt = 0; }

/**
 * Effective feature flags. Every child flag also requires marketplaceEnabled;
 * MARKETPLACE_FORCE_DISABLED=true is an environment kill switch that turns
 * everything off regardless of the database.
 */
async function getFlags() {
  const settings = await getSettings();
  const raw = settings?.flags || {};
  const killed = process.env.MARKETPLACE_FORCE_DISABLED === 'true';
  const master = !killed && raw.marketplaceEnabled === true;
  const flags = {};
  for (const key of FLAG_KEYS) flags[key] = key === 'marketplaceEnabled' ? master : master && raw[key] === true;
  return flags;
}

async function isEnabled(flag) {
  const flags = await getFlags();
  return flags[flag] === true;
}

/**
 * FASTXHORIZON's platform commission on third-party seller sales is a fixed
 * 10 % of the item price (1000 basis points). It is a business rule, not a
 * setting: a value stored in the database is ignored. Each seller order line
 * snapshots the rate, so past orders keep the rate they were placed with.
 */
const PLATFORM_COMMISSION_BPS = 1000;

async function commissionBps() {
  return PLATFORM_COMMISSION_BPS;
}

module.exports = { FLAG_KEYS, DEFAULT_POLICIES, PLATFORM_COMMISSION_BPS, getSettings, getFlags, isEnabled, commissionBps, invalidate };
