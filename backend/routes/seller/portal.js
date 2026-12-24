const express = require('express');
const crypto = require('crypto');
const mongoose = require('mongoose');
const Product = require('../../models/product');
const Merchant = require('../../models/merchant');
const SellerOrder = require('../../models/sellerOrder');
const SellerBankAccount = require('../../models/sellerBankAccount');
const SellerDocument = require('../../models/sellerDocument');
const LedgerEntry = require('../../models/ledgerEntry');
const WithdrawalRequest = require('../../models/withdrawalRequest');
const Review = require('../../models/review');
const { SellerNotification, SellerTicket, ProductApprovalEvent, TICKET_CATEGORIES } = require('../../models/sellerSupport');
const { requireMerchant, READ_STATUSES } = require('../../middleware/seller');
const sellerProducts = require('../../services/marketplace/sellerProducts');
const marketplaceOrders = require('../../services/marketplace/orders');
const ledger = require('../../services/marketplace/ledger');
const withdrawals = require('../../services/marketplace/withdrawals');
const requirements = require('../../services/marketplace/requirements');
const protect = require('../../services/marketplace/protect');
const documents = require('../../services/marketplace/documents');
const audit = require('../../services/marketplace/audit');
const notify = require('../../services/marketplace/notify');
// Lazy: avoids a load-order cycle between the email and marketplace modules.
const sellerEmails = () => require('../../services/email/sellerEvents');
const publicSellers = require('../../services/marketplace/publicSellers');
const chat = require('../../services/chat');
const { formatPkr } = require('../../services/marketplace/money');
const { rateLimit } = require('../../services/marketplace/rateLimit');
const { storeCampaignImage, CampaignImageError } = require('../../services/campaignMedia');
const { uploadSingle } = require('./onboarding');

const router = express.Router();
const read = requireMerchant(READ_STATUSES);
const write = requireMerchant(['active']);
const ordersWrite = requireMerchant(['active', 'restricted']);
const helpers = () => require('../admin').helpers;

const page = (req, max = 50) => {
  const p = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const size = Math.min(max, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 20));
  return { page: p, pageSize: size, skip: (p - 1) * size };
};
const actor = (req) => ({ type: 'seller', email: req.seller?.email || '' });
const dateRange = (req) => {
  const from = req.query.from ? new Date(String(req.query.from)) : null;
  const to = req.query.to ? new Date(String(req.query.to)) : null;
  return { from: from && !Number.isNaN(from.getTime()) ? from : null, to: to && !Number.isNaN(to.getTime()) ? to : null };
};

function fail(res, error, next) {
  if (error instanceof sellerProducts.ProductRuleError) return res.status(error.status).json({ code: 'validation_error', message: error.message, fields: error.fields });
  if (error instanceof marketplaceOrders.MarketplaceOrderError || error instanceof ledger.FinanceError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error instanceof documents.DocumentError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error instanceof CampaignImageError) return res.status(error.status).json({ code: 'image_invalid', message: error.message });
  if (error?.code === 11000) return res.status(409).json({ code: 'conflict', message: 'That value is already in use.' });
  if (error?.name === 'ValidationError') return res.status(400).json({ code: 'validation_error', message: 'Some product details are invalid.' });
  return next(error);
}

// ------------------------------------------------------------------ store
function storeView(merchant) {
  return {
    id: String(merchant._id), slug: merchant.slug, name: merchant.name, displayName: merchant.displayName, status: merchant.status, statusReason: merchant.statusReason,
    badge: merchant.badge, sellerType: merchant.sellerType, description: merchant.description, logo: merchant.logo, banner: merchant.banner,
    contactEmail: merchant.contactEmail, contactPhone: merchant.contactPhone, operatingAddress: merchant.operatingAddress, returnAddress: merchant.returnAddress, pickupAddress: merchant.pickupAddress,
    policies: merchant.policies, shippingMode: merchant.shippingMode, rating: merchant.rating, numReviews: merchant.numReviews, approvedAt: merchant.approvedAt,
    publicUrl: `/store/${merchant.slug}`,
  };
}

router.get('/store', read, (req, res) => res.json({ data: storeView(req.merchant) }));

