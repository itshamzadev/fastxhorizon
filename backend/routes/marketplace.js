const express = require('express');
const mongoose = require('mongoose');
const multer = require('multer');
const Merchant = require('../models/merchant');
const Product = require('../models/product');
const Review = require('../models/review');
const Order = require('../models/order');
const SellerOrder = require('../models/sellerOrder');
const CounterfeitReport = require('../models/counterfeitReport');
const Wallet = require('../models/wallet');
const wallet = require('../services/wallet');
const { RETURN_DAYS } = require('../services/marketplace/policies');
const customerAuth = require('../middleware/auth');
const { getFlags, getSettings, PLATFORM_COMMISSION_BPS } = require('../services/marketplace/settings');
const requirements = require('../services/marketplace/requirements');
const { PROVINCES } = require('../services/marketplace/onboarding');
const { PUBLIC_MERCHANT_CONDITION } = require('../services/marketplace/visibility');
const documents = require('../services/marketplace/documents');
const notify = require('../services/marketplace/notify');
const { rateLimit } = require('../services/marketplace/rateLimit');

/**
 * Public marketplace API (/api/marketplace). Returns only public store data:
 * never CNIC, bank, tax documents, owner account or contact details beyond
 * what a seller chose to publish.
 */
const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: documents.MAX_BYTES, files: 3, fields: 10 } });

router.get('/info', async (req, res, next) => {
  try {
    const [flags, settings] = await Promise.all([getFlags(), getSettings()]);
    return res.json({ data: {
      marketplaceEnabled: flags.marketplaceEnabled,
      sellerRegistrationEnabled: flags.sellerRegistrationEnabled,
      commissionPercent: PLATFORM_COMMISSION_BPS / 100,
      fees: { registration: 0, monthly: 0, listing: 0, storeCreation: 0, withdrawal: 0 },
      settlementHoldDays: settings.settlementHoldDays,
      sellerTypes: Object.entries(requirements.SELLER_TYPES).map(([key, info]) => ({ key, label: info.label, description: info.description, registered: info.group !== 'individual' })),
    } });
  } catch (error) { return next(error); }
});

router.get('/onboarding-meta', async (req, res, next) => {
  try {
    const settings = await getSettings();
    return res.json({ data: {
      sellerTypes: Object.entries(requirements.SELLER_TYPES).map(([key, info]) => ({ key, ...info, documents: requirements.checklistFor(key, { overrides: settings.documentRequirementOverrides }) })),
      provinces: PROVINCES,
      policies: (settings.policies || []).map(({ key, title, version, body, legallyReviewed }) => ({ key, title, version, body, legallyReviewed })),
      maxDocumentMb: Math.round(documents.MAX_BYTES / 1024 / 1024),
      requireVerifiedEmail: settings.requireVerifiedEmailForSellers !== false,
    } });
  } catch (error) { return next(error); }
});

function publicStore(merchant) {
  return {
    slug: merchant.slug, name: merchant.name, displayName: merchant.displayName, badge: merchant.badge, official: merchant.kind === 'official',
    description: merchant.description, logo: merchant.logo, banner: merchant.banner, rating: merchant.rating, numReviews: merchant.numReviews,
    policies: { returns: merchant.policies?.returns || '', shipping: merchant.policies?.shipping || '' },
    city: merchant.kind === 'official' ? '' : (merchant.operatingAddress?.city || ''),
    memberSince: merchant.approvedAt || merchant.createdAt,
  };
}

async function visibleMerchant(slug) {
  const merchant = await Merchant.findOne({ slug: String(slug || '').toLowerCase().slice(0, 60) }).lean();
  if (!merchant) return null;
  if (merchant.kind === 'official') return merchant;
  const flags = await getFlags();
  return flags.marketplaceEnabled && merchant.status === 'active' ? merchant : null;
}

const merchantProductFilter = (merchant) => (merchant.kind === 'official'
  ? { $or: [{ merchantId: merchant._id }, { merchantId: { $exists: false } }, { merchantId: null }] }
  : { merchantId: merchant._id });

