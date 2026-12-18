const mongoose = require('mongoose');
const Merchant = require('../../models/merchant');
const { getOfficialMerchantId } = require('./officialStore');

/**
 * Public seller information for product cards and product pages ("Sold by").
 * Only public fields: name, slug, badge, rating. Cached briefly in memory.
 */
const OFFICIAL_FALLBACK = Object.freeze({ id: null, slug: 'fastxhorizon', name: 'FASTXHORIZON', displayName: 'FASTXHORIZON Official Store', badge: 'official', official: true, rating: 0, numReviews: 0 });
const TTL_MS = 30_000;
// Symbol key: a query string can never set it (prevents filter injection).
const STORE_FILTER = Symbol('storeFilter');

let cache = new Map();
let officialKey = null;
let loadedAt = 0;
let loading = null;

function toPublic(merchant) {
  return {
    id: String(merchant._id), slug: merchant.slug, name: merchant.name, displayName: merchant.displayName,
    badge: merchant.badge || null, official: merchant.kind === 'official', rating: merchant.rating || 0, numReviews: merchant.numReviews || 0,
  };
}

async function warm({ force = false } = {}) {
  if (!force && Date.now() - loadedAt < TTL_MS) return;
  if (mongoose.connection.readyState !== 1) return; // never wait on a disconnected database
  if (loading) return loading;
  loading = (async () => {
    try {
      const merchants = await Merchant.find({ $or: [{ kind: 'official' }, { status: 'active' }] }).select('slug name displayName badge kind rating numReviews').lean();
      cache = new Map(merchants.map((merchant) => [String(merchant._id), toPublic(merchant)]));
      const officialId = await getOfficialMerchantId();
      officialKey = officialId ? String(officialId) : null;
      loadedAt = Date.now();
    } catch (error) {
      // Keep serving the previous cache; products fall back to the official store label.
    } finally {
      loading = null;
    }
  })();
  return loading;
}

function sellerFor(product) {
  const id = product?.merchantId ? String(product.merchantId) : null;
  if (!id || id === officialKey) return officialKey && cache.get(officialKey) ? cache.get(officialKey) : OFFICIAL_FALLBACK;
  return cache.get(id) || { ...OFFICIAL_FALLBACK, id, slug: null, name: 'Marketplace seller', displayName: 'Marketplace seller', badge: null, official: false };
}

async function bySlug(slug) {
  const merchant = await Merchant.findOne({ slug: String(slug || '').toLowerCase().slice(0, 60) }).lean();
  return merchant;
}

/**
 * Express middleware for public product routes: refreshes the cache and
 * resolves ?store=<slug> into a safe merchant condition.
 */
async function storeFilterMiddleware(req, res, next) {
  try {
    await warm();
    const slug = typeof req.query?.store === 'string' ? req.query.store.trim().toLowerCase() : '';
    if (slug && /^[a-z0-9-]{2,60}$/.test(slug) && mongoose.connection.readyState === 1) {
      const merchant = await bySlug(slug);
      if (!merchant || (merchant.kind !== 'official' && merchant.status !== 'active')) req.query[STORE_FILTER] = { _id: null };
      else if (merchant.kind === 'official') req.query[STORE_FILTER] = { $or: [{ merchantId: merchant._id }, { merchantId: { $exists: false } }, { merchantId: null }] };
      else req.query[STORE_FILTER] = { merchantId: merchant._id };
    }
  } catch (error) {
    // Seller labels are cosmetic; never fail the product request for them.
  }
  next();
}

function invalidate() { loadedAt = 0; }

module.exports = { OFFICIAL_FALLBACK, STORE_FILTER, warm, sellerFor, bySlug, storeFilterMiddleware, invalidate, toPublic };