router.patch('/store', write, async (req, res, next) => {
  try {
    const body = req.body || {};
    const set = {};
    const errors = {};
    // The settings form always submits every field. Details a store never had
    // (stores opened directly by an admin) may stay empty; filled ones may not be cleared.
    const stillBlank = (key) => !String(body[key] ?? '').trim() && !req.merchant[key];
    const ADDRESS_PARTS = ['line1', 'line2', 'city', 'district', 'province', 'postalCode'];
    const addressBlank = (address) => ADDRESS_PARTS.every((part) => !String(address?.[part] || '').trim());
    if (body.description !== undefined && !stillBlank('description')) { set.description = String(body.description).trim().slice(0, 2000); if (set.description.length < 20) errors.description = 'At least 20 characters.'; }
    for (const key of ['logo', 'banner']) if (body[key] !== undefined) { const value = String(body[key] || ''); if (value && !sellerProducts.sellerImage(value)) errors[key] = 'Upload the image through the seller portal.'; set[key] = value; }
    if (body.contactEmail !== undefined && !stillBlank('contactEmail')) { const email = String(body.contactEmail).trim().toLowerCase(); if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) errors.contactEmail = 'Enter a valid email.'; set.contactEmail = email; }
    if (body.contactPhone !== undefined && !stillBlank('contactPhone')) { const phone = requirements.normalizePkMobile(body.contactPhone); if (!phone) errors.contactPhone = 'Enter a valid mobile number.'; set.contactPhone = phone; }
    for (const key of ['returnAddress', 'pickupAddress', 'operatingAddress']) if (body[key] && !(addressBlank(body[key]) && addressBlank(req.merchant[key]))) {
      const a = body[key];
      set[key] = { line1: String(a.line1 || '').trim().slice(0, 200), line2: String(a.line2 || '').trim().slice(0, 200), city: String(a.city || '').trim().slice(0, 80), district: String(a.district || '').trim().slice(0, 80), province: String(a.province || '').trim().slice(0, 80), postalCode: String(a.postalCode || '').trim().slice(0, 12), country: 'Pakistan' };
      if (!set[key].line1 || !set[key].city) errors[key] = 'Address and city are required.';
    }
    if (body.policies) set.policies = { returns: String(body.policies.returns || '').slice(0, 3000), shipping: String(body.policies.shipping || '').slice(0, 3000) };
    // Name, slug, badge, status and shipping mode are changed by FASTXHORIZON only.
    if (Object.keys(errors).length) return res.status(400).json({ code: 'validation_error', message: 'Please correct the highlighted fields.', fields: errors });
    const updated = await Merchant.findOneAndUpdate({ _id: req.merchant._id, kind: 'third_party' }, { $set: set }, { new: true });
    publicSellers.invalidate();
    void audit.fromSeller(req, 'seller_store_updated', { targetType: 'Merchant', targetId: updated._id, metadata: { fields: Object.keys(set) } });
    return res.json({ data: storeView(updated) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/images', write, rateLimit({ name: 'seller-product-img', max: 120, windowMs: 60 * 60 * 1000 }), uploadSingle, async (req, res, next) => {
  try {
    if (!req.file) return res.status(400).json({ code: 'validation_error', message: 'Choose an image.' });
    const image = await storeCampaignImage(req.file.buffer, { minWidth: req.body?.kind === 'banner' ? 1000 : 400 });
    return res.status(201).json({ data: { url: image.url, width: image.width, height: image.height } });
  } catch (error) { return fail(res, error, next); }
});

// ------------------------------------------------------------------ bank accounts
const bankView = (bank) => ({ id: String(bank._id), bankName: bank.bankName, accountHolderName: bank.accountHolderName, accountNumberMasked: bank.accountNumberMasked, ibanMasked: bank.ibanMasked, branchName: bank.branchName, branchCode: bank.branchCode, status: bank.status, reviewNote: bank.reviewNote, verifiedAt: bank.verifiedAt, createdAt: bank.createdAt });

router.get('/bank-accounts', read, async (req, res, next) => {
  try {
    const accounts = await SellerBankAccount.find({ merchantId: req.merchant._id, status: { $ne: 'superseded' } }).sort({ createdAt: -1 }).lean();
    return res.json({ data: accounts.map(bankView) });
  } catch (error) { return next(error); }
});

/** A change of payout account always needs administrative re-verification. */
router.post('/bank-accounts', write, rateLimit({ name: 'seller-bank-change', max: 5, windowMs: 24 * 60 * 60 * 1000 }), uploadSingle, async (req, res, next) => {
  try {
    const body = req.body || {};
    const errors = {};
    const accountNumber = String(body.accountNumber || '').replace(/[\s-]/g, '');
    const iban = requirements.normalizeIban(body.iban);
    if (String(body.bankName || '').trim().length < 2) errors.bankName = 'Choose your bank.';
    if (String(body.accountHolderName || '').trim().length < 3) errors.accountHolderName = 'Enter the account title.';
    if (!/^[0-9]{6,24}$/.test(accountNumber)) errors.accountNumber = 'Enter a valid account number.';
    if (!iban) errors.iban = 'Enter a valid Pakistani IBAN.';
    if (!req.file) errors.file = 'Upload proof that you own this account (cheque, bank letter or statement).';
    if (Object.keys(errors).length) return res.status(400).json({ code: 'validation_error', message: 'Please correct the highlighted fields.', fields: errors });
    if (await SellerBankAccount.exists({ merchantId: req.merchant._id, status: 'pending_verification' })) return res.status(409).json({ code: 'conflict', message: 'A bank account change is already waiting for verification.' });
    const stored = await documents.store(req.file.buffer, { scope: 'merchants', ownerId: req.merchant._id });
    const doc = await SellerDocument.create({ applicationId: req.merchant.applicationId, userId: req.seller._id, merchantId: req.merchant._id, docType: 'bank_ownership', originalName: documents.safeOriginalName(req.file.originalname), mimeType: stored.mimeType, size: stored.size, sha256: stored.sha256, storageKey: stored.storageKey, history: [{ action: 'uploaded', actor: 'seller', actorEmail: req.seller.email, note: 'Bank account change' }] });
    const account = await SellerBankAccount.create({
      userId: req.seller._id, merchantId: req.merchant._id, applicationId: req.merchant.applicationId, bankName: String(body.bankName).trim().slice(0, 100), accountHolderName: String(body.accountHolderName).trim().slice(0, 160),
      accountNumberEncrypted: protect.encrypt(accountNumber), accountNumberMasked: protect.mask(accountNumber), ibanEncrypted: protect.encrypt(iban), ibanMasked: `${iban.slice(0, 4)}${protect.mask(iban.slice(4))}`,
      branchName: String(body.branchName || '').trim().slice(0, 120), branchCode: String(body.branchCode || '').trim().slice(0, 20), ownershipDocumentId: doc._id,
    });
    void audit.fromSeller(req, 'seller_bank_change_requested', { targetType: 'SellerBankAccount', targetId: account._id, metadata: { accountNumberMasked: account.accountNumberMasked } });
    void sellerEmails().bankChangeSubmitted(account);
    void notify.toAdmins({ type: 'seller_bank_change', title: 'Seller bank account change', body: `${req.merchant.displayName} submitted a new payout account for verification.`, dedupeKey: `bank-change:${account._id}` });
    return res.status(201).json({ data: bankView(account) });
  } catch (error) { return fail(res, error, next); }
});

// ------------------------------------------------------------------ documents (read-only after approval)
router.get('/documents', read, async (req, res, next) => {
  try {
    const docs = await SellerDocument.find({ userId: req.seller._id, status: { $ne: 'superseded' } }).sort({ createdAt: -1 }).lean();
    return res.json({ data: docs.map((doc) => ({ id: String(doc._id), docType: doc.docType, label: requirements.DOCS[doc.docType] || doc.docType, status: doc.status, reviewNote: doc.reviewNote, originalName: doc.originalName, mimeType: doc.mimeType, size: doc.size, createdAt: doc.createdAt })) });
  } catch (error) { return next(error); }
});

// ------------------------------------------------------------------ products
function sellerProductView(product) {
  const view = helpers().productView(product);
  delete view.supplierName; delete view.supplierSKU; delete view.sourcePrice; delete view.sellingPrice; delete view.draftSellingPrice; delete view.pricingStatus; delete view.catalogReview; delete view.contentLocks; delete view.sourceTitle;
  // The seller UI reads and edits `stock` (the shared admin view calls it `inventory`).
  return { ...view, stock: Number(product.stock) || 0, approvalStatus: product.approvalStatus || 'draft', approvalNote: product.approvalNote || '', sellerSku: product.sellerSku || '', hasPendingRevision: Boolean(product.pendingRevision), pendingRevision: product.pendingRevision ? { fields: Object.keys(product.pendingRevision.fields || {}), submittedAt: product.pendingRevision.submittedAt } : null, submittedForReviewAt: product.submittedForReviewAt || null, reviewedAt: product.reviewedAt || null };
}

const ownProduct = (req) => (mongoose.isValidObjectId(req.params.id) ? Product.findOne({ _id: req.params.id, merchantId: req.merchant._id }).select('+pendingRevision') : null);

router.get('/products', read, async (req, res, next) => {
  try {
    const { page: p, pageSize, skip } = page(req);
    const filter = { merchantId: req.merchant._id };
    const status = String(req.query.status || '');
    // These filters match the dashboard tiles that link to them.
    if (status === 'out_of_stock') Object.assign(filter, { approvalStatus: 'published', stock: { $lte: 0 } });
    else if (status === 'needs_changes') filter.approvalStatus = { $in: ['rejected', 'changes_requested'] };
    else if (status === 'in_review') filter.$and = [{ $or: [{ approvalStatus: 'pending_review' }, { pendingRevision: { $exists: true } }] }];
    else if (['draft', 'pending_review', 'approved', 'published', 'rejected', 'changes_requested', 'archived', 'suspended'].includes(status)) filter.approvalStatus = status;
    const search = String(req.query.search || '').trim().slice(0, 80);
    if (search) { const safe = search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); filter.$or = [{ name: { $regex: safe, $options: 'i' } }, { sku: { $regex: safe, $options: 'i' } }, { sellerSku: { $regex: safe, $options: 'i' } }]; }
    const [items, total] = await Promise.all([Product.find(filter).select('+pendingRevision').sort({ updatedAt: -1 }).skip(skip).limit(pageSize).lean(), Product.countDocuments(filter)]);
    return res.json({ data: items.map(sellerProductView), meta: { page: p, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get('/products/:id', read, async (req, res, next) => {
  try {
    const product = await ownProduct(req)?.lean();
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const events = await ProductApprovalEvent.find({ productId: product._id }).sort({ createdAt: -1 }).limit(30).lean();
    return res.json({ data: { ...sellerProductView(product), pendingRevisionFields: product.pendingRevision?.fields || null, history: events.map(({ action, fromStatus, toStatus, actorType, note, changedFields, createdAt }) => ({ action, fromStatus, toStatus, actorType, note, changedFields, createdAt })) } });
  } catch (error) { return next(error); }
});

router.post('/products', write, rateLimit({ name: 'seller-product-create', max: 200, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const product = await sellerProducts.createDraft({ merchant: req.merchant, body: req.body, helpers: helpers(), actor: actor(req) });
    void audit.fromSeller(req, 'seller_product_created', { targetType: 'Product', targetId: product._id });
    return res.status(201).json({ data: sellerProductView(product.toObject()) });
  } catch (error) { return fail(res, error, next); }
});

router.patch('/products/:id', write, async (req, res, next) => {
  try {
    const product = await ownProduct(req);
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const result = await sellerProducts.applyEdit({ product, merchant: req.merchant, body: req.body, helpers: helpers(), actor: actor(req) });
    const fresh = await Product.findById(product._id).select('+pendingRevision').lean();
    return res.json({ data: sellerProductView(fresh), revisionPending: result.revision });
  } catch (error) { return fail(res, error, next); }
});

/** Stock-only update (never needs review). */
router.patch('/products/:id/inventory', requireMerchant(['active', 'restricted']), async (req, res, next) => {
  try {
    const product = await ownProduct(req);
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const stock = sellerProducts.inputNumber(req.body?.stock);
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) return res.status(400).json({ code: 'validation_error', message: 'Stock must be a whole number.' });
    const set = { stock, availabilityStatus: stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK', updatedAt: new Date() };
    if (Array.isArray(req.body?.variants)) {
      for (const entry of req.body.variants) {
        const index = product.variants.findIndex((variant) => String(variant._id) === String(entry?.id));
        const value = sellerProducts.inputNumber(entry?.stock);
        if (index < 0 || !Number.isInteger(value) || value < 0) return res.status(400).json({ code: 'validation_error', message: 'Invalid variant stock.' });
        set[`variants.${index}.stock`] = value;
        set[`variants.${index}.availabilityStatus`] = value > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK';
      }
    }
    const updated = await Product.findOneAndUpdate({ _id: product._id, merchantId: req.merchant._id }, { $set: set }, { new: true }).select('+pendingRevision').lean();
    await sellerProducts.logEvent({ product, merchantId: req.merchant._id, action: 'stock_updated', from: product.approvalStatus, to: product.approvalStatus, actor: actor(req), note: `Stock ${product.stock} → ${stock}` });
    return res.json({ data: sellerProductView(updated) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/products/:id/submit', write, async (req, res, next) => {
  try {
    if (!req.flags.sellerProductPublishingEnabled) return res.status(403).json({ code: 'feature_disabled', message: 'Product submissions are not open yet.' });
    const product = await ownProduct(req);
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    if (!['draft', 'rejected', 'changes_requested'].includes(product.approvalStatus)) return res.status(409).json({ code: 'invalid_state', message: 'Only drafts or returned products can be submitted.' });
    const problems = sellerProducts.reviewProblems(product);
    if (problems.length) return res.status(400).json({ code: 'incomplete', message: `Complete before submitting: ${problems.join(', ')}.`, problems });
    const updated = await Product.findOneAndUpdate({ _id: product._id, merchantId: req.merchant._id, approvalStatus: product.approvalStatus }, { $set: { approvalStatus: 'pending_review', submittedForReviewAt: new Date(), approvalNote: '' } }, { new: true }).select('+pendingRevision').lean();
    if (!updated) return res.status(409).json({ code: 'conflict', message: 'The product changed. Reload and try again.' });
    await sellerProducts.logEvent({ product, merchantId: req.merchant._id, action: 'submitted', from: product.approvalStatus, to: 'pending_review', actor: actor(req) });
    void sellerEmails().productSubmitted(updated, req.merchant._id);
    void notify.toAdmins({ type: 'product_review', title: 'Product submitted for review', body: `${req.merchant.displayName}: ${product.name}`.slice(0, 230), dedupeKey: `product-review:${product._id}:${updated.submittedForReviewAt.getTime()}` });
    return res.json({ data: sellerProductView(updated) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/products/:id/withdraw', write, async (req, res, next) => {
  try {
    const product = await ownProduct(req);
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    if (product.approvalStatus === 'pending_review') {
      await Product.updateOne({ _id: product._id, merchantId: req.merchant._id, approvalStatus: 'pending_review' }, { $set: { approvalStatus: 'draft' } });
      await sellerProducts.logEvent({ product, merchantId: req.merchant._id, action: 'withdrawn', from: 'pending_review', to: 'draft', actor: actor(req) });
    } else if (product.pendingRevision) {
      await Product.updateOne({ _id: product._id, merchantId: req.merchant._id }, { $unset: { pendingRevision: 1 } });
      await sellerProducts.logEvent({ product, merchantId: req.merchant._id, action: 'revision_withdrawn', from: product.approvalStatus, to: product.approvalStatus, actor: actor(req) });
    } else return res.status(409).json({ code: 'invalid_state', message: 'Nothing is waiting for review.' });
    const fresh = await Product.findById(product._id).select('+pendingRevision').lean();
    return res.json({ data: sellerProductView(fresh) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/products/:id/duplicate', write, async (req, res, next) => {
  try {
    const product = await ownProduct(req)?.lean();
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const body = {};
    for (const key of sellerProducts.SELLER_FIELDS) if (product[key] !== undefined) body[key] = product[key];
    body.name = `${product.name} (copy)`.slice(0, 120);
    body.variants = (product.variants || []).map(({ _id, sku, ...variant }) => variant);
    body.categoryId = product.categoryId ? String(product.categoryId) : undefined;
    const copy = await sellerProducts.createDraft({ merchant: req.merchant, body, helpers: helpers(), actor: actor(req) });
    return res.status(201).json({ data: sellerProductView(copy.toObject()) });
  } catch (error) { return fail(res, error, next); }
});

/** Archive instead of delete: products with orders are never removed. */
router.post('/products/:id/archive', requireMerchant(['active', 'restricted', 'suspended']), async (req, res, next) => {
  try {
    const product = await ownProduct(req);
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    if (product.approvalStatus === 'archived') return res.json({ data: sellerProductView(product.toObject()) });
    const updated = await Product.findOneAndUpdate({ _id: product._id, merchantId: req.merchant._id }, { $set: { approvalStatus: 'archived', status: 'archived' }, $unset: { pendingRevision: 1 } }, { new: true }).lean();
    await sellerProducts.logEvent({ product, merchantId: req.merchant._id, action: 'archived', from: product.approvalStatus, to: 'archived', actor: actor(req) });
    return res.json({ data: sellerProductView(updated) });
  } catch (error) { return fail(res, error, next); }
});

/** Unarchive returns the product to draft (it must be reviewed again). */
router.post('/products/:id/restore', write, async (req, res, next) => {
  try {
    const product = await ownProduct(req);
    if (!product || product.approvalStatus !== 'archived') return res.status(404).json({ code: 'not_found', message: 'Archived product not found.' });
    const updated = await Product.findOneAndUpdate({ _id: product._id, merchantId: req.merchant._id, approvalStatus: 'archived' }, { $set: { approvalStatus: 'draft', status: 'draft' } }, { new: true }).lean();
    await sellerProducts.logEvent({ product, merchantId: req.merchant._id, action: 'restored', from: 'archived', to: 'draft', actor: actor(req) });
    return res.json({ data: sellerProductView(updated) });
  } catch (error) { return fail(res, error, next); }
});

router.get('/categories', read, async (req, res, next) => {
  try {
    const Category = require('../../models/category');
    const categories = await Category.find({ active: { $ne: false } }).select('name slug parentSlug path level').sort({ path: 1, name: 1 }).lean();
    return res.json({ data: categories.map((c) => ({ id: String(c._id), name: c.name, slug: c.slug, parentSlug: c.parentSlug || null, path: c.path || c.slug, level: c.level || 0 })) });
  } catch (error) { return next(error); }
});

// ------------------------------------------------------------------ orders
const VISIBLE_SHIP_TO = new Set(['confirmed', 'processing', 'ready_to_dispatch', 'shipped', 'in_transit', 'failed_delivery', 'return_requested']);

function sellerOrderView(order, { detail = false } = {}) {
  const view = {
    id: String(order._id), number: order.subOrderNumber, parentOrderNumber: order.parentOrderNumber, status: order.status, paymentMethod: order.paymentMethod, paymentVerified: order.paymentVerified,
    itemsGrossMinor: order.itemsGrossMinor, commissionMinor: order.commissionMinor, sellerNetMinor: order.sellerNetMinor, createdAt: order.createdAt, deliveredAt: order.deliveredAt,
    itemCount: order.lines.reduce((sum, line) => sum + line.quantity, 0), holdUntil: order.holdUntil, releasedAt: order.releasedAt,
    // The parcel must be with the courier by this time.
    dispatchBy: ['confirmed', 'processing', 'ready_to_dispatch'].includes(order.status) ? order.dispatchBy || null : null,
  };
  if (!detail) return view;
  return {
    ...view,
    // Delivery details only while the seller has to act on the order; never the customer's email.
    shipTo: VISIBLE_SHIP_TO.has(order.status) ? order.shipTo : { name: order.shipTo?.name || '', phone: '', address: '' },
    lines: order.lines.map((line) => ({ id: String(line._id), productId: String(line.productId), name: line.name, sku: line.sku, image: line.image, variantOptions: line.variantOptions, quantity: line.quantity, unitPriceMinor: line.unitPriceMinor, grossMinor: line.grossMinor, commissionBps: line.commissionBps, commissionMinor: line.commissionMinor, sellerNetMinor: line.sellerNetMinor, refundedQuantity: line.refundedQuantity, refundedMinor: line.refundedMinor })),
    shipments: order.shipments, history: order.history.map(({ status, note, actor: who, at }) => ({ status, note, actor: who, at })), cancelReason: order.cancelReason,
    returnRequests: (order.returnRequests || []).map((r) => ({ id: String(r._id), lineId: String(r.lineId), quantity: r.quantity, reason: r.reason, status: r.status, sellerResponse: r.sellerResponse, adminDecision: r.adminDecision, photoCount: (r.photos || []).length, createdAt: r.createdAt })),
  };
}

router.get('/orders', read, async (req, res, next) => {
  try {
    const { page: p, pageSize, skip } = page(req);
    const filter = { merchantId: req.merchant._id };
    const status = String(req.query.status || '');
    if (status === 'returns') filter.status = { $in: ['return_requested', 'returned', 'refunded'] };
    else if (status === 'to_dispatch') filter.status = { $in: ['confirmed', 'processing', 'ready_to_dispatch'] };
    else if (status === 'shipped') filter.status = { $in: ['shipped', 'in_transit', 'failed_delivery'] };
    else if (status) filter.status = status;
    const search = String(req.query.search || '').trim().toUpperCase().slice(0, 40);
    if (search) filter.subOrderNumber = { $regex: search.replace(/[^A-Z0-9-]/g, ''), $options: 'i' };
    const { from, to } = dateRange(req);
    if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    const [items, total] = await Promise.all([SellerOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), SellerOrder.countDocuments(filter)]);
    return res.json({ data: items.map((order) => sellerOrderView(order)), meta: { page: p, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get('/orders/:id', read, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const order = await SellerOrder.findOne({ _id: req.params.id, merchantId: req.merchant._id }).lean();
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    return res.json({ data: sellerOrderView(order, { detail: true }) });
  } catch (error) { return next(error); }
});

router.post('/orders/:id/status', ordersWrite, rateLimit({ name: 'seller-order-status', max: 300 }), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const to = String(req.body?.status || '');
    const updated = await marketplaceOrders.changeStatus({ sellerOrderId: req.params.id, merchantId: req.merchant._id, to, actor: actor(req), note: req.body?.note || '', shipment: req.body?.shipment || null });
    void audit.fromSeller(req, 'seller_order_status', { targetType: 'SellerOrder', targetId: updated._id, metadata: { to } });
    return res.json({ data: sellerOrderView(updated, { detail: true }) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/orders/:id/returns/:returnId/respond', ordersWrite, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id) || !mongoose.isValidObjectId(req.params.returnId)) return res.status(404).json({ code: 'not_found', message: 'Return not found.' });
    const response = String(req.body?.response || '').trim().slice(0, 1000);
    const decision = ['accept', 'dispute'].includes(req.body?.decision) ? req.body.decision : null;
    if (!decision || response.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Choose accept or dispute and add a short response.' });
    const updated = await SellerOrder.findOneAndUpdate(
      { _id: req.params.id, merchantId: req.merchant._id, returnRequests: { $elemMatch: { _id: req.params.returnId, status: 'requested' } } },
      { $set: { 'returnRequests.$.status': decision === 'accept' ? 'seller_accepted' : 'seller_disputed', 'returnRequests.$.sellerResponse': response } },
      { new: true },
    ).lean();
    if (!updated) return res.status(409).json({ code: 'invalid_state', message: 'This return is not waiting for your response.' });
    void notify.toAdmins({ type: 'return_response', title: 'Seller responded to a return', body: `${updated.subOrderNumber}: ${decision}`, dedupeKey: `return:${req.params.returnId}:seller` });
    return res.json({ data: sellerOrderView(updated, { detail: true }) });
  } catch (error) { return fail(res, error, next); }
});

const escapeHtml = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch]);

/** Printable packing slip (HTML; print or save as PDF from the browser). */
router.get('/orders/:id/packing-slip', read, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).send('Not found');
    const order = await SellerOrder.findOne({ _id: req.params.id, merchantId: req.merchant._id }).lean();
    if (!order || !VISIBLE_SHIP_TO.has(order.status)) return res.status(404).send('Not found');
    const rows = order.lines.map((line) => `<tr><td>${escapeHtml(line.sku)}</td><td>${escapeHtml(line.name)}${line.variantOptions ? ` <small>(${escapeHtml(Object.values(line.variantOptions).join(' / '))})</small>` : ''}</td><td style="text-align:right">${line.quantity}</td></tr>`).join('');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'");
    res.setHeader('Cache-Control', 'private, no-store');
    return res.send(`<!doctype html><html><head><meta charset="utf-8"><title>Packing slip ${escapeHtml(order.subOrderNumber)}</title><style>body{font-family:Arial,sans-serif;margin:32px;color:#111}table{width:100%;border-collapse:collapse}td,th{border-bottom:1px solid #ddd;padding:8px;text-align:left}h1{font-size:20px}</style></head><body>
<h1>Packing slip — ${escapeHtml(order.subOrderNumber)}</h1><p>Order ${escapeHtml(order.parentOrderNumber)} · Sold by ${escapeHtml(req.merchant.displayName)} via FASTXHORIZON Marketplace</p>
<p><strong>Ship to:</strong><br>${escapeHtml(order.shipTo?.name)}<br>${escapeHtml(order.shipTo?.phone)}<br>${escapeHtml(order.shipTo?.address)}</p>
<table><thead><tr><th>SKU</th><th>Item</th><th style="text-align:right">Qty</th></tr></thead><tbody>${rows}</tbody></table>
<p>Payment: ${escapeHtml(order.paymentMethod === 'cod' ? 'Cash on delivery — collect the amount shown on the courier booking.' : 'Prepaid')}</p></body></html>`);
  } catch (error) { return next(error); }
});

// ------------------------------------------------------------------ finance
router.get('/finance/summary', read, async (req, res, next) => {
  try {
    const { from, to } = dateRange(req);
    const [balance, totals, openWithdrawal, bank] = await Promise.all([
      ledger.balances(req.merchant._id), ledger.totalsByType(req.merchant._id, { from, to }),
      WithdrawalRequest.findOne({ merchantId: req.merchant._id, status: { $in: ['requested', 'under_review', 'approved', 'processing'] } }).lean(),
      SellerBankAccount.findOne({ merchantId: req.merchant._id, status: 'verified' }).lean(),
    ]);
    return res.json({ data: { balances: balance, totals, openWithdrawal: openWithdrawal ? withdrawals.view(openWithdrawal) : null, verifiedBank: bank ? bankView(bank) : null, withdrawalsEnabled: req.flags.sellerWithdrawalsEnabled } });
  } catch (error) { return next(error); }
});

router.get('/finance/ledger', read, async (req, res, next) => {
  try {
    const { page: p, pageSize, skip } = page(req, 100);
    const filter = { merchantId: req.merchant._id, amountMinor: { $ne: 0 } };
    if (req.query.type && typeof req.query.type === 'string') filter.type = req.query.type;
    const { from, to } = dateRange(req);
    if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    const [items, total] = await Promise.all([LedgerEntry.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean(), LedgerEntry.countDocuments(filter)]);
    return res.json({ data: items.map((entry) => ({ id: String(entry._id), type: entry.type, bucket: entry.bucket, amountMinor: entry.amountMinor, description: entry.description, reason: entry.reason, parentOrderNumber: entry.parentOrderNumber, createdAt: entry.createdAt })), meta: { page: p, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

const csvCell = (value) => { const text = String(value ?? ''); return /^[=+\-@\t\r]/.test(text) ? `"'${text.replace(/"/g, '""')}"` : `"${text.replace(/"/g, '""')}"`; };

/** Downloadable statement (CSV, opens in Excel). */
router.get('/finance/statement.csv', read, async (req, res, next) => {
  try {
    const { from, to } = dateRange(req);
    const filter = { merchantId: req.merchant._id, amountMinor: { $ne: 0 } };
    if (from || to) filter.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
    const entries = await LedgerEntry.find(filter).sort({ createdAt: 1, _id: 1 }).limit(20000).lean();
    const lines = [['Date', 'Order', 'Type', 'Balance', 'Description', 'Amount (PKR)'].map(csvCell).join(',')];
    for (const entry of entries) lines.push([entry.createdAt.toISOString(), entry.parentOrderNumber, entry.type, entry.bucket, entry.description || entry.reason, (entry.amountMinor / 100).toFixed(2)].map(csvCell).join(','));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="fastxhorizon-statement-${req.merchant.slug}.csv"`);
    return res.send(`﻿${lines.join('\r\n')}`);
  } catch (error) { return next(error); }
});

router.get('/withdrawals', read, async (req, res, next) => {
  try {
    const items = await WithdrawalRequest.find({ merchantId: req.merchant._id }).sort({ createdAt: -1 }).limit(100).lean();
    return res.json({ data: items.map(withdrawals.view) });
  } catch (error) { return next(error); }
});

router.post('/withdrawals', write, rateLimit({ name: 'seller-withdraw', max: 10, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const amountMinor = Math.round(Number(req.body?.amount) * 100);
    if (!Number.isSafeInteger(amountMinor) || amountMinor <= 0) return res.status(400).json({ code: 'validation_error', message: 'Enter a valid amount.' });
    const result = await withdrawals.requestWithdrawal({ merchantId: req.merchant._id, amountMinor, idempotencyKey: req.body?.idempotencyKey || req.get('Idempotency-Key'), note: req.body?.note, actorEmail: req.seller.email });
    if (!result.replay) {
      void audit.fromSeller(req, 'seller_withdrawal_requested', { targetType: 'WithdrawalRequest', targetId: result.request._id, metadata: { amount: formatPkr(amountMinor) } });
      void sellerEmails().withdrawalRequested(result.request);
      void notify.toAdmins({ type: 'withdrawal_request', title: 'Seller withdrawal request', body: `${req.merchant.displayName} requested ${formatPkr(amountMinor)}.`, dedupeKey: `withdrawal:${result.request._id}` });
    }
    return res.status(result.replay ? 200 : 201).json({ data: withdrawals.view(result.request), replay: result.replay });
  } catch (error) { return fail(res, error, next); }
});

// ------------------------------------------------------------------ dashboard
router.get('/dashboard', read, async (req, res, next) => {
  try {
    const { from, to } = dateRange(req);
    const created = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
    const merchantId = req.merchant._id;
    const [productStats, orderStats, balance, totals, recent, outOfStock, pendingRevisions, openStats, returnRequests] = await Promise.all([
      Product.aggregate([{ $match: { merchantId } }, { $group: { _id: '$approvalStatus', n: { $sum: 1 } } }]),
      SellerOrder.aggregate([{ $match: { merchantId, ...created } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      ledger.balances(merchantId), ledger.totalsByType(merchantId, { from, to }),
      SellerOrder.find({ merchantId }).sort({ createdAt: -1 }).limit(8).lean(),
      Product.countDocuments({ merchantId, approvalStatus: 'published', stock: { $lte: 0 } }),
      Product.countDocuments({ merchantId, pendingRevision: { $exists: true } }),
      // Work waiting on the seller, whatever the selected date range.
      SellerOrder.aggregate([{ $match: { merchantId, status: { $in: ['confirmed', 'processing', 'ready_to_dispatch'] } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      // Only returns the seller has not answered and FASTXHORIZON has not decided.
      SellerOrder.countDocuments({ merchantId, 'returnRequests.status': 'requested' }),
    ]);
    const p = Object.fromEntries(productStats.map((row) => [row._id || 'draft', row.n]));
    const o = Object.fromEntries(orderStats.map((row) => [row._id, row.n]));
    const open = Object.fromEntries(openStats.map((row) => [row._id, row.n]));
    const toDispatch = (open.confirmed || 0) + (open.processing || 0) + (open.ready_to_dispatch || 0);
    const daily = await SellerOrder.aggregate([
      { $match: { merchantId, status: { $nin: ['cancelled'] }, createdAt: { $gte: from || new Date(Date.now() - 365 * 86400000), ...(to ? { $lte: to } : {}) } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Karachi' } }, grossMinor: { $sum: '$itemsGrossMinor' }, orders: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]);
    const alerts = [];
    if (req.merchant.status !== 'active') alerts.push({ level: 'error', message: `Your store is ${req.merchant.status}. ${req.merchant.statusReason || ''}`.trim(), link: '/seller/support' });
    if (!(await SellerBankAccount.exists({ merchantId, status: 'verified' }))) alerts.push({ level: 'warning', message: 'Your payout bank account is not verified yet.', link: '/seller/finance' });
    if (toDispatch > 0) alerts.push({ level: 'info', message: `${toDispatch} order(s) waiting to be dispatched.`, link: '/seller/orders?status=to_dispatch' });
    if (returnRequests > 0) alerts.push({ level: 'warning', message: `${returnRequests} return request(s) need your response.`, link: '/seller/orders?status=returns' });
    if (outOfStock) alerts.push({ level: 'warning', message: `${outOfStock} published product(s) are out of stock.`, link: '/seller/products?status=out_of_stock' });
    if (!req.flags.sellerProductPublishingEnabled) alerts.push({ level: 'info', message: 'Product submissions are not open yet. You can prepare drafts.' });
    return res.json({ data: {
      products: { total: Object.values(p).reduce((a, b) => a + b, 0), published: p.published || 0, pending: (p.pending_review || 0) + pendingRevisions, rejected: (p.rejected || 0) + (p.changes_requested || 0), drafts: p.draft || 0, outOfStock },
      orders: { total: Object.values(o).reduce((a, b) => a + b, 0), pending: (o.pending_payment || 0) + (o.confirmed || 0), processing: (o.processing || 0) + (o.ready_to_dispatch || 0), shipped: (o.shipped || 0) + (o.in_transit || 0), delivered: o.delivered || 0, cancelled: o.cancelled || 0, returned: (o.returned || 0) + (o.refunded || 0) + (o.return_requested || 0) },
      finance: { ...totals, pendingMinor: balance.pending, availableMinor: balance.available, reservedMinor: balance.reserved, withdrawnMinor: balance.paid_out },
      rating: { value: req.merchant.rating, count: req.merchant.numReviews },
      todo: { toDispatch, returnRequests },
      daily, recentOrders: recent.map((order) => sellerOrderView(order)), alerts,
    } });
  } catch (error) { return next(error); }
});

router.get('/reviews', read, async (req, res, next) => {
  try {
    const productIds = (await Product.find({ merchantId: req.merchant._id }).select('_id name').lean());
    const names = new Map(productIds.map((p) => [String(p._id), p.name]));
    const reviews = await Review.find({ productId: { $in: productIds.map((p) => p._id) } }).sort({ createdAt: -1 }).limit(100).lean().catch(() => []);
    return res.json({ data: reviews.map((r) => ({ id: String(r._id), productId: String(r.productId), productName: names.get(String(r.productId)) || '', rating: r.rating, title: r.title || '', body: r.body || r.comment || '', status: r.status || '', createdAt: r.createdAt })) });
  } catch (error) { return next(error); }
});

// ------------------------------------------------------------------ notifications
router.get('/notifications', async (req, res, next) => {
  try {
    const items = await SellerNotification.find({ userId: req.seller._id }).sort({ createdAt: -1 }).limit(50).lean();
    return res.json({ data: items.map((n) => ({ id: String(n._id), type: n.type, title: n.title, body: n.body, link: n.link, readAt: n.readAt, createdAt: n.createdAt })), unread: items.filter((n) => !n.readAt).length });
  } catch (error) { return next(error); }
});

router.post('/notifications/read', async (req, res, next) => {
  try {
    const ids = (Array.isArray(req.body?.ids) ? req.body.ids : []).filter((id) => mongoose.isValidObjectId(id)).slice(0, 100);
    const filter = { userId: req.seller._id, readAt: null, ...(ids.length ? { _id: { $in: ids } } : {}) };
    const result = await SellerNotification.updateMany(filter, { $set: { readAt: new Date() } });
    return res.json({ data: { updated: result.modifiedCount } });
  } catch (error) { return next(error); }
});

// ------------------------------------------------------------------ customer chat
router.get('/chats', read, async (req, res, next) => {
  try { return res.json({ data: await chat.list({ merchantId: req.merchant._id }, 'store') }); } catch (error) { return next(error); }
});

router.get('/chats/unread', read, async (req, res, next) => {
  try { return res.json({ data: { unread: await chat.unread({ merchantId: req.merchant._id }, 'store') } }); } catch (error) { return next(error); }
});

const ownChat = (req) => (chat.valid(req.params.id) ? chat.ChatThread.findOne({ _id: req.params.id, merchantId: req.merchant._id }).lean() : null);

router.get('/chats/:id', read, async (req, res, next) => {
  try { return res.json({ data: await chat.read(await ownChat(req), 'store', { after: req.query.after }) }); } catch (error) { return chat.fail(res, error, next); }
});

router.post('/chats/:id/messages', ordersWrite, rateLimit({ name: 'chat-seller', max: 120, windowMs: 5 * 60 * 1000 }), async (req, res, next) => {
  try { return res.status(201).json({ data: await chat.fromStore(await ownChat(req), req.body?.body) }); } catch (error) { return chat.fail(res, error, next); }
});

// ------------------------------------------------------------------ support tickets
const ticketView = (ticket, detail = false) => ({
  id: String(ticket._id), number: ticket.ticketNumber, category: ticket.category, subject: ticket.subject, status: ticket.status, lastMessageAt: ticket.lastMessageAt, createdAt: ticket.createdAt,
  ...(detail ? { messages: ticket.messages.map((m) => ({ id: String(m._id), authorType: m.authorType, authorName: m.authorName, body: m.body, attachments: (m.attachments || []).map((a, index) => ({ index, name: a.name, mimeType: a.mimeType, size: a.size })), at: m.at })) } : {}),
});

router.get('/tickets', async (req, res, next) => {
  try {
    const items = await SellerTicket.find({ userId: req.seller._id }).sort({ lastMessageAt: -1 }).limit(100).lean();
    return res.json({ data: items.map((t) => ticketView(t)), categories: TICKET_CATEGORIES });
  } catch (error) { return next(error); }
});

router.get('/tickets/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
    const ticket = await SellerTicket.findOne({ _id: req.params.id, userId: req.seller._id }).lean();
    return ticket ? res.json({ data: ticketView(ticket, true) }) : res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
  } catch (error) { return next(error); }
});

async function attachmentFrom(req, ownerId) {
  if (!req.file) return [];
  const stored = await documents.store(req.file.buffer, { scope: 'tickets', ownerId });
  return [{ documentKey: stored.storageKey, name: documents.safeOriginalName(req.file.originalname), mimeType: stored.mimeType, size: stored.size, sha256: stored.sha256 }];
}

router.post('/tickets', rateLimit({ name: 'seller-ticket', max: 20, windowMs: 60 * 60 * 1000 }), uploadSingle, async (req, res, next) => {
  try {
    if (!req.application && !req.merchant) return res.status(403).json({ code: 'not_a_seller', message: 'Start a seller application to contact seller support.' });
    const category = String(req.body?.category || '');
    const subject = String(req.body?.subject || '').trim().slice(0, 160);
    const body = String(req.body?.message || '').trim().slice(0, 5000);
    if (!TICKET_CATEGORIES.includes(category) || subject.length < 4 || body.length < 10) return res.status(400).json({ code: 'validation_error', message: 'Choose a category and write a subject and message.' });
    const ticketNumber = `ST-${Date.now().toString(36).toUpperCase()}-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
    const attachments = await attachmentFrom(req, req.seller._id);
    const ticket = await SellerTicket.create({ merchantId: req.merchant?._id || null, userId: req.seller._id, ticketNumber, category, subject, status: 'awaiting_admin', messages: [{ authorType: 'seller', authorName: req.seller.name, body, attachments }] });
    void sellerEmails().ticketCreated(ticket.toObject());
    void notify.toAdmins({ type: 'seller_ticket', title: 'New seller support ticket', body: `${ticketNumber}: ${subject}`.slice(0, 230), dedupeKey: `ticket:${ticket._id}:created` });
    return res.status(201).json({ data: ticketView(ticket.toObject(), true) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/tickets/:id/messages', rateLimit({ name: 'seller-ticket-msg', max: 60, windowMs: 60 * 60 * 1000 }), uploadSingle, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
    const body = String(req.body?.message || '').trim().slice(0, 5000);
    if (body.length < 2) return res.status(400).json({ code: 'validation_error', message: 'Write a message.' });
    const attachments = await attachmentFrom(req, req.seller._id);
    const before = await SellerTicket.findOne({ _id: req.params.id, userId: req.seller._id }).select('status').lean();
    const ticket = await SellerTicket.findOneAndUpdate({ _id: req.params.id, userId: req.seller._id, status: { $ne: 'closed' } }, { $push: { messages: { authorType: 'seller', authorName: req.seller.name, body, attachments } }, $set: { status: 'awaiting_admin', lastMessageAt: new Date() } }, { new: true }).lean();
    if (!ticket) return res.status(404).json({ code: 'not_found', message: 'Ticket not found or closed.' });
    // A seller reply on a resolved ticket reopens it.
    if (before?.status === 'resolved') void sellerEmails().ticketReopened(ticket);
    return res.json({ data: ticketView(ticket, true) });
  } catch (error) { return fail(res, error, next); }
});

router.get('/tickets/:id/messages/:messageId/attachments/:index', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).end();
    const ticket = await SellerTicket.findOne({ _id: req.params.id, userId: req.seller._id }).select('+messages.attachments.documentKey').lean();
    const message = ticket?.messages?.find((m) => String(m._id) === req.params.messageId);
    const attachment = message?.attachments?.[Number(req.params.index)];
    if (!attachment) return res.status(404).json({ code: 'not_found', message: 'Attachment not found.' });
    return documents.send(res, { storageKey: attachment.documentKey, mimeType: attachment.mimeType, originalName: attachment.name });
  } catch (error) { return next(error); }
});

module.exports = router;
module.exports.sellerOrderView = sellerOrderView;
module.exports.storeView = storeView;
module.exports.csvCell = csvCell;