router.get('/stores', async (req, res, next) => {
  try {
    const flags = await getFlags();
    const filter = flags.marketplaceEnabled ? { $or: [{ kind: 'official' }, { kind: 'third_party', status: 'active' }] } : { kind: 'official' };
    const stores = await Merchant.find(filter).sort({ kind: 1, displayName: 1 }).limit(200).lean();
    return res.json({ data: stores.map(publicStore) });
  } catch (error) { return next(error); }
});

router.get('/stores/:slug', async (req, res, next) => {
  try {
    const merchant = await visibleMerchant(req.params.slug);
    if (!merchant) return res.status(404).json({ code: 'not_found', message: 'Store not found.' });
    const match = { $and: [merchantProductFilter(merchant), { status: 'active', price: { $gt: 0 } }, PUBLIC_MERCHANT_CONDITION] };
    const [count, categories] = await Promise.all([
      Product.countDocuments(match),
      Product.aggregate([{ $match: match }, { $group: { _id: '$category', n: { $sum: 1 } } }, { $sort: { n: -1 } }, { $limit: 30 }]),
    ]);
    return res.json({ data: { ...publicStore(merchant), activeProductCount: count, categories: categories.filter((c) => c._id).map((c) => ({ name: c._id, count: c.n })) } });
  } catch (error) { return next(error); }
});

router.get('/stores/:slug/reviews', async (req, res, next) => {
  try {
    const merchant = await visibleMerchant(req.params.slug);
    if (!merchant) return res.status(404).json({ code: 'not_found', message: 'Store not found.' });
    const products = await Product.find({ $and: [merchantProductFilter(merchant), PUBLIC_MERCHANT_CONDITION] }).select('_id name slug').lean();
    const names = new Map(products.map((p) => [String(p._id), p]));
    const reviews = await Review.find({ productId: { $in: products.map((p) => p._id) }, status: 'APPROVED' }).sort({ createdAt: -1 }).limit(30).lean();
    return res.json({ data: reviews.map((r) => ({ id: String(r._id), product: { id: String(r.productId), name: names.get(String(r.productId))?.name || '' }, rating: r.rating, title: r.title, comment: r.comment, createdAt: r.createdAt })) });
  } catch (error) { return next(error); }
});

// ------------------------------------------------------------- customer side
async function ownOrder(req, orderNumber) {
  const order = await Order.findOne({ orderNumber: String(orderNumber || '').toUpperCase().slice(0, 30) }).lean();
  if (!order) return null;
  const owns = (order.userId && String(order.userId) === String(req.user.id));
  if (owns) return order;
  // Another account's order is never shown. A guest order (no userId) is
  // shown only when this account's email is verified and matches it.
  if (order.userId || !mongoose.isValidObjectId(req.user.id)) return null;
  const User = require('../models/user');
  const user = await User.findById(req.user.id).select('email emailVerifiedAt').lean();
  return user && user.email && user.emailVerifiedAt && user.email.toLowerCase() === String(order.email).toLowerCase() ? order : null;
}

/** Per-seller progress of a marketplace order, for the customer's order page. */
router.get('/orders/:orderNumber', customerAuth, async (req, res, next) => {
  try {
    const order = await ownOrder(req, req.params.orderNumber);
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (!order.marketplace) return res.json({ data: { marketplace: false, shipments: [] } });
    const subs = await SellerOrder.find({ parentOrderId: order._id }).sort({ subOrderNumber: 1 }).lean();
    const merchants = new Map((await Merchant.find({ _id: { $in: subs.map((s) => s.merchantId) } }).lean()).map((m) => [String(m._id), m]));
    return res.json({ data: { marketplace: true, shipments: subs.map((sub) => {
      const merchant = merchants.get(String(sub.merchantId));
      return {
        id: String(sub._id), number: sub.subOrderNumber, status: sub.status, seller: merchant ? { slug: merchant.slug, displayName: merchant.displayName, badge: merchant.badge } : null,
        lines: sub.lines.map((line) => ({ id: String(line._id), name: line.name, quantity: line.quantity, image: line.image, refundedQuantity: line.refundedQuantity })),
        tracking: (sub.shipments || []).filter((s) => s.trackingNumber).map((s) => ({ courierName: s.courierName, trackingNumber: s.trackingNumber, trackingUrl: s.trackingUrl, status: s.status })),
        deliveredAt: sub.deliveredAt,
        returns: (sub.returnRequests || []).map((r) => ({ id: String(r._id), lineId: String(r.lineId), quantity: r.quantity, status: r.status, createdAt: r.createdAt })),
        canRequestReturn: sub.status === 'delivered' && returnUntil(sub) > new Date(),
        returnUntil: returnUntil(sub),
      };
    }) } });
  } catch (error) { return next(error); }
});

