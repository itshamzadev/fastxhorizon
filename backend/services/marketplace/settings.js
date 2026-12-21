const MarketplaceSetting = require('../../models/marketplaceSetting');
const { POLICIES: DEFAULT_POLICIES, RETURN_DAYS } = require('./policies');

const FLAG_KEYS = [
  'marketplaceEnabled',
  'sellerRegistrationEnabled',
  'sellerProductPublishingEnabled',
  'marketplaceCheckoutEnabled',
  'sellerWithdrawalsEnabled',
  'settlementProcessingEnabled',
  'thirdPartyPaymentCollectionEnabled',
];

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
  if (!doc.policyRelease) doc = await replaceDrafts(doc);
  cache = doc;
  cacheAt = Date.now();
  return doc;
}

/**
 * Runs once per database: puts the version 1.0 agreements in place of the
 * "DRAFT" placeholders and the 7-day payout in place of the old 14-day
 * default. A text that an admin has already written is kept.
 */
async function replaceDrafts(doc) {
  const written = new Map((doc.policies || []).filter((policy) => !String(policy.body || '').startsWith('DRAFT')).map((policy) => [policy.key, policy]));
  const policies = DEFAULT_POLICIES.map((policy) => written.get(policy.key) || { ...policy, updatedAt: new Date() });
  for (const [key, policy] of written) if (!policies.some((item) => item.key === key)) policies.push(policy);
  await MarketplaceSetting.updateOne(
    { key: 'v1', policyRelease: { $in: [null, 0] } },
    { $set: { policies, policyRelease: 1, ...(doc.settlementHoldDays === 14 ? { settlementHoldDays: RETURN_DAYS } : {}) } },
  );
  return MarketplaceSetting.findOne({ key: 'v1' }).lean();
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