const returnUntil = (sub) => (sub.deliveredAt ? new Date(new Date(sub.deliveredAt).getTime() + RETURN_DAYS * 86400000) : null);

const IMAGE_ONLY = new Set(['image/jpeg', 'image/png', 'image/webp']);

router.post('/returns', customerAuth, rateLimit({ name: 'customer-return', max: 10, windowMs: 60 * 60 * 1000 }), (req, res, next) => upload.array('photos', 3)(req, res, (error) => (error ? res.status(400).json({ code: 'validation_error', message: 'Up to 3 photos, 8 MB each.' }) : next())), async (req, res, next) => {
  try {
    const order = await ownOrder(req, req.body?.orderNumber);
    if (!order || !order.marketplace) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (!mongoose.isValidObjectId(req.body?.subOrderId) || !mongoose.isValidObjectId(req.body?.lineId)) return res.status(400).json({ code: 'validation_error', message: 'Choose the item to return.' });
    const sub = await SellerOrder.findOne({ _id: req.body.subOrderId, parentOrderId: order._id }).lean();
    const line = sub?.lines?.find((entry) => String(entry._id) === String(req.body.lineId));
    if (!sub || !line) return res.status(404).json({ code: 'not_found', message: 'Item not found.' });
    if (sub.status !== 'delivered') return res.status(409).json({ code: 'invalid_state', message: 'Returns can be requested after delivery.' });
    if (!(returnUntil(sub) > new Date())) return res.status(409).json({ code: 'return_closed', message: `Returns can be requested within ${RETURN_DAYS} days of delivery.` });
    const quantity = Number.parseInt(req.body?.quantity, 10) || 1;
    const alreadyRequested = (sub.returnRequests || []).filter((r) => String(r.lineId) === String(line._id) && !['rejected'].includes(r.status)).reduce((sum, r) => sum + r.quantity, 0);
    if (quantity < 1 || quantity + alreadyRequested > line.quantity - line.refundedQuantity) return res.status(400).json({ code: 'validation_error', message: 'That quantity cannot be returned.' });
    const reason = String(req.body?.reason || '');
    const photos = [];
    for (const file of req.files || []) {
      const info = documents.inspect(file.buffer);
      if (!IMAGE_ONLY.has(info.mimeType)) return res.status(415).json({ code: 'document_invalid', message: 'Photos must be JPG, PNG or WebP.' });
      // eslint-disable-next-line no-await-in-loop
      const stored = await documents.store(file.buffer, { scope: 'returns', ownerId: sub._id });
      photos.push({ documentKey: stored.storageKey, name: documents.safeOriginalName(file.originalname), mimeType: stored.mimeType, size: stored.size });
    }
    const updated = await SellerOrder.findOneAndUpdate(
      { _id: sub._id, status: 'delivered' },
      { $push: { returnRequests: { lineId: line._id, quantity, reason, details: String(req.body?.details || '').slice(0, 1000), photos, customerUserId: req.user.id }, history: { status: 'return_requested', actor: 'customer', note: reason } }, $set: { status: 'return_requested', openReturn: true } },
      { new: true, runValidators: true },
    );
    if (!updated) return res.status(409).json({ code: 'invalid_state', message: 'Returns can be requested after delivery.' });
    const merchant = await Merchant.findById(sub.merchantId).select('ownerUserId kind').lean();
    if (merchant?.kind === 'third_party') void require('../services/email/sellerEvents').returnRequested(updated, line, { quantity, reason });
    if (merchant?.kind === 'third_party') void notify.toSeller({ userId: merchant.ownerUserId, merchantId: sub.merchantId, type: 'return_requested', title: `Return requested on ${sub.subOrderNumber}`, body: `${quantity} × ${line.name}: ${reason.replace(/_/g, ' ')}`, link: `/seller/orders/${sub._id}`, dedupeKey: `return:${sub._id}:${updated.returnRequests.length}` });
    void notify.toAdmins({ type: 'marketplace_return', title: 'Return requested', body: `${sub.subOrderNumber}: ${line.name}`.slice(0, 230), dedupeKey: `return-admin:${sub._id}:${updated.returnRequests.length}` });
    return res.status(201).json({ data: { status: 'requested' } });
  } catch (error) {
    if (error instanceof documents.DocumentError) return res.status(error.status).json({ code: error.code, message: error.message });
    if (error?.name === 'ValidationError') return res.status(400).json({ code: 'validation_error', message: 'Choose a valid return reason.' });
    return next(error);
  }
});

/** A signed-in customer reports a seller's product as fake (once per product). */
router.post('/fake-reports', customerAuth, rateLimit({ name: 'fake-report', max: 5, windowMs: 60 * 60 * 1000 }), (req, res, next) => upload.array('photos', 3)(req, res, (error) => (error ? res.status(400).json({ code: 'validation_error', message: 'Up to 3 photos, 8 MB each.' }) : next())), async (req, res, next) => {
  try {
    const details = String(req.body?.details || '').trim().slice(0, 1500);
    const product = mongoose.isValidObjectId(req.body?.productId) ? await Product.findById(req.body.productId).select('name merchantId').lean() : null;
    const merchant = product?.merchantId ? await Merchant.findOne({ _id: product.merchantId, kind: 'third_party' }).lean() : null;
    if (!merchant) return res.status(404).json({ code: 'not_found', message: 'This product cannot be reported here. Please contact support.' });
    if (String(merchant.ownerUserId) === String(req.user.id)) return res.status(400).json({ code: 'validation_error', message: 'You cannot report your own product.' });
    if (details.length < 20) return res.status(400).json({ code: 'validation_error', message: 'Tell us why you think it is fake (at least 20 characters).' });
    if (await CounterfeitReport.exists({ userId: req.user.id, productId: product._id })) return res.status(409).json({ code: 'conflict', message: 'You have already reported this product.' });
    const photos = [];
    for (const file of req.files || []) {
      const info = documents.inspect(file.buffer);
      if (!IMAGE_ONLY.has(info.mimeType)) return res.status(415).json({ code: 'document_invalid', message: 'Photos must be JPG, PNG or WebP.' });
      // eslint-disable-next-line no-await-in-loop
      const stored = await documents.store(file.buffer, { scope: 'returns', ownerId: product._id });
      photos.push({ documentKey: stored.storageKey, name: documents.safeOriginalName(file.originalname), mimeType: stored.mimeType, size: stored.size });
    }
    const orders = await SellerOrder.find({ merchantId: merchant._id, 'lines.productId': product._id, deliveredAt: { $ne: null } }).select('parentOrderId').lean();
    const bought = orders.length > 0 && Boolean(await Order.exists({ _id: { $in: orders.map((order) => order.parentOrderId) }, userId: req.user.id }));
    const report = await CounterfeitReport.create({ merchantId: merchant._id, productId: product._id, productName: product.name, userId: req.user.id, bought, details, photos });
    void notify.toAdmins({ type: 'fake_product_report', title: 'Fake product reported', body: `${merchant.displayName}: ${product.name}`.slice(0, 230), dedupeKey: `fake-report:${report._id}` });
    return res.status(201).json({ data: { status: 'open' } });
  } catch (error) {
    if (error instanceof documents.DocumentError) return res.status(error.status).json({ code: error.code, message: error.message });
    if (error?.code === 11000) return res.status(409).json({ code: 'conflict', message: 'You have already reported this product.' });
    return next(error);
  }
});

/** The signed-in customer's own wallet. */
router.get('/wallet', customerAuth, async (req, res, next) => {
  try { return res.json({ data: wallet.view(await Wallet.findOne({ userId: req.user.id }).lean()) }); } catch (error) { return next(error); }
});

module.exports = router;
module.exports.publicStore = publicStore;
