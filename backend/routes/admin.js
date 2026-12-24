const express = require('express');
const mongoose = require('mongoose');
const Product = require('../models/product');
const { galleryWithMain, storeImageValue, CampaignImageError } = require('../utils/productImages');
const Order = require('../models/order');
const User = require('../models/user');
const AdminAuditLog = require('../models/adminAuditLog');
const { requireAdminSession, requireAdminPermission, hasAdminPermission } = require('../middleware/adminAuth');
const { publicAdmin } = require('../services/adminSecurity');
const StorefrontSetting = require('../models/storefrontSetting');
const NewsletterSubscriber = require('../models/newsletterSubscriber');
const Refund = require('../models/refund');
const walletService = require('../services/wallet');
const Category = require('../models/category');
const CatalogImport = require('../models/catalogImport');
const PaymentConfiguration = require('../models/paymentConfiguration');
const PaymentSubmission = require('../models/paymentSubmission');
const { SUPPLIER, safeFilename, buildEntries, makeProductDocument, wooPreview, artoPreview } = require('../services/catalogImport');
const { ingestSupplierImages, auditExternalProductImages } = require('../services/supplierImageIngestion');
const { SETTING_KEY, DEFAULT_MESSAGE, publicAnnouncement } = require('./storefront');
const { enqueueAdminNotification } = require('../services/adminNotifications');
const emailEvents = require('../services/email/events');
const { enqueueOrderStockEvents, markOrderStockSyncFailed } = require('../services/stockManagerOutbox');
const categoryTree = require('../services/categoryTree');
const { invalidateCategoryCache } = require('../services/productCategorySync');
const { getOfficialMerchantId } = require('../services/marketplace/officialStore');
const Merchant = require('../models/merchant');
const { reportRange } = require('../utils/reportRange');

const router = express.Router();
const MAX_PAGE_SIZE = 50;
const PRODUCT_STATUSES = new Set(['active', 'draft', 'archived']);
const ORDER_STATUSES = new Set(['pending', 'processing', 'shipped', 'delivered', 'cancelled']);

router.use(requireAdminSession);

function requireSuperAdmin(req, res, next) {
  if (req.admin?.role !== 'super_admin') return res.status(403).json({ code: 'admin_forbidden', message: 'Super Admin access is required to change online ordering.' });
  return next();
}

function slugify(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 100);
}

function validCategoryImage(value) {
  return !value || /^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(value);
}

function escapeRegex(value) {
  return String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function categoryValuesFilter(field, values) {
  const patterns = [...new Set(values.filter(Boolean).map((value) => new RegExp(`^${escapeRegex(value)}$`, 'i')))];
  return patterns.length ? { [field]: { $in: patterns } } : { [field]: { $exists: false } };
}

function uncategorisedFilter() {
  return { $or: [{ category: { $exists: false } }, { category: null }, { category: '' }] };
}

// Product counts per category path. Products with nested keys are counted
// through `categoryKeys`; legacy products (no keys yet) through their names.
async function categoryProductCounts(stored, productMatch = {}) {
  const [subtree, direct, legacy] = await Promise.all([
    Product.aggregate([{ $match: { ...productMatch, categoryKeys: { $exists: true, $ne: [] } } }, { $unwind: '$categoryKeys' }, { $group: { _id: '$categoryKeys', count: { $sum: 1 } } }]),
    Product.aggregate([{ $match: { ...productMatch, categoryKeys: { $exists: true, $ne: [] } } }, { $group: { _id: { $arrayElemAt: ['$categoryKeys', -1] }, count: { $sum: 1 } } }]),
    Product.aggregate([{ $match: { ...productMatch, $or: [{ categoryKeys: { $exists: false } }, { categoryKeys: { $size: 0 } }] } }, { $group: { _id: { category: '$category', subcategory: '$subcategory' }, count: { $sum: 1 } } }]),
  ]);
  const countsByPath = new Map(subtree.map((row) => [row._id, row.count]));
  const directCountsByPath = new Map(direct.map((row) => [row._id, row.count]));
  const { byPath } = categoryTree.indexCategories(stored);
  const findLegacy = (name, parentPath) => [...byPath.values()].find((node) => (node.parentSlug || null) === parentPath && (node.name === name || node.slug === String(name || '').toLowerCase()));
  for (const row of legacy) {
    const top = findLegacy(row._id.category, null);
    if (!top) continue;
    const sub = row._id.subcategory ? findLegacy(row._id.subcategory, top.path) : null;
    for (const node of [top, sub].filter(Boolean)) countsByPath.set(node.path, (countsByPath.get(node.path) || 0) + row.count);
    const leaf = sub || top;
    directCountsByPath.set(leaf.path, (directCountsByPath.get(leaf.path) || 0) + row.count);
  }
  return { countsByPath, directCountsByPath };
}

async function productFilterOptions() {
  const stored = await Category.find({}).sort({ parentSlug: 1, name: 1 }).lean();
  const { countsByPath, directCountsByPath } = await categoryProductCounts(stored);
  const tree = categoryTree.buildTree(stored, { countsByPath, directCountsByPath, includeInactive: true });
  // `subcategories` keeps the historical two-level shape; `children` is the full tree.
  const shape = (node) => ({ id: node.id, name: node.name, slug: node.slug, path: node.path, level: node.level, productCount: node.productCount, children: node.children.map(shape), subcategories: node.children.map((child) => ({ id: child.id, name: child.name, slug: child.slug, path: child.path, productCount: child.productCount })) });
  const options = tree.map(shape);
  const [total, uncategorised, active, draft, archived] = await Promise.all([
    Product.countDocuments({}),
    Product.countDocuments(uncategorisedFilter()),
    Product.countDocuments({ status: 'active' }),
    Product.countDocuments({ status: 'draft' }),
    Product.countDocuments({ status: 'archived' }),
  ]);
  return { total, uncategorised, statusCounts: { active, draft, archived }, categories: options };
}

function categoryView(category, productCount = 0, subcategoryCount = 0, directProductCount = undefined) {
  const path = categoryTree.legacyPath(category);
  return { id: String(category._id), name: category.name, slug: category.slug, parentSlug: category.parentSlug || null, parentId: category.parentId ? String(category.parentId) : null, path, level: categoryTree.pathKeys(path).length - 1, breadcrumb: (category.ancestors || []).map((item) => item.name).concat(category.name), sortOrder: Number(category.sortOrder || 0), filters: category.filters || [], description: category.description || '', image: category.image || '', active: category.active !== false, productCount, directProductCount: directProductCount ?? productCount, subcategoryCount, createdAt: category.createdAt, updatedAt: category.updatedAt };
}

const CATEGORY_FILTER_SOURCES = new Set(['specification', 'brand']);
function sanitizeCategoryFilters(value) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 12) return null;
  const filters = [];
  for (const item of value) {
    const key = String(item?.key || '').trim().toLowerCase();
    const label = String(item?.label || '').trim();
    const source = CATEGORY_FILTER_SOURCES.has(item?.source) ? item.source : (key === 'brand' ? 'brand' : 'specification');
    if (!/^[a-z0-9_]{1,60}$/.test(key) || label.length < 1 || label.length > 80) return null;
    if (!filters.some((existing) => existing.key === key)) filters.push({ key, label, source });
  }
  return filters;
}

// Ancestor chain (root first) for a parent path, derived from the paths
// themselves so records that predate the ancestors field are handled.
function ancestorsForParentPath(parentPath, categories) {
  if (!parentPath) return [];
  const { byPath } = categoryTree.indexCategories(categories);
  return categoryTree.chainFor(parentPath, byPath).map((item) => ({ _id: item._id, name: item.name, slug: item.slug, path: item.path }));
}

// Recompute path/ancestors/level/parentSlug for a category and all of its
// descendants after a rename, slug change or move, then re-derive the
// category fields of every product in the affected subtree.
async function rebuildCategorySubtree(rootId, previousPath) {
  const all = await Category.find({}).lean();
  const byId = new Map(all.map((c) => [String(c._id), c]));
  const root = byId.get(String(rootId));
  const parent = root.parentId ? byId.get(String(root.parentId)) : null;
  const queue = [{ node: root, parentNode: parent }];
  const rebuilt = new Map();
  while (queue.length) {
    const { node, parentNode } = queue.shift();
    const parentInfo = parentNode ? rebuilt.get(String(parentNode._id)) || { path: categoryTree.legacyPath(parentNode), ancestors: ancestorsForParentPath(categoryTree.pathKeys(categoryTree.legacyPath(parentNode)).slice(-2, -1)[0], all), name: parentNode.name, slug: parentNode.slug, _id: parentNode._id } : null;
    const path = categoryTree.joinPath(parentInfo?.path, node.slug);
    const ancestors = parentInfo ? [...(parentInfo.ancestors || []), { _id: parentInfo._id, name: parentInfo.name, slug: parentInfo.slug, path: parentInfo.path }] : [];
    rebuilt.set(String(node._id), { _id: node._id, name: node.name, slug: node.slug, path, ancestors });
    await Category.updateOne({ _id: node._id }, { $set: { path, ancestors, level: ancestors.length, parentSlug: parentInfo ? parentInfo.path : null, parentId: parentInfo ? parentInfo._id : null } });
    for (const child of all.filter((c) => String(c.parentId || '') === String(node._id))) queue.push({ node: child, parentNode: node });
  }
  invalidateCategoryCache();
  const fresh = await Category.find({}).lean();
  const { byPath } = categoryTree.indexCategories(fresh);
  const newRootPath = rebuilt.get(String(rootId)).path;
  const products = await Product.find({ categoryKeys: previousPath }).select('_id categoryKeys').lean();
  for (const product of products) {
    const oldLeaf = product.categoryKeys[product.categoryKeys.length - 1];
    // Descendant paths are the old root path with its prefix replaced.
    const newLeaf = `${newRootPath}${oldLeaf.slice(previousPath.length)}`;
    const fields = categoryTree.productFieldsForPath(newLeaf, byPath);
    if (fields) await Product.updateOne({ _id: product._id }, { $set: { ...fields, updatedAt: new Date() } });
  }
  return { categories: rebuilt.size, products: products.length };
}

async function findCategoryReference(value, parentSlug = null) {
  const normalized = String(value || '').trim();
  if (!normalized) return null;
  return Category.findOne({ parentSlug, $or: [{ slug: normalized.toLowerCase() }, { name: normalized }] }).lean();
}

// Resolves a product's category. Accepts an explicit leaf `categoryId` (any
// depth) or the legacy category/subcategory pair. When `current` is given and
// the pair is unchanged, a deeper stored assignment is preserved.
async function validateProductCategoryPair(categoryValue, subcategoryValue, { categoryId, current } = {}) {
  const categories = await Category.find({}).lean();
  const resolved = categoryTree.resolveProductCategory({ categoryId, category: categoryValue, subcategory: subcategoryValue, current }, categories);
  if (!resolved || resolved.error) return { error: resolved?.error || 'A valid category is required.' };
  return resolved;
}

function pageQuery(req) {
  const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
  const pageSize = Math.min(MAX_PAGE_SIZE, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 10));
  return { page, pageSize, skip: (page - 1) * pageSize };
}

function sortQuery(value, allowed, fallback = { createdAt: -1 }) {
  const raw = String(value || '');
  const descending = raw.startsWith('-');
  const field = descending ? raw.slice(1) : raw;
  return allowed.has(field) ? { [field]: descending ? -1 : 1 } : fallback;
}

function validImageValue(value) {
  if (!value) return true;
  if (typeof value !== 'string' || value.length > 3000000) return false;
  // Imported catalog products use the backend-controlled media route. Keep
  // this narrowly scoped so an admin cannot turn the image field into an
  // arbitrary filesystem path or a path-traversal attempt.
  if (/^\/media\/products\/[A-Za-z0-9][A-Za-z0-9._-]*$/i.test(value)) return true;
  return /^(https?:\/\/|data:image\/(png|jpeg|jpg|webp|gif);base64,)/i.test(value);
}

function validateVariants(attributes, variants) {
  if (attributes === undefined && variants === undefined) return null;
  if (!Array.isArray(attributes) || attributes.length > 10 || !Array.isArray(variants) || variants.length > 200) return 'Invalid variant configuration.';
  const keys = new Set(); const skus = new Set();
  for (const attribute of attributes) {
    if (!attribute || typeof attribute.name !== 'string' || !attribute.name.trim() || !Array.isArray(attribute.values) || attribute.values.length > 50) return 'Invalid variant attribute.';
  }
  for (const variant of variants) {
    if (!variant || typeof variant.key !== 'string' || !variant.key.trim() || keys.has(variant.key) || !Number.isFinite(Number(variant.price)) || Number(variant.price) < 0) return 'Invalid or duplicate variant combination.';
    if (variant.sku && (skus.has(String(variant.sku).toUpperCase()))) return 'Variant SKUs must be unique.';
    keys.add(variant.key); if (variant.sku) skus.add(String(variant.sku).toUpperCase());
  }
  return null;
}

function validateFlexibleFields(body) {
  const productType = body.productType === undefined ? null : String(body.productType);
  if (productType && !['PHYSICAL', 'DIGITAL'].includes(productType)) return 'Product type must be PHYSICAL or DIGITAL.';
  for (const field of ['specifications', 'attributes']) {
    if (body[field] !== undefined && (!Array.isArray(body[field]) || body[field].length > 100)) return `${field} must be an array with at most 100 entries.`;
  }
  if (Array.isArray(body.specifications)) {
    for (const item of body.specifications) {
      if (!item || typeof item.key !== 'string' || !item.key.trim() || typeof item.label !== 'string' || !item.label.trim() || typeof item.value !== 'string' || item.value.length > 500) return 'Each specification needs a key, label and value.';
    }
  }
  if (Array.isArray(body.attributes)) {
    const keys = new Set();
    for (const item of body.attributes) {
      const key = String(item?.key || '').trim().toLowerCase();
      if (!key || keys.has(key) || typeof item.label !== 'string' || item.label.trim().length === 0 || !Array.isArray(item.allowedValues) || item.allowedValues.length > 50) return 'Attributes must have unique keys, labels and at most 50 allowed values.';
      keys.add(key);
    }
  }
  if (body.digitalConfiguration !== undefined && body.digitalConfiguration !== null && typeof body.digitalConfiguration !== 'object') return 'Invalid digital configuration.';
  if (body.physicalConfiguration !== undefined && body.physicalConfiguration !== null && typeof body.physicalConfiguration !== 'object') return 'Invalid physical configuration.';
  if (body.seo !== undefined && body.seo !== null && typeof body.seo !== 'object') return 'Invalid SEO configuration.';
  if (productType === 'DIGITAL' && body.physicalConfiguration !== undefined && body.physicalConfiguration !== null) return 'Physical configuration is not valid for a digital product.';
  return null;
}

function publicFlexibleFields(product) {
  const specifications = Array.isArray(product.specifications) ? product.specifications.filter(item => item.public !== false).map(({ key, label, value, type, unit, order }) => ({ key, label, value, type, unit, order })) : [];
  const attributes = Array.isArray(product.attributes) ? product.attributes.filter(item => item.public !== false).map(({ key, label, type, required, allowedValues, defaultValue, unit, variant, order }) => ({ key, label, type, required, allowedValues, defaultValue, unit, variant, order })) : [];
  const physical = product.productType === 'DIGITAL' ? null : product.physicalConfiguration ? { weight: product.physicalConfiguration.weight, weightUnit: product.physicalConfiguration.weightUnit, dimensions: product.physicalConfiguration.dimensions, warranty: product.physicalConfiguration.warranty, condition: product.physicalConfiguration.condition, shippingInfo: product.physicalConfiguration.shippingInfo, ownershipMode: product.physicalConfiguration.ownershipMode } : null;
  const digital = product.productType === 'DIGITAL' && product.digitalConfiguration ? { deliveryType: product.digitalConfiguration.deliveryType, version: product.digitalConfiguration.version, releaseNotes: product.digitalConfiguration.releaseNotes, supportedPlatforms: product.digitalConfiguration.supportedPlatforms, systemRequirements: product.digitalConfiguration.systemRequirements, licenseType: product.digitalConfiguration.licenseType, downloadLimit: product.digitalConfiguration.downloadLimit, accessDurationDays: product.digitalConfiguration.accessDurationDays, updatePolicy: product.digitalConfiguration.updatePolicy, instructions: product.digitalConfiguration.instructions, documentationUrl: product.digitalConfiguration.documentationUrl } : null;
  return { productType: product.productType || 'PHYSICAL', specifications, attributes, physicalConfiguration: physical, digitalConfiguration: digital, seo: product.seo || null };
}

function productView(product) {
  const id = String(product._id);
  return { id, name: product.name, sku: product.sku || `FXH-${id.slice(-8).toUpperCase()}`, description: product.description || null, shortDescription: product.shortDescription || null, longDescription: product.longDescription || product.description || null, category: product.category, subcategory: product.subcategory || null, categoryPath: product.categoryPath || [], categoryId: product.categoryId ? String(product.categoryId) : null, categoryKey: Array.isArray(product.categoryKeys) && product.categoryKeys.length ? product.categoryKeys[product.categoryKeys.length - 1] : null, catalogReview: product.catalogReview || null, contentLocks: product.contentLocks || [], sourceTitle: product.sourceTitle || null, tags: product.tags || [], slug: product.slug || null, price: product.price, compareAtPrice: product.compareAtPrice ?? null, currency: product.currency || null, inventory: product.stock || 0, inventoryMode: product.inventoryMode === 'SUPPLIER_BASED' ? 'SUPPLIER_BASED' : (['AVAILABILITY_BASED', 'AVAILABILITY'].includes(product.inventoryMode) ? 'AVAILABILITY_BASED' : 'NUMERIC'), availabilityStatus: product.availabilityStatus || (product.stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK'), status: product.status || 'active', image: product.image || null, images: product.images || [], variantsEnabled: Boolean(product.variantsEnabled), variantAttributes: product.variantAttributes || [], variants: product.variants || [], brand: product.brand || null, storeName: product.storeName || 'FASTXHORIZON', merchantId: product.merchantId ? String(product.merchantId) : null, approvalStatus: product.approvalStatus || null, ...publicFlexibleFields(product), supplierName: product.supplierName || null, supplierSKU: product.supplierSKU || null, sourcePrice: product.sourcePrice ?? null, sellingPrice: product.sellingPrice ?? null, draftSellingPrice: product.draftSellingPrice ?? null, pricingStatus: product.pricingStatus || null, featured: Boolean(product.featured), createdAt: product.createdAt, updatedAt: product.updatedAt || product.createdAt };
}

function pricingView(product) {
  return {
    id: String(product._id), name: product.name, image: product.image || null,
    sku: product.sku || product.supplierSKU || null, category: product.category,
    supplierName: product.supplierName || null, supplierSKU: product.supplierSKU || null,
    sourcePrice: product.sourcePrice ?? null, confirmedSupplierCost: product.confirmedSupplierCost ?? null,
    operationalCostEstimate: product.operationalCostEstimate ?? null, draftSellingPrice: product.draftSellingPrice ?? null,
    sellingPrice: product.sellingPrice ?? null, targetProfit: product.targetProfit ?? null,
    estimatedNetProfit: product.estimatedNetProfit ?? null, pricingStatus: product.pricingStatus || 'REVIEW_REQUIRED',
    status: product.status || 'draft', currency: product.currency || 'PKR', updatedAt: product.updatedAt || product.createdAt,
  };
}

function pricingNumber(value, name, { nullable = true } = {}) {
  if (value === null || value === undefined || value === '') return nullable ? null : NaN;
  const number = Number(value);
  return Number.isFinite(number) && number >= 0 ? number : NaN;
}

function orderStatus(order) {
  if (order.statusIndex < 0) return 'cancelled';
  const index = Number(order.statusIndex || 0);
  const code = order.statusHistory?.[index]?.code;
  if (code === 'DELIVERED' || code === 'DELIVERY_CONFIRMED') return 'delivered';
  if (code === 'IN_TRANSIT' || code === 'OUT_FOR_DELIVERY' || code === 'HANDOFF_TO_CARRIER') return 'shipped';
  // Imported/legacy orders may have the status index updated without a full
  // statusHistory array. Preserve the canonical milestone from the index.
  if (index >= 9) return 'delivered';
  if (index >= 5) return 'shipped';
  if (index > 0) return 'processing';
  return 'pending';
}

function orderView(order) {
  return { id: String(order._id), number: order.orderNumber, customerName: order.name, customerEmail: order.email, phone: order.phone || '', items: (order.items || []).map((item) => ({ productId: String(item.productId), name: item.name, sku: item.sku || item.currentSku || '', skuIsCurrent: !item.sku && Boolean(item.currentSku), variant: item.variantOptions && typeof item.variantOptions === 'object' ? Object.values(item.variantOptions).filter(Boolean).join(' / ') : '', quantity: item.quantity, unitPrice: item.price, ...(item.customDesign?.method ? { customDesign: { method: item.customDesign.method, ...(item.customDesign.uploadId ? { id: String(item.customDesign.uploadId), originalName: item.customDesign.originalName || '', width: item.customDesign.width || 0, height: item.customDesign.height || 0, bytes: item.customDesign.bytes || 0, lowResolution: item.customDesign.lowResolution === true } : {}) } } : {}) })), subtotal: order.subtotal ?? order.total, shipping: order.shippingFee || 0, tax: order.taxAmount || 0, wallet: order.walletAmount || 0, total: order.total, currency: order.currency || null, status: orderStatus(order), paymentStatus: order.paymentStatus || 'pending', paymentLifecycle: order.paymentLifecycle || 'PENDING_PAYMENT_VERIFICATION', availabilityStatus: order.availabilityStatus || 'CONFIRMED', paymentMethod: order.paymentMethod || 'cod', placedAt: order.createdAt, updatedAt: order.updatedAt, shippingAddress: order.shippingAddress || '', statusHistory: order.statusHistory || [], courierName: order.courierName || '', trackingNumber: order.trackingNumber || '', trackingUrl: order.trackingUrl || '', fulfillmentEvents: order.fulfillmentEvents || [] };
}

async function audit(req, action, success = true, metadata = {}) {
  try {
    await AdminAuditLog.create({ adminId: req.admin._id, email: req.admin.email, action, success, ip: req.ip, userAgent: req.get('user-agent'), metadata });
  } catch (error) { console.error('Admin audit write failed:', error.message); }
}

router.get('/me', (req, res) => res.json({ user: publicAdmin(req.admin) }));

router.get('/storefront/announcement', requireAdminPermission('settings.manage'), async (req, res, next) => {
  try {
    const setting = await StorefrontSetting.findOne({ key: SETTING_KEY }).lean();
    return res.json({ data: publicAnnouncement(setting) });
  } catch (error) { return next(error); }
});

router.get('/settings/store-operations', requireSuperAdmin, async (req, res, next) => {
  try {
    const setting = await PaymentConfiguration.findOneAndUpdate({ key: 'v1' }, { $setOnInsert: { key: 'v1', ordersEnabled: false, automaticEnabled: false, manualEnabled: false, codEnabled: false, manualMethods: [] } }, { upsert: true, new: true, setDefaultsOnInsert: true }).populate('ordersUpdatedBy', 'email name').lean();
    return res.json({ data: { onlineOrderingEnabled: setting.ordersEnabled === true, message: setting.orderingDisabledMessage || 'Online ordering is temporarily unavailable.', updatedAt: setting.ordersUpdatedAt || setting.updatedAt || null, updatedBy: setting.ordersUpdatedBy ? { id: String(setting.ordersUpdatedBy._id), email: setting.ordersUpdatedBy.email, name: setting.ordersUpdatedBy.name } : null, reason: setting.ordersUpdateReason || '' } });
  } catch (error) { return next(error); }
});

router.patch('/settings/store-operations', requireSuperAdmin, async (req, res, next) => {
  try {
    if (typeof req.body?.onlineOrderingEnabled !== 'boolean') return res.status(400).json({ code: 'validation_error', message: 'onlineOrderingEnabled must be a boolean.' });
    const message = typeof req.body.message === 'string' && req.body.message.trim() ? req.body.message.trim().slice(0, 240) : 'Online ordering is temporarily unavailable.';
    if (/[<>]/.test(message)) return res.status(400).json({ code: 'validation_error', message: 'The customer-facing message must be plain text.' });
    const reason = String(req.body.reason || '').trim().slice(0, 500);
    const current = await PaymentConfiguration.findOne({ key: 'v1' }).select('ordersEnabled').lean();
    const previous = current?.ordersEnabled === true;
    const enabled = req.body.onlineOrderingEnabled === true;
    const saved = await PaymentConfiguration.findOneAndUpdate({ key: 'v1' }, { $set: { ordersEnabled: enabled, orderingDisabledMessage: message, ordersUpdatedBy: req.admin._id, ordersUpdatedAt: new Date(), ordersUpdateReason: reason } }, { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true }).lean();
    await audit(req, enabled ? 'online_ordering_enabled' : 'online_ordering_disabled', true, { previous, next: enabled, reason });
    return res.json({ data: { onlineOrderingEnabled: saved.ordersEnabled === true, message: saved.orderingDisabledMessage, updatedAt: saved.ordersUpdatedAt, updatedBy: { id: String(req.admin._id), email: req.admin.email, name: req.admin.name }, reason: saved.ordersUpdateReason || '' } });
  } catch (error) { return next(error); }
});

// Category management is deliberately Super Admin-only. Categories form a
// tree of arbitrary depth (bounded by categoryTree.MAX_DEPTH). Each node has a
// unique slug path; moves are validated against cycles and depth, and
// renames / moves cascade to descendant categories and assigned products.
router.get('/categories', requireSuperAdmin, async (req, res, next) => {
  try {
    const search = String(req.query.search || '').trim().slice(0, 100).toLowerCase();
    const parentSlug = req.query.parentSlug === undefined ? undefined : (String(req.query.parentSlug).trim().toLowerCase() || null);
    const stored = await Category.find({}).lean();
    const { countsByPath, directCountsByPath } = await categoryProductCounts(stored);
    const tree = categoryTree.buildTree(stored, { countsByPath, directCountsByPath, includeInactive: true });
    const byId = new Map(stored.map((category) => [String(category._id), category]));
    // Depth-first order keeps the management table visually hierarchical.
    const ordered = [];
    const walk = (nodes) => nodes.forEach((node) => { ordered.push(node); walk(node.children); });
    walk(tree);
    const rows = ordered
      .filter((node) => parentSlug === undefined || (byId.get(node.id).parentSlug || null) === parentSlug)
      .filter((node) => !search || `${node.name} ${node.slug} ${node.path}`.toLowerCase().includes(search))
      .map((node) => categoryView(byId.get(node.id), node.productCount, node.children.length, node.directProductCount));
    const integrity = categoryTree.integrityReport(stored);
    const shapeTree = (nodes) => nodes.map((node) => ({ id: node.id, name: node.name, slug: node.slug, path: node.path, level: node.level, active: node.active, productCount: node.productCount, children: shapeTree(node.children) }));
    return res.json({ data: rows, tree: req.query.tree ? shapeTree(tree) : undefined, meta: { total: rows.length, parentCount: tree.length, maxDepth: categoryTree.MAX_DEPTH, integrityProblems: integrity } });
  } catch (error) { return next(error); }
});

async function resolveParent(body) {
  const ref = body?.parentId || body?.parentPath || body?.parentSlug;
  if (!ref) return { parent: null };
  const value = String(ref).trim();
  const parent = mongoose.Types.ObjectId.isValid(value) && body?.parentId
    ? await Category.findById(value).lean()
    : await Category.findOne({ $or: [{ path: value.toLowerCase() }, { slug: value.toLowerCase(), parentSlug: null }] }).lean();
  if (!parent) return { error: 'The selected parent category does not exist.' };
  return { parent: { ...parent, path: categoryTree.legacyPath(parent) } };
}

router.post('/categories', requireSuperAdmin, async (req, res, next) => {
  try {
    const name = String(req.body?.name || '').trim();
    const slug = categoryTree.slugify(req.body?.slug || name);
    const description = String(req.body?.description || '').trim();
    const image = String(req.body?.image || '').trim();
    const filters = sanitizeCategoryFilters(req.body?.filters);
    const sortOrder = req.body?.sortOrder === undefined ? 0 : Number(req.body.sortOrder);
    if (name.length < 2 || name.length > 100 || !categoryTree.isValidSlug(slug) || description.length > 1000 || !validCategoryImage(image) || filters === null || !Number.isInteger(sortOrder) || Math.abs(sortOrder) > 9999) return res.status(400).json({ code: 'validation_error', message: 'Valid category name, slug, description, image, sort order and filters are required.' });
    const { parent, error } = await resolveParent(req.body);
    if (error) return res.status(400).json({ code: 'validation_error', message: error });
    const all = await Category.find({}).lean();
    const moveError = categoryTree.validateMove({ path: null, newParentPath: parent?.path || null }, all);
    if (moveError) return res.status(400).json({ code: 'validation_error', message: moveError });
    const path = categoryTree.joinPath(parent?.path, slug);
    if (all.some((category) => categoryTree.legacyPath(category) === path)) return res.status(409).json({ code: 'conflict', message: 'A category with this slug already exists at this level.' });
    const ancestors = ancestorsForParentPath(parent?.path, all);
    const category = await Category.create({ name, slug, parentSlug: parent ? parent.path : null, parentId: parent ? parent._id : null, path, ancestors, level: ancestors.length, sortOrder, ...(filters ? { filters } : {}), description, image, active: req.body?.active !== false });
    invalidateCategoryCache();
    await audit(req, 'category_created', true, { categoryId: String(category._id), path });
    return res.status(201).json({ data: categoryView(category.toObject()) });
  } catch (error) { if (error.code === 11000) return res.status(409).json({ code: 'conflict', message: 'A category with this slug already exists at this level.' }); return next(error); }
});

router.patch('/categories/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Category not found.' });
    const current = await Category.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ code: 'not_found', message: 'Category not found.' });
    const currentPath = categoryTree.legacyPath(current);
    const update = {};
    if (req.body?.name !== undefined) update.name = String(req.body.name).trim();
    if (req.body?.slug !== undefined) update.slug = categoryTree.slugify(req.body.slug);
    if (req.body?.description !== undefined) update.description = String(req.body.description || '').trim();
    if (req.body?.image !== undefined) update.image = String(req.body.image || '').trim();
    if (req.body?.active !== undefined) update.active = req.body.active === true;
    if (req.body?.sortOrder !== undefined) update.sortOrder = Number(req.body.sortOrder);
    if (req.body?.filters !== undefined) update.filters = sanitizeCategoryFilters(req.body.filters);
    if ((update.name !== undefined && (update.name.length < 2 || update.name.length > 100)) || (update.slug !== undefined && !categoryTree.isValidSlug(update.slug)) || (update.description && update.description.length > 1000) || (update.image && !validCategoryImage(update.image)) || update.filters === null || (update.sortOrder !== undefined && (!Number.isInteger(update.sortOrder) || Math.abs(update.sortOrder) > 9999))) return res.status(400).json({ code: 'validation_error', message: 'Invalid category fields.' });
    const moving = req.body?.parentId !== undefined || req.body?.parentPath !== undefined || req.body?.parentSlug !== undefined;
    let parent = current.parentId ? await Category.findById(current.parentId).lean() : (current.parentSlug ? await Category.findOne({ $or: [{ path: current.parentSlug }, { slug: current.parentSlug, parentSlug: null }] }).lean() : null);
    if (parent) parent = { ...parent, path: categoryTree.legacyPath(parent) };
    if (moving) {
      const resolved = await resolveParent(req.body);
      if (resolved.error) return res.status(400).json({ code: 'validation_error', message: resolved.error });
      parent = resolved.parent;
    }
    const all = await Category.find({}).lean();
    const moveError = categoryTree.validateMove({ path: currentPath, newParentPath: parent?.path || null }, all);
    if (moveError) return res.status(400).json({ code: 'validation_error', message: moveError });
    const nextSlug = update.slug || current.slug;
    const nextPath = categoryTree.joinPath(parent?.path, nextSlug);
    if (nextPath !== currentPath && all.some((category) => categoryTree.legacyPath(category) === nextPath)) return res.status(409).json({ code: 'conflict', message: 'A category with this slug already exists at this level.' });
    // Legacy products (no nested keys) reference categories by name only; a
    // rename or move would orphan them, so it stays blocked for them.
    const identityChanged = (update.name && update.name !== current.name) || nextPath !== currentPath;
    if (identityChanged) {
      const level = categoryTree.pathKeys(currentPath).length - 1;
      const byName = level === 0 ? { category: { $in: [current.name, current.slug] } } : level === 1 ? { subcategory: { $in: [current.name, current.slug] } } : { categoryPath: current.name };
      const legacyFilter = { $and: [{ $or: [{ categoryKeys: { $exists: false } }, { categoryKeys: { $size: 0 } }] }, byName] };
      if (await Product.exists(legacyFilter)) return res.status(409).json({ code: 'conflict', message: 'Category identity cannot change while legacy products reference it by name. Run the category backfill first.' });
    }
    await Category.updateOne({ _id: current._id }, { $set: { ...update, slug: nextSlug, parentId: parent ? parent._id : null } });
    const cascade = identityChanged ? await rebuildCategorySubtree(current._id, currentPath) : { categories: 0, products: 0 };
    invalidateCategoryCache();
    const saved = await Category.findById(current._id).lean();
    await audit(req, 'category_updated', true, { categoryId: String(current._id), fields: Object.keys(update).concat(moving ? ['parent'] : []), from: currentPath, to: categoryTree.legacyPath(saved), cascade });
    return res.json({ data: categoryView(saved), meta: { cascade } });
  } catch (error) { if (error.code === 11000) return res.status(409).json({ code: 'conflict', message: 'A category with this slug already exists at this level.' }); return next(error); }
});

router.delete('/categories/:id', requireSuperAdmin, async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Category not found.' });
    const category = await Category.findById(req.params.id).lean();
    if (!category) return res.status(404).json({ code: 'not_found', message: 'Category not found.' });
    const path = categoryTree.legacyPath(category);
    if (await Category.exists({ $or: [{ parentId: category._id }, { parentSlug: path }] })) return res.status(409).json({ code: 'conflict', message: 'Delete or move subcategories before deleting this category.' });
    const level = categoryTree.pathKeys(path).length - 1;
    const legacyByName = level === 0 ? [{ category: { $in: [category.name, category.slug] } }] : level === 1 ? [{ subcategory: { $in: [category.name, category.slug] } }] : [{ categoryPath: category.name }];
    if (await Product.exists({ $or: [{ categoryKeys: path }, ...legacyByName] })) return res.status(409).json({ code: 'conflict', message: 'This category is linked to products and cannot be deleted.' });
    await Category.deleteOne({ _id: category._id });
    invalidateCategoryCache();
    await audit(req, 'category_deleted', true, { categoryId: String(category._id), path });
    return res.status(204).send();
  } catch (error) { return next(error); }
});

router.put('/storefront/announcement', requireAdminPermission('settings.manage'), async (req, res, next) => {
  try {
    const enabled = req.body?.enabled;
    const message = typeof req.body?.message === 'string' ? req.body.message.trim() : '';
    if (typeof enabled !== 'boolean' || message.length < 1 || message.length > 180 || /[<>]/.test(message)) {
      return res.status(400).json({ code: 'validation_error', message: 'Announcement enabled state and plain-text message (1–180 characters) are required.' });
    }
    const setting = await StorefrontSetting.findOneAndUpdate(
      { key: SETTING_KEY },
      { $set: { announcementEnabled: enabled, announcementMessage: message } },
      { new: true, upsert: true, setDefaultsOnInsert: true, runValidators: true }
    ).lean();
    await audit(req, 'storefront_announcement_updated', true, { enabled, messageLength: message.length });
    return res.json({ data: publicAnnouncement(setting) });
  } catch (error) { return next(error); }
});

// ?list=perfume-launch → people who joined that list (first signup or later).
function newsletterListFilter(list) {
  const value = String(list || '').trim().toLowerCase();
  if (!value || value === 'all' || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(value)) return {};
  return { $or: [{ interests: value }, { source: value }] };
}

router.get('/newsletter/subscribers', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req);
    const status = ['pending', 'confirmed', 'unsubscribed'].includes(String(req.query.status)) ? String(req.query.status) : null;
    const search = String(req.query.search || '').trim().slice(0, 100);
    const filter = newsletterListFilter(req.query.list);
    if (status) filter.status = status;
    if (search) filter.email = { $regex: search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' };
    const [items, total] = await Promise.all([
      NewsletterSubscriber.find(filter).select('email status source interests consentAt confirmedAt unsubscribedAt createdAt').sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(),
      NewsletterSubscriber.countDocuments(filter),
    ]);
    return res.json({ data: items.map(item => ({ id: String(item._id), ...item })), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get('/newsletter/overview', requireAdminPermission('newsletter.read'), async (req, res, next) => {
  try {
    const [total, confirmed, pending, unsubscribed] = await Promise.all([
      NewsletterSubscriber.countDocuments(),
      NewsletterSubscriber.countDocuments({ status: 'confirmed' }),
      NewsletterSubscriber.countDocuments({ status: 'pending' }),
      NewsletterSubscriber.countDocuments({ status: 'unsubscribed' }),
    ]);
    return res.json({ data: { total, confirmed, pending, unsubscribed } });
  } catch (error) { return next(error); }
});

router.get('/newsletter/subscribers/export', requireAdminPermission('newsletter.export'), async (req, res, next) => {
  try {
    const filter = newsletterListFilter(req.query.list);
    if (['pending', 'confirmed', 'unsubscribed'].includes(String(req.query.status))) filter.status = String(req.query.status);
    const items = await NewsletterSubscriber.find(filter).select('email status source interests consentAt confirmedAt unsubscribedAt createdAt').sort({ createdAt: -1 }).lean();
    // Neutralise spreadsheet formulas (=, +, -, @) in exported cells.
    const csvValue = (value) => { const text = String(value || ''); return `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`; };
    const lines = ['email,status,source,lists,consentAt,confirmedAt,unsubscribedAt,createdAt', ...items.map(item => [item.email, item.status, item.source, (item.interests || []).join(' '), item.consentAt, item.confirmedAt, item.unsubscribedAt, item.createdAt].map(csvValue).join(','))];
    await audit(req, 'newsletter_exported', true, { count: items.length, list: req.query.list || 'all', status: filter.status || 'all' });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="newsletter-subscribers.csv"');
    return res.send(lines.join('\n'));
  } catch (error) { return next(error); }
});

// What a customer sees as sold out. Availability and supplier based items have
// no local quantity, so a stock of 0 says nothing about them.
const SOLD_OUT = { status: 'active', $or: [
  { inventoryMode: { $nin: ['AVAILABILITY_BASED', 'AVAILABILITY', 'SUPPLIER_BASED'] }, stock: { $lte: 0 } },
  { inventoryMode: { $in: ['AVAILABILITY_BASED', 'AVAILABILITY', 'SUPPLIER_BASED'] }, availabilityStatus: 'OUT_OF_STOCK' },
] };

router.get('/dashboard/overview', requireAdminPermission('dashboard.read'), async (req, res, next) => {
  try {
    const [customers, activeCustomers, products, activeProducts, outOfStock, orders, pendingOrders, completedOrders, cancelledOrders, gross, recentOrders, recentCustomers, collected, pendingPayments, sellers] = await Promise.all([
      User.countDocuments(), User.countDocuments({ status: { $ne: 'suspended' } }), Product.countDocuments(), Product.countDocuments({ $or: [{ status: 'active' }, { status: { $exists: false } }] }), Product.countDocuments(SOLD_OUT), Order.countDocuments(), Order.countDocuments({ statusIndex: 0 }), Order.countDocuments({ statusIndex: { $gte: 9 } }), Order.countDocuments({ statusIndex: -1 }), Order.aggregate([{ $match: { statusIndex: { $gte: 0 } } }, { $group: { _id: null, value: { $sum: '$total' } } }]), Order.find().sort({ createdAt: -1 }).limit(5).lean(), User.find().select('name email date status').sort({ date: -1 }).limit(5).lean(),
      Order.aggregate([{ $match: { statusIndex: { $gte: 0 }, paymentStatus: 'verified' } }, { $group: { _id: null, value: { $sum: '$total' } } }]), PaymentSubmission.countDocuments({ state: 'PENDING_VERIFICATION' }), Merchant.countDocuments({ kind: 'third_party', status: 'active' }),
    ]);
    return res.json({ data: { totalCustomers: customers, activeCustomers, totalSellers: sellers, totalProducts: products, activeProducts, outOfStockProducts: outOfStock, totalOrders: orders, pendingOrders, completedOrders, cancelledOrders, grossMerchandiseValue: gross[0]?.value || 0, confirmedCollectedRevenue: collected[0]?.value || 0, pendingManualPayments: pendingPayments, recentOrders: recentOrders.map(orderView), recentCustomers: recentCustomers.map((user) => ({ id: String(user._id), name: user.name, email: user.email, createdAt: user.date, status: user.status || 'active' })), topSellingProducts: [], revenueByMonth: [], orderCountByMonth: [] } });
  } catch (error) { return next(error); }
});

router.get('/dashboard/analytics', requireAdminPermission('dashboard.read'), async (req, res, next) => {
  try {
    const allowedRanges = new Set(['today', 'yesterday', '7d', '30d', '90d', 'month', 'year']);
    const range = allowedRanges.has(String(req.query.range)) ? String(req.query.range) : '30d';
    const { start, end } = reportRange(range);
    const dateFilter = { createdAt: { $gte: start, $lte: end } };
    const paidOrderFilter = { ...dateFilter, statusIndex: { $gte: 0 }, paymentStatus: 'verified' };
    const [orderTotals, revenueTotals, paymentTotals, statusCounts, dailySales, topProducts, newCustomers, totalCustomers, catalog] = await Promise.all([
      Order.aggregate([{ $match: dateFilter }, { $group: { _id: null, orders: { $sum: 1 }, gmv: { $sum: { $cond: [{ $gte: ['$statusIndex', 0] }, '$total', 0] } }, cancelled: { $sum: { $cond: [{ $lt: ['$statusIndex', 0] }, '$total', 0] } }, cancelledOrders: { $sum: { $cond: [{ $lt: ['$statusIndex', 0] }, 1, 0] } } } }]),
      Order.aggregate([{ $match: paidOrderFilter }, { $group: { _id: null, revenue: { $sum: '$total' }, orders: { $sum: 1 } } }]),
      Order.aggregate([{ $match: dateFilter }, { $group: { _id: '$paymentStatus', amount: { $sum: '$total' }, count: { $sum: 1 } } }]),
      Order.aggregate([{ $match: dateFilter }, { $group: { _id: '$statusIndex', count: { $sum: 1 }, amount: { $sum: '$total' } } }, { $sort: { _id: 1 } }]),
      Order.aggregate([{ $match: paidOrderFilter }, { $unwind: '$items' }, { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt', timezone: 'Asia/Karachi' } }, value: { $sum: { $multiply: ['$items.price', '$items.quantity'] } }, orders: { $addToSet: '$_id' } } }, { $project: { _id: 1, value: 1, orders: { $size: '$orders' } } }, { $sort: { _id: 1 } }]),
      Order.aggregate([{ $match: paidOrderFilter }, { $unwind: '$items' }, { $group: { _id: '$items.productId', name: { $first: '$items.name' }, quantity: { $sum: '$items.quantity' }, sales: { $sum: { $multiply: ['$items.price', '$items.quantity'] } } } }, { $sort: { sales: -1 } }, { $limit: 10 }]),
      User.countDocuments({ date: { $gte: start, $lte: end } }),
      User.countDocuments({}),
      Promise.all([Product.countDocuments(), Product.countDocuments({ status: 'active' }), Product.countDocuments({ status: 'draft' }), Product.countDocuments({ status: 'archived' }), Product.countDocuments({ productType: 'DIGITAL' }), Product.countDocuments({ productType: { $ne: 'DIGITAL' }, stock: { $lte: 0 }, inventoryMode: 'NUMERIC' })]),
    ]);
    const payments = Object.fromEntries(paymentTotals.map(item => [item._id || 'unknown', { amount: item.amount, count: item.count }]));
    const statusLabels = { '-1': 'cancelled', '0': 'pending', '1': 'processing', '2': 'shipped', '9': 'delivered', '10': 'delivered' };
    const totals = orderTotals[0] || { orders: 0, gmv: 0, cancelled: 0 };
    const paid = revenueTotals[0] || { revenue: 0, orders: 0 };
    return res.json({ data: { range, start, end, timezone: 'Asia/Karachi', orderTotals: { ...totals, revenue: paid.revenue || 0, paidOrders: paid.orders || 0, completed: statusCounts.filter((item) => Number(item._id) >= 9).reduce((sum, item) => sum + item.count, 0), pending: statusCounts.filter((item) => Number(item._id) === 0).reduce((sum, item) => sum + item.count, 0), cancelledOrders: totals.cancelledOrders || 0 }, payments, statusCounts: statusCounts.map(item => ({ status: statusLabels[String(item._id)] || `status_${item._id}`, count: item.count, amount: item.amount })), dailySales: dailySales.map(item => ({ label: item._id, value: item.value, orders: item.orders })), topProducts: topProducts.map(item => ({ id: String(item._id), name: item.name, quantity: item.quantity, sales: item.sales })), newCustomers, totalCustomers: totalCustomers || 0, catalog: { total: catalog[0] || 0, published: catalog[1] || 0, drafts: catalog[2] || 0, archived: catalog[3] || 0, digital: catalog[4] || 0, numericOutOfStock: catalog[5] || 0 }, limitations: ['Visitors, sessions, conversion rate, refunds, supplier returns, commissions and profit are unavailable because their underlying tracking/accounting records are not implemented.', 'Revenue includes only orders with paymentStatus=verified; GMV excludes cancelled orders but includes orders pending payment.'] } });
  } catch (error) { return next(error); }
});

router.get('/products', requireAdminPermission('products.read'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req);
    const and = [];
    // Marketplace: this page manages the Official Store's own catalogue.
    // Seller products are reviewed in Marketplace → Product approval
    // (?merchant=all lists everything, ?merchant=<id> one seller).
    const merchantScope = String(req.query.merchant || 'official');
    if (merchantScope !== 'all') {
      const official = await getOfficialMerchantId();
      if (merchantScope === 'official' || !mongoose.Types.ObjectId.isValid(merchantScope)) and.push({ $or: [{ merchantId: { $exists: false } }, { merchantId: null }, ...(official ? [{ merchantId: official }] : [])] });
      else and.push({ merchantId: new mongoose.Types.ObjectId(merchantScope) });
    }
    const search = String(req.query.search || '').trim().slice(0, 80);
    if (search) {
      const safeSearch = escapeRegex(search);
      and.push({ $or: [{ name: { $regex: safeSearch, $options: 'i' } }, { sku: { $regex: safeSearch.slice(0, 40), $options: 'i' } }] });
    }
    const category = String(req.query.category || '').trim().toLowerCase();
    const subcategory = String(req.query.subcategory || '').trim().toLowerCase();
    if (category === 'uncategorised' || category === 'uncategorized') and.push(uncategorisedFilter());
    else if (category && category !== 'all') {
      const parent = await Category.findOne({ slug: category, parentSlug: null }).lean();
      const values = parent ? [parent.name, parent.slug] : [category];
      and.push({ $or: [categoryValuesFilter('category', values), categoryValuesFilter('categoryPath.0', values)] });
    }
    if (subcategory && subcategory !== 'all') {
      const child = await Category.findOne({ slug: subcategory }).lean();
      const values = child ? [child.name, child.slug] : [subcategory];
      and.push({ $or: [categoryValuesFilter('subcategory', values), categoryValuesFilter('categoryPath.1', values)] });
    }
    if (req.query.status && req.query.status !== 'all' && PRODUCT_STATUSES.has(String(req.query.status))) and.push({ status: String(req.query.status) });
    const filter = and.length ? { $and: and } : {};
    let sort = String(req.query.sort || '');
    if (sort === 'inventory') sort = 'stock';
    if (sort === '-inventory') sort = '-stock';
    const [items, total, filters] = await Promise.all([
      Product.find(filter).sort(sortQuery(sort, new Set(['name', 'category', 'price', 'stock', 'createdAt']))).skip(skip).limit(pageSize).lean(),
      Product.countDocuments(filter),
      productFilterOptions(),
    ]);
    return res.json({ data: items.map(productView), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize), filters } });
  } catch (error) { return next(error); }
});

// ---------------------------------------------------------------------------
// Supplier catalog import and pricing approval
// ---------------------------------------------------------------------------

router.post('/product-imports/preview', express.text({ type: ['text/csv', 'text/plain', 'application/octet-stream'], limit: '10mb' }), requireAdminPermission('products.import'), async (req, res, next) => {
  try {
    const requestedFormat = String(req.headers['x-import-format'] || '').toLowerCase();
    let categories = ['woocommerce', 'artomall'].includes(requestedFormat) ? await Category.find({ active: true }).lean() : [];
    let availableCategories = categories;
    let built = buildEntries(req.body, { format: requestedFormat, categories: availableCategories });
    if (built.format === 'woocommerce' && requestedFormat !== 'woocommerce') {
      categories = await Category.find({ active: true }).lean();
      availableCategories = categories;
      built = buildEntries(req.body, { format: 'woocommerce', categories: availableCategories });
    }
    const { rows, entries } = built;
    const keys = entries.map((entry) => entry.supplierKey);
    const skus = entries.map((entry) => entry.item.supplierSKU).filter(Boolean).map((sku) => String(sku).toUpperCase());
    const existing = await Product.find({ $or: [{ supplierKey: { $in: keys } }, { sku: { $in: skus } }] }).select('supplierKey sku').lean();
    const existingKeys = new Set(existing.map((item) => item.supplierKey));
    const existingSkus = new Set(existing.map((item) => String(item.sku || '').toUpperCase()).filter(Boolean));
    const skuCounts = new Map();
    for (const sku of skus) skuCounts.set(sku, (skuCounts.get(sku) || 0) + 1);
    const duplicateSkus = new Set([...skuCounts.entries()].filter(([, count]) => count > 1).map(([sku]) => sku));
    const duplicateKeys = new Set(entries.map((entry) => entry.supplierKey).filter((key, index, list) => list.indexOf(key) !== index));
    for (const entry of entries) {
      if (built.format === 'woocommerce') entry.preview = wooPreview(entry, existingKeys, existingSkus, duplicateSkus);
      if (built.format === 'artomall') entry.preview = artoPreview(entry, existingKeys, existingSkus, duplicateKeys);
    }
    const valid = entries.filter((entry) => entry.preview.validation === 'valid');
    const summary = {
      rows: rows.length, uniqueProducts: entries.length,
      imageRows: entries.reduce((sum, entry) => sum + entry.item.images.length, 0),
      newProducts: valid.filter((entry) => !existingKeys.has(entry.supplierKey) && !existingSkus.has(String(entry.item.supplierSKU || '').toUpperCase())).length,
      existingProducts: existingKeys.size, skippedProducts: 0, failedProducts: 0,
      invalidRows: entries.length - valid.length,
      missingPrices: entries.filter((entry) => entry.item.sourcePrice === null).length,
      missingImages: entries.filter((entry) => entry.item.images.length === 0).length,
      duplicateSkus: duplicateSkus.size + (built.format === 'artomall' ? duplicateKeys.size : 0),
      selectedProducts: valid.filter((entry) => !entry.preview.duplicate).length,
    };
    const stagedBytes = Buffer.byteLength(JSON.stringify(entries), 'utf8');
    if (stagedBytes > 12 * 1024 * 1024) return res.status(400).json({ code: 'validation_error', message: 'CSV preview is too large to stage securely. Split the file into smaller imports.' });
    const preview = await CatalogImport.create({ supplier: SUPPLIER, filename: safeFilename(req.headers['x-source-filename']), uploadedBy: req.admin._id, status: 'PREVIEWED', previewExpiresAt: new Date(Date.now() + 30 * 60 * 1000), summary, stagedProducts: entries });
    return res.json({ data: { id: String(preview._id), expiresAt: preview.previewExpiresAt, supplier: SUPPLIER, format: built.format || 'shopify', filename: preview.filename, summary, categoryOptions: availableCategories.filter((category) => category.active !== false).map((category) => ({ name: category.name, slug: category.slug, parentSlug: category.parentSlug || null })), products: entries.slice(0, 1000).map((entry) => entry.preview) } });
  } catch (error) { return res.status(400).json({ code: 'validation_error', message: error.message || 'The CSV could not be validated.' }); }
});

router.get('/product-imports/image-audit', requireAdminPermission('products.import'), async (req, res, next) => {
  try { return res.json({ data: await auditExternalProductImages(Product) }); } catch (error) { return next(error); }
});

router.post('/product-imports/confirm', requireAdminPermission('products.import'), async (req, res, next) => {
  try {
    const importId = String(req.body?.importId || '');
    if (!mongoose.Types.ObjectId.isValid(importId) || req.body?.confirm !== true) return res.status(400).json({ code: 'validation_error', message: 'A valid preview and explicit confirmation are required.' });
    const history = await CatalogImport.findOne({ _id: importId, status: 'PREVIEWED' }).select('+stagedProducts');
    if (!history) return res.status(404).json({ code: 'not_found', message: 'Import preview not found or already completed.' });
    if (history.previewExpiresAt <= new Date()) return res.status(409).json({ code: 'conflict', message: 'Import preview expired. Upload the CSV again to create a fresh preview.' });
    if (String(history.uploadedBy) !== String(req.admin._id) && req.admin.role !== 'super_admin') return res.status(403).json({ code: 'forbidden', message: 'Only the uploading administrator or a Super Admin can confirm this import.' });
    const mode = ['new_only', 'update_existing', 'skip_existing'].includes(String(req.body?.mode)) ? String(req.body.mode) : 'new_only';
    const stagedEntries = history.stagedProducts;
    const requestedProducts = Array.isArray(req.body?.products) ? req.body.products : null;
    if (requestedProducts && requestedProducts.length === 0) return res.status(400).json({ code: 'validation_error', message: 'Select at least one product to import.' });
    let entries = requestedProducts
      ? stagedEntries.filter((entry) => requestedProducts.some((product) => String(product.supplierKey) === String(entry.supplierKey)))
      : stagedEntries;
    if (requestedProducts) {
      entries = entries.map((entry) => {
        const submitted = requestedProducts.find((product) => String(product.supplierKey) === String(entry.supplierKey));
        const images = Array.isArray(submitted?.images) ? [...new Set(submitted.images.map(String).filter((image) => /^https?:\/\//i.test(image)).slice(0, 30))] : entry.item.images;
        const hasSourcePrice = submitted && Object.prototype.hasOwnProperty.call(submitted, 'sourcePrice');
        const sourcePrice = hasSourcePrice && submitted.sourcePrice !== null && submitted.sourcePrice !== '' ? Number(submitted.sourcePrice) : null;
        const sellingPrice = submitted?.sellingPrice === null || submitted?.sellingPrice === '' || submitted?.sellingPrice === undefined ? null : Number(submitted.sellingPrice);
        const sku = String(submitted?.sku || submitted?.supplierSKU || entry.item.supplierSKU || '').trim().toUpperCase();
        const category = { parent: String(submitted?.category || '').trim(), child: String(submitted?.subcategory || '').trim(), matched: false, source: entry.category.source || entry.item.sourceCategories || '' };
        const savedSourcePrice = hasSourcePrice ? (Number.isFinite(sourcePrice) && sourcePrice >= 0 ? sourcePrice : null) : entry.item.sourcePrice;
        return { ...entry, item: { ...entry.item, title: submitted?.name === undefined ? entry.item.title : String(submitted.name).trim(), slug: submitted?.slug === undefined ? entry.item.slug : String(submitted.slug).trim(), brand: submitted?.brand === undefined ? entry.item.brand : String(submitted.brand).slice(0, 120), supplierSKU: sku, description: submitted?.descriptionHtml === undefined ? entry.item.description : String(submitted.descriptionHtml).slice(0, 10000), shortDescription: submitted?.shortDescription === undefined ? entry.item.shortDescription : String(submitted.shortDescription).slice(0, 300), features: Array.isArray(submitted?.features) ? submitted.features.map(String).slice(0, 100) : entry.item.features, specifications: Array.isArray(submitted?.specifications) ? submitted.specifications.map(String).slice(0, 100) : entry.item.specifications, images, sourcePrice: savedSourcePrice, sellingPrice: Number.isFinite(sellingPrice) && sellingPrice > 0 ? sellingPrice : null, sourceInStock: submitted?.stockAvailable === undefined ? entry.item.sourceInStock : submitted.stockAvailable === true, tags: Array.isArray(submitted?.tags) ? submitted.tags.map(String).slice(0, 50) : entry.item.tags, sourceParent: submitted?.parent === undefined ? entry.item.sourceParent : String(submitted.parent).slice(0, 160), sourceUrl: submitted?.productUrl === undefined ? entry.item.sourceUrl : String(submitted.productUrl).slice(0, 500) }, category, preview: { ...entry.preview, ...submitted, sku, supplierSKU: sku, images, image: images[0] || null, imageCount: images.length, sourcePrice: savedSourcePrice, sellingPrice: Number.isFinite(sellingPrice) && sellingPrice > 0 ? sellingPrice : null, category: category.parent, subcategory: category.child } };
      });
      const duplicateSkuSet = new Set(entries.map((entry) => entry.item.supplierSKU).filter(Boolean).filter((sku, index, list) => list.indexOf(sku) !== index));
      if (duplicateSkuSet.size) return res.status(400).json({ code: 'validation_error', message: 'Selected products contain duplicate SKUs.', duplicateSkus: [...duplicateSkuSet] });
    }
    const rows = history.summary.rows;
    const keys = entries.map((entry) => entry.supplierKey);
    const skus = entries.map((entry) => entry.item.supplierSKU).filter(Boolean).map((sku) => String(sku).toUpperCase());
    const existing = await Product.find({ $or: [{ supplierKey: { $in: keys } }, { sku: { $in: skus } }] }).select('supplierKey sku').lean();
    const existingKeys = new Set(existing.map((item) => item.supplierKey));
    const existingSkus = new Set(existing.map((item) => String(item.sku || '').toUpperCase()).filter(Boolean));
    let imported = 0; let skipped = 0; let failed = 0; const errors = [];
    const categoryCache = new Set();
    for (const entry of entries) {
      if (!entry.item.title || entry.item.title.length > 120 || !entry.item.images.length || entry.item.images.some((image) => !/^https?:\/\//i.test(image)) || entry.item.sourcePrice === null || (entry.format !== 'artomall' && !entry.item.supplierSKU)) { skipped += 1; continue; }
      if ((existingKeys.has(entry.supplierKey) && mode !== 'update_existing') || (existingSkus.has(String(entry.item.supplierSKU).toUpperCase()) && !existingKeys.has(entry.supplierKey))) { skipped += 1; continue; }
      try {
        if (entry.format === 'woocommerce' || entry.format === 'artomall') {
          const categoryPair = await validateProductCategoryPair(entry.category.parent, entry.category.child);
          if (categoryPair.error) throw new Error(`Category mapping is invalid: ${categoryPair.error}`);
          entry.category = { ...entry.category, parent: categoryPair.category, child: categoryPair.subcategory, matched: true };
        }
        const document = makeProductDocument(entry);
        if (entry.format === 'woocommerce' || entry.format === 'artomall') {
          const supplier = entry.format === 'artomall' ? 'artomall' : 'yourmart';
          const media = await ingestSupplierImages(entry.item.images, { supplier });
          document.image = media[0].mediaPath;
          document.images = media.map((item) => item.mediaPath);
          document.supplierImageSources = media.map((item) => ({ url: item.url, mediaPath: item.mediaPath }));
        }
        const parentSlug = entry.category.parent.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const childSlug = entry.category.child.toLowerCase().replace(/[^a-z0-9]+/g, '-');
        if (!['woocommerce', 'artomall'].includes(entry.format) && !categoryCache.has(parentSlug)) {
          await Category.findOneAndUpdate({ slug: parentSlug, parentSlug: null }, { $setOnInsert: { name: entry.category.parent, slug: parentSlug, parentSlug: null, active: true } }, { upsert: true, setDefaultsOnInsert: true });
          categoryCache.add(parentSlug);
        }
        if (!['woocommerce', 'artomall'].includes(entry.format) && entry.category.child && !categoryCache.has(`${parentSlug}/${childSlug}`)) {
          await Category.findOneAndUpdate({ slug: childSlug, parentSlug }, { $setOnInsert: { name: entry.category.child, slug: childSlug, parentSlug, active: true } }, { upsert: true, setDefaultsOnInsert: true });
          categoryCache.add(`${parentSlug}/${childSlug}`);
        }
        const { status, pricingStatus, price, confirmedSupplierCost, operationalCostEstimate, sellingPrice, targetProfit, estimatedNetProfit, draftSellingPrice, lastPriceReviewAt, ...sourceRefreshable } = document;
        const update = mode === 'update_existing'
          ? { $set: sourceRefreshable }
          : { $set: sourceRefreshable, $setOnInsert: { status, pricingStatus, price, confirmedSupplierCost, operationalCostEstimate, sellingPrice, targetProfit, estimatedNetProfit, draftSellingPrice, lastPriceReviewAt } };
        await Product.findOneAndUpdate({ supplierKey: entry.supplierKey }, update, { upsert: true, new: true, setDefaultsOnInsert: true, runValidators: true });
        imported += 1;
      } catch (error) { failed += 1; errors.push({ supplierKey: entry.supplierKey, message: error.message }); }
    }
    const completed = await CatalogImport.findByIdAndUpdate(history._id, { $set: { status: failed ? 'FAILED' : 'COMPLETED', mode, confirmedAt: new Date(), summary: { rows, uniqueProducts: entries.length, imageRows: entries.reduce((sum, entry) => sum + entry.item.images.length, 0), newProducts: imported, existingProducts: existingKeys.size, skippedProducts: skipped, failedProducts: failed, invalidRows: entries.filter((entry) => entry.preview.validation !== 'valid').length, missingPrices: entries.filter((entry) => entry.item.sourcePrice === null).length, missingImages: entries.filter((entry) => entry.item.images.length === 0).length, selectedProducts: entries.length }, errors: errors.slice(0, 100), stagedProducts: [] } }, { new: true });
    await audit(req, 'supplier_catalog_imported', failed === 0, { importId: String(completed._id), supplier: SUPPLIER, imported, skipped, failed, mode });
    return res.status(201).json({ data: { id: String(completed._id), imported, skipped, failed, status: completed.status, errors: errors.slice(0, 20) } });
  } catch (error) { return res.status(400).json({ code: 'validation_error', message: error.message }); }
});

router.get('/product-imports', requireAdminPermission('products.import'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req);
    const [items, total] = await Promise.all([CatalogImport.find().sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), CatalogImport.countDocuments()]);
    return res.json({ data: items.map((item) => ({ id: String(item._id), supplier: item.supplier, filename: item.filename, uploadedBy: String(item.uploadedBy), status: item.status, mode: item.mode, summary: item.summary, createdAt: item.createdAt })), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get('/pricing/products', requireAdminPermission('products.pricing.read'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req); const filter = {};
    if (req.query.pricingStatus && ['REVIEW_REQUIRED', 'APPROVED', 'MANUAL_OVERRIDE'].includes(String(req.query.pricingStatus))) filter.pricingStatus = String(req.query.pricingStatus);
    if (req.query.supplier) filter.supplierName = String(req.query.supplier).slice(0, 80);
    const search = escapeRegex(String(req.query.search || '').trim().slice(0, 80));
    if (search) filter.$or = [{ name: { $regex: search, $options: 'i' } }, { supplierSKU: { $regex: search, $options: 'i' } }, { supplierKey: { $regex: search, $options: 'i' } }];
    const [items, total] = await Promise.all([Product.find(filter).sort({ updatedAt: -1 }).skip(skip).limit(pageSize).lean(), Product.countDocuments(filter)]);
    return res.json({ data: items.map(pricingView), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.patch('/pricing/products/:id', requireAdminPermission('products.pricing.manage'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const product = await Product.findById(req.params.id); if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const body = req.body || {}; const mode = ['fixed_profit', 'percentage_markup', 'manual'].includes(body.mode) ? body.mode : null;
    if (!mode) return res.status(400).json({ code: 'validation_error', message: 'A valid pricing mode is required.' });
    const cost = pricingNumber(body.confirmedSupplierCost); const operations = pricingNumber(body.operationalCostEstimate); const targetProfit = pricingNumber(body.targetProfit); const markupPercent = pricingNumber(body.markupPercent); const manualPrice = pricingNumber(body.sellingPrice, 'sellingPrice', { nullable: false });
    if (cost === undefined || Number.isNaN(cost) || operations === undefined || Number.isNaN(operations)) return res.status(400).json({ code: 'validation_error', message: 'Supplier cost and operational cost must be valid non-negative numbers.' });
    let sellingPrice = manualPrice; let profit = null;
    if (mode === 'fixed_profit') { if (cost === null || targetProfit === null || Number.isNaN(targetProfit)) return res.status(400).json({ code: 'validation_error', message: 'Confirmed supplier cost and target profit are required.' }); sellingPrice = cost + (operations || 0) + targetProfit; profit = targetProfit; }
    if (mode === 'percentage_markup') { if (cost === null || markupPercent === null || Number.isNaN(markupPercent)) return res.status(400).json({ code: 'validation_error', message: 'Confirmed supplier cost and markup percentage are required.' }); sellingPrice = (cost + (operations || 0)) * (1 + markupPercent / 100); profit = sellingPrice - cost - (operations || 0); }
    if (!Number.isFinite(sellingPrice) || sellingPrice <= 0) return res.status(400).json({ code: 'validation_error', message: 'Selling price must be greater than zero.' });
    const updated = await Product.findByIdAndUpdate(req.params.id, { $set: { confirmedSupplierCost: cost, operationalCostEstimate: operations, targetProfit: targetProfit ?? null, sellingPrice: Math.round(sellingPrice * 100) / 100, estimatedNetProfit: profit === null ? null : Math.round(profit * 100) / 100, price: Math.round(sellingPrice * 100) / 100, pricingStatus: mode === 'manual' ? 'MANUAL_OVERRIDE' : 'REVIEW_REQUIRED', lastPriceReviewAt: new Date(), updatedAt: new Date() } }, { new: true, runValidators: true }).lean();
    await audit(req, 'product_pricing_updated', true, { productId: req.params.id, mode, pricingStatus: updated.pricingStatus });
    return res.json({ data: pricingView(updated) });
  } catch (error) { return next(error); }
});

router.post('/pricing/approve', requireAdminPermission('products.pricing.manage'), async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    if (req.body?.confirm !== true || ids.length === 0 || ids.length > 500 || ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) return res.status(400).json({ code: 'validation_error', message: 'Explicit confirmation and up to 500 valid product IDs are required.' });
    const products = await Product.find({ _id: { $in: ids } }).select('sellingPrice confirmedSupplierCost pricingStatus').lean();
    const eligible = products.filter((product) => Number(product.sellingPrice) > 0 && (product.pricingStatus === 'MANUAL_OVERRIDE' || Number.isFinite(product.confirmedSupplierCost)));
    if (eligible.length !== ids.length) return res.status(409).json({ code: 'conflict', message: 'Every selected product needs a valid selling price and confirmed supplier cost, unless manually overridden.', eligible: eligible.map((product) => String(product._id)) });
    await Product.updateMany({ _id: { $in: ids } }, { $set: { pricingStatus: 'APPROVED', lastPriceReviewAt: new Date(), updatedAt: new Date() } });
    await audit(req, 'products_pricing_approved', true, { count: ids.length, productIds: ids });
    return res.json({ data: { approved: ids.length } });
  } catch (error) { return next(error); }
});

router.post('/pricing/publish', requireAdminPermission('products.publish'), async (req, res, next) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? [...new Set(req.body.ids.map(String))] : [];
    if (req.body?.confirm !== true || ids.length === 0 || ids.length > 500 || ids.some((id) => !mongoose.Types.ObjectId.isValid(id))) return res.status(400).json({ code: 'validation_error', message: 'Explicit confirmation and up to 500 valid product IDs are required.' });
    const candidates = await Product.find({ _id: { $in: ids } }).select('name category image sellingPrice pricingStatus status').lean();
    const eligible = candidates.filter((product) => Number(product.sellingPrice) > 0 && product.name && product.category && product.image && ['APPROVED', 'MANUAL_OVERRIDE'].includes(product.pricingStatus));
    if (eligible.length !== ids.length) return res.status(409).json({ code: 'conflict', message: 'Only products with approved pricing and complete public information can be published.', eligible: eligible.map((product) => String(product._id)) });
    await Product.updateMany({ _id: { $in: ids } }, [{ $set: { status: 'active', price: '$sellingPrice', updatedAt: new Date() } }], { updatePipeline: true });
    await audit(req, 'products_published', true, { count: ids.length, productIds: ids });
    return res.json({ data: { published: ids.length } });
  } catch (error) { return next(error); }
});

router.get('/products/:id', requireAdminPermission('products.read'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const product = await Product.findById(req.params.id).lean(); return product ? res.json({ data: productView(product) }) : res.status(404).json({ code: 'not_found', message: 'Product not found.' });
  } catch (error) { return next(error); }
});

router.post('/products', requireAdminPermission('products.create'), async (req, res, next) => {
  try {
    const body = req.body || {}; const flexibleError = validateFlexibleFields(body); if (flexibleError) return res.status(400).json({ code: 'validation_error', message: flexibleError });
    if (body.compareAtPrice !== undefined && body.compareAtPrice !== null && body.compareAtPrice !== '' && (!Number.isFinite(Number(body.compareAtPrice)) || Number(body.compareAtPrice) < 0)) return res.status(400).json({ code: 'validation_error', message: 'Original retail price cannot be negative.' });
    const name = String(body.name || '').trim(); const category = String(body.category || '').trim(); const subcategory = String(body.subcategory || '').trim(); const price = Number(body.price); const stock = Number(body.inventory ?? body.stock ?? 0); const status = body.status || 'draft'; const inventoryMode = ['AVAILABILITY_BASED', 'SUPPLIER_BASED'].includes(body.inventoryMode) ? body.inventoryMode : 'NUMERIC'; const availabilityStatus = inventoryMode === 'SUPPLIER_BASED' ? (body.availabilityStatus === 'OUT_OF_STOCK' ? 'OUT_OF_STOCK' : 'AVAILABLE_TO_ORDER') : (body.availabilityStatus === 'IN_STOCK' ? 'IN_STOCK' : 'OUT_OF_STOCK');
    const variantError = validateVariants(body.variantAttributes, body.variants); if (variantError) return res.status(400).json({ code: 'validation_error', message: variantError });
    if (name.length < 2 || name.length > 120 || (!category && !body.categoryId) || !Number.isFinite(price) || price <= 0 || (inventoryMode === 'NUMERIC' && (!Number.isInteger(stock) || stock < 0)) || !PRODUCT_STATUSES.has(status) || !validImageValue(String(body.image || '').trim())) return res.status(400).json({ code: 'validation_error', message: 'Invalid product fields or image.' });
    const categoryPair = await validateProductCategoryPair(category, subcategory, { categoryId: body.categoryId }); if (categoryPair.error) return res.status(400).json({ code: 'validation_error', message: categoryPair.error });
    // New products belong to the Official Store (model default) unless an
    // authorised admin explicitly picks an active marketplace seller.
    let merchantFields = {};
    if (body.merchantId) {
      if (!mongoose.Types.ObjectId.isValid(body.merchantId)) return res.status(400).json({ code: 'validation_error', message: 'Invalid merchant.' });
      const merchant = await Merchant.findById(body.merchantId).lean();
      if (!merchant) return res.status(400).json({ code: 'validation_error', message: 'Merchant not found.' });
      if (merchant.kind === 'third_party') {
        if (!hasAdminPermission(req.admin, 'marketplace.products.review')) return res.status(403).json({ code: 'admin_forbidden', message: 'Marketplace product permission is required to list products for a seller.' });
        if (merchant.status !== 'active') return res.status(409).json({ code: 'conflict', message: 'That seller is not active.' });
        merchantFields = { merchantId: merchant._id, storeName: merchant.displayName, approvalStatus: status === 'active' ? 'published' : 'draft' };
      } else merchantFields = { merchantId: merchant._id };
    }
    const image = await storeImageValue(body.image);
    // The code the admin list shows is saved, so the storefront, orders and the
    // admin panel all use the same one.
    const productId = new mongoose.Types.ObjectId();
    const sku = String(body.sku || '').trim().toUpperCase() || `FXH-${String(productId).slice(-8).toUpperCase()}`;
    const product = await Product.create({ _id: productId, ...merchantFields, name, description: String(body.description || '').trim(), category: categoryPair.category, subcategory: categoryPair.subcategory, categoryPath: categoryPair.categoryPath, categoryId: categoryPair.categoryId, categoryKeys: categoryPair.categoryKeys, price, stock: inventoryMode === 'NUMERIC' ? stock : 0, inventoryMode, availabilityStatus, status, productType: body.productType || 'PHYSICAL', sku, image, images: image ? [image] : [], brand: body.brand ? String(body.brand).trim() : undefined, variantsEnabled: body.variantsEnabled === true, variantAttributes: body.variantAttributes || [], variants: body.variants || [], specifications: body.specifications || [], attributes: body.attributes || [], physicalConfiguration: body.productType === 'DIGITAL' ? undefined : (body.physicalConfiguration || undefined), digitalConfiguration: body.productType === 'DIGITAL' ? (body.digitalConfiguration || {}) : undefined, seo: body.seo || undefined });
    if (Object.prototype.hasOwnProperty.call(body, 'compareAtPrice')) { const compareAtPrice = body.compareAtPrice === '' || body.compareAtPrice === null || body.compareAtPrice === undefined ? null : Number(body.compareAtPrice); if (compareAtPrice !== null && (!Number.isFinite(compareAtPrice) || compareAtPrice < 0)) return res.status(400).json({ code: 'validation_error', message: 'Original retail price cannot be negative.' }); product.compareAtPrice = compareAtPrice; await Product.updateOne({ _id: product._id }, { $set: { compareAtPrice } }); }
    await audit(req, 'product_created', true, { productId: String(product._id) }); return res.status(201).json({ data: productView(product) });
  } catch (error) { if (error instanceof CampaignImageError) return res.status(error.status).json({ code: 'validation_error', message: error.message }); if (error.code === 11000) return res.status(409).json({ code: 'conflict', message: 'A product with that name or SKU already exists.' }); return next(error); }
});

router.patch('/products/:id', requireAdminPermission('products.update'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const flexibleError = validateFlexibleFields(req.body || {}); if (flexibleError) return res.status(400).json({ code: 'validation_error', message: flexibleError });
    const allowed = ['name', 'description', 'category', 'subcategory', 'categoryId', 'price', 'compareAtPrice', 'sku', 'image', 'brand', 'featured', 'status', 'inventoryMode', 'availabilityStatus', 'variantsEnabled', 'variantAttributes', 'variants', 'productType', 'specifications', 'attributes', 'physicalConfiguration', 'digitalConfiguration', 'seo']; const update = {};
    for (const key of allowed) if (Object.prototype.hasOwnProperty.call(req.body || {}, key)) update[key] = req.body[key];
    if (update.productType === 'DIGITAL') delete update.physicalConfiguration;
    if (update.productType === 'PHYSICAL') delete update.digitalConfiguration;
    if (Object.prototype.hasOwnProperty.call(update, 'variantAttributes') || Object.prototype.hasOwnProperty.call(update, 'variants')) { const variantError = validateVariants(update.variantAttributes || [], update.variants || []); if (variantError) return res.status(400).json({ code: 'validation_error', message: variantError }); }
    if (Object.prototype.hasOwnProperty.call(req.body || {}, 'inventory')) update.stock = Number(req.body.inventory); if (Object.prototype.hasOwnProperty.call(update, 'inventoryMode') && !['NUMERIC', 'AVAILABILITY_BASED', 'SUPPLIER_BASED'].includes(update.inventoryMode)) return res.status(400).json({ code: 'validation_error', message: 'Invalid inventory mode.' }); if (Object.prototype.hasOwnProperty.call(update, 'availabilityStatus') && !['IN_STOCK', 'OUT_OF_STOCK', 'AVAILABLE_TO_ORDER'].includes(update.availabilityStatus)) return res.status(400).json({ code: 'validation_error', message: 'Invalid availability status.' }); if (Object.prototype.hasOwnProperty.call(update, 'price')) update.price = Number(update.price); if (Object.prototype.hasOwnProperty.call(update, 'image') && !validImageValue(String(update.image || '').trim())) return res.status(400).json({ code: 'validation_error', message: 'Invalid product image.' }); if (Object.prototype.hasOwnProperty.call(update, 'stock') && (!Number.isInteger(update.stock) || update.stock < 0)) return res.status(400).json({ code: 'validation_error', message: 'Inventory cannot be negative.' }); if (update.inventoryMode === 'AVAILABILITY_BASED' || update.inventoryMode === 'SUPPLIER_BASED') update.stock = 0; if (update.inventoryMode === 'SUPPLIER_BASED' && update.availabilityStatus !== 'OUT_OF_STOCK') update.availabilityStatus = 'AVAILABLE_TO_ORDER'; update.updatedAt = new Date();
    const current = await Product.findById(req.params.id).select('supplierName pricingStatus sellingPrice category subcategory categoryKeys merchantId approvalStatus image images').lean(); if (!current) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    if (current.approvalStatus && Object.prototype.hasOwnProperty.call(update, 'status')) return res.status(409).json({ code: 'marketplace_product', message: 'This is a marketplace seller product. Publish, suspend or archive it from Marketplace → Product approval.' });
    if (['category', 'subcategory', 'categoryId'].some((key) => Object.prototype.hasOwnProperty.call(update, key))) { const categoryPair = await validateProductCategoryPair(update.category || current.category, Object.prototype.hasOwnProperty.call(update, 'subcategory') ? update.subcategory : current.subcategory, { categoryId: update.categoryId || undefined, current }); if (categoryPair.error) return res.status(400).json({ code: 'validation_error', message: categoryPair.error }); Object.assign(update, { category: categoryPair.category, subcategory: categoryPair.subcategory, categoryPath: categoryPair.categoryPath, categoryId: categoryPair.categoryId, categoryKeys: categoryPair.categoryKeys }); }
    if (update.status === 'active' && current.supplierName === 'YOURMART' && !['APPROVED', 'MANUAL_OVERRIDE'].includes(current.pricingStatus) && !['APPROVED', 'MANUAL_OVERRIDE'].includes(req.body?.pricingStatus)) return res.status(409).json({ code: 'pricing_review_required', message: 'Supplier products require approved pricing before publication.' });
    if (Object.prototype.hasOwnProperty.call(update, 'image')) {
      update.image = await storeImageValue(update.image);
      if (update.image === String(current.image || '').trim()) delete update.image;
      else { update.images = galleryWithMain(current, update.image); update.image = update.images[0] || ''; }
    }
    const updateOperation = { $set: update };
    if (req.body?.productType === 'DIGITAL') updateOperation.$unset = { physicalConfiguration: 1 };
    if (req.body?.productType === 'PHYSICAL') updateOperation.$unset = { digitalConfiguration: 1 };
    const product = await Product.findByIdAndUpdate(req.params.id, updateOperation, { new: true, runValidators: true }).lean();
    await audit(req, 'product_updated', true, { productId: req.params.id, fields: Object.keys(update) }); return res.json({ data: productView(product) });
  } catch (error) { if (error instanceof CampaignImageError) return res.status(error.status).json({ code: 'validation_error', message: error.message }); if (error.code === 11000) return res.status(409).json({ code: 'conflict', message: 'A product with that name or SKU already exists.' }); return next(error); }
});

router.delete('/products/:id', requireAdminPermission('products.delete'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    if (await Order.exists({ 'items.productId': req.params.id })) return res.status(409).json({ code: 'conflict', message: 'Products referenced by orders cannot be deleted; archive them instead.' });
    const deleted = await Product.findByIdAndDelete(req.params.id); if (!deleted) return res.status(404).json({ code: 'not_found', message: 'Product not found.' }); await audit(req, 'product_deleted', true, { productId: req.params.id }); return res.status(204).send();
  } catch (error) { return next(error); }
});

router.get('/customers', requireAdminPermission('customers.read'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req); const search = String(req.query.search || '').trim(); const filter = search ? { $or: [{ name: { $regex: escapeRegex(search.slice(0, 80)), $options: 'i' } }, { email: { $regex: escapeRegex(search.slice(0, 120)), $options: 'i' } }] } : {};
    const [items, total] = await Promise.all([User.find(filter).select('name email date status').sort({ date: -1 }).skip(skip).limit(pageSize).lean(), User.countDocuments(filter)]);
    const stores = new Map((await Merchant.find({ ownerUserId: { $in: items.map((user) => user._id) } }).select('ownerUserId').lean()).map((store) => [String(store.ownerUserId), String(store._id)]));
    return res.json({ data: items.map((user) => ({ id: String(user._id), name: user.name, email: user.email, role: 'customer', status: user.status || 'active', createdAt: user.date, lastLoginAt: null, storeId: stores.get(String(user._id)) || null })), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

router.get('/customers/:id', requireAdminPermission('customers.read'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Customer not found.' });
    const user = await User.findById(req.params.id).select('name email date status').lean();
    return user ? res.json({ data: { id: String(user._id), name: user.name, email: user.email, role: 'customer', status: user.status || 'active', createdAt: user.date, lastLoginAt: null } }) : res.status(404).json({ code: 'not_found', message: 'Customer not found.' });
  } catch (error) { return next(error); }
});

router.patch('/customers/:id', requireAdminPermission('customers.manage'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Customer not found.' });
    const update = {};
    if (req.body?.name !== undefined) update.name = String(req.body.name).trim();
    if (req.body?.email !== undefined) update.email = String(req.body.email).trim().toLowerCase();
    if (req.body?.status !== undefined && ['active', 'suspended'].includes(req.body.status)) update.status = req.body.status;
    const before = update.email !== undefined ? await User.findById(req.params.id).select('email').lean() : null;
    const emailChanging = Boolean(before && update.email && before.email !== update.email);
    // A new login email has to be confirmed again by the customer.
    if (emailChanging) update.emailVerifiedAt = null;
    const user = await User.findByIdAndUpdate(req.params.id, { $set: update }, { new: true, runValidators: true }).select('name email date status').lean();
    if (!user) return res.status(404).json({ code: 'not_found', message: 'Customer not found.' });
    await audit(req, 'customer_updated', true, { customerId: req.params.id, fields: Object.keys(update) });
    // Security notice to the old and the new address.
    if (emailChanging) void emailEvents.emailChanged(user, before.email, user.email);
    return res.json({ data: { id: String(user._id), name: user.name, email: user.email, role: 'customer', status: user.status || 'active', createdAt: user.date, lastLoginAt: null } });
  } catch (error) { if (error.code === 11000) return res.status(409).json({ code: 'conflict', message: 'That email is already registered.' }); return next(error); }
});

router.get('/orders', requireAdminPermission('orders.read'), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageQuery(req); const search = String(req.query.search || '').trim(); const filter = search ? { $or: [{ 'items.sku': search.slice(0, 60).toUpperCase() }, { orderNumber: { $regex: escapeRegex(search.slice(0, 80)), $options: 'i' } }, { email: { $regex: escapeRegex(search.slice(0, 120)), $options: 'i' } }, { name: { $regex: escapeRegex(search.slice(0, 80)), $options: 'i' } }] } : {};
    const [items, total] = await Promise.all([Order.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), Order.countDocuments(filter)]); return res.json({ data: items.map(orderView), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return next(error); }
});

// Orders placed before SKUs were saved on order lines: show the product's
// current SKU instead, flagged so the admin knows it was looked up later.
async function withCurrentSkus(order) {
  const missing = (order.items || []).filter((item) => !item.sku && item.productId);
  if (!missing.length) return order;
  const products = await Product.find({ _id: { $in: missing.map((item) => item.productId) } }).select('sku variants._id variants.sku').lean();
  const byId = new Map(products.map((product) => [String(product._id), product]));
  return { ...order, items: order.items.map((item) => {
    if (item.sku) return item;
    const product = byId.get(String(item.productId));
    const variant = item.variantId ? product?.variants?.find((entry) => String(entry._id) === String(item.variantId)) : null;
    return { ...item, currentSku: variant?.sku || product?.sku || '' };
  }) };
}

router.get('/orders/:id', requireAdminPermission('orders.read'), async (req, res, next) => {
  try { if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' }); const order = await Order.findById(req.params.id).lean(); return order ? res.json({ data: orderView(await withCurrentSkus(order)) }) : res.status(404).json({ code: 'not_found', message: 'Order not found.' }); } catch (error) { return next(error); }
});

router.get('/orders/:id/payment-details', requireAdminPermission('payments.read'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const submission = await PaymentSubmission.findOne({ orderId: req.params.id }).sort({ createdAt: -1 }).select('+evidence.data -activeReference').lean();
    if (!submission) return res.json({ data: null });
    return res.json({ data: {
      id: String(submission._id), methodKey: submission.methodKey, amount: submission.amount,
      currency: submission.currency, state: submission.state, values: submission.values || {},
      evidence: (submission.evidence || []).map((file, index) => ({ name: file.name, mimeType: file.mimeType, size: file.size, data: file.data, index })),
      createdAt: submission.createdAt, decidedAt: submission.decidedAt, rejectionReason: submission.rejectionReason || '', methodName: submission.methodSnapshot?.name || submission.methodKey, attempt: submission.attempt || 1, verificationNote: submission.verificationNote || '', receivedAmount: submission.receivedAmount ?? null,
    } });
  } catch (error) { return next(error); }
});

router.patch('/orders/:id', requireAdminPermission('orders.manage'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id) || !ORDER_STATUSES.has(req.body?.status)) return res.status(400).json({ code: 'validation_error', message: 'A valid order status is required.' }); const order = await Order.findById(req.params.id); if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' }); if (order.marketplace) return res.status(409).json({ code: 'marketplace_order', message: 'This order contains marketplace seller items. Manage each seller sub-order from Marketplace → Orders.' }); const current = orderStatus(order); const target = req.body.status; const progress = { pending: 0, processing: 1, shipped: 2, delivered: 3 }; if (target !== current && (current === 'cancelled' || (target !== 'cancelled' && progress[target] < progress[current]))) return res.status(409).json({ code: 'conflict', message: `Cannot move an order from ${current} to ${target}. Fulfillment status can only move forward.` }); if (target === 'cancelled') order.statusIndex = -1; else if (target === 'pending') order.statusIndex = 0; else if (target === 'processing') order.statusIndex = Math.max(order.statusIndex, 1); else if (target === 'shipped') order.statusIndex = Math.max(order.statusIndex, 6); else if (target === 'delivered') order.statusIndex = Math.max(order.statusIndex, 9); order.updatedAt = new Date(); await order.save(); if (target === 'cancelled') await walletService.returnForOrder(order); if (target === 'cancelled' && current !== 'cancelled') { const walletRefund = await refundCancelledToWallet(order, req); if (walletRefund?.created) void emailEvents.refundCompleted(walletRefund.refund.toObject(), order.toObject()); } if (target === 'cancelled' && current !== 'cancelled') { try { await enqueueOrderStockEvents(order, 'ORDER_CANCELLED'); } catch (eventError) { await markOrderStockSyncFailed(order, eventError); } } await audit(req, 'order_status_changed', true, { orderId: req.params.id, from: current, to: target }); void emailEvents.orderStatusChanged(order.toObject(), current, target); return res.json({ data: orderView(order) });
  } catch (error) { return next(error); }
});

/** A cancelled order whose money was collected goes back to the FXH Wallet. */
function refundCancelledToWallet(order, req) {
  if (order.paymentStatus !== 'verified' || !order.userId || !(order.total > 0)) return null;
  return walletService.refundOrderToWallet({ order, amount: Math.ceil(order.total), reason: 'Order cancelled.', adminId: req.admin._id, by: req.admin.email });
}

router.patch('/orders/:id/availability', requireAdminPermission('orders.manage'), async (req, res, next) => {
  try {
    if (mongoose.Types.ObjectId.isValid(req.params.id) && await Order.exists({ _id: req.params.id, marketplace: true })) return res.status(409).json({ code: 'marketplace_order', message: 'This order contains marketplace seller items. Manage each seller sub-order from Marketplace → Orders.' });
    const status = String(req.body?.status || '');
    if (!['CONFIRMED', 'UNAVAILABLE'].includes(status) || !mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ code: 'validation_error', message: 'A valid availability status is required.' });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (order.availabilityStatus !== 'PENDING_CONFIRMATION') return res.status(409).json({ code: 'conflict', message: 'Availability has already been confirmed.' });
    order.availabilityStatus = status;
    await order.save();
    let startedRefund = null;
    let walletRefund = null;
    if (status === 'UNAVAILABLE' && order.paymentStatus === 'verified') {
      const reason = 'Availability could not be confirmed for one or more items.';
      // Customers with an account get the money back in their FXH Wallet at once
      // (rounded up to the next whole rupee, in the customer's favour).
      if (order.userId && order.total > 0) walletRefund = await walletService.refundOrderToWallet({ order, amount: Math.ceil(order.total), reason, adminId: req.admin._id, by: req.admin.email });
      else {
        const existing = await Refund.findOne({ orderId: order._id, state: { $in: ['REFUND_PENDING', 'REFUND_PROCESSING', 'REFUNDED'] } });
        if (!existing) startedRefund = await Refund.create({ orderId: order._id, amount: order.total, currency: order.currency || 'PKR', reason, method: 'MANUAL_REPAYMENT', initiatedBy: req.admin._id });
      }
    }
    await audit(req, 'order_availability_updated', true, { orderId: req.params.id, status });
    void emailEvents.availabilityDecided(order.toObject(), status);
    if (startedRefund) void emailEvents.refundInitiated(startedRefund.toObject(), order.toObject());
    if (walletRefund?.created) void emailEvents.refundCompleted(walletRefund.refund.toObject(), order.toObject());
    return res.json({ data: { id: String(order._id), availabilityStatus: order.availabilityStatus, refundWorkflowStarted: status === 'UNAVAILABLE' && order.paymentStatus === 'verified' } });
  } catch (error) { return next(error); }
});

router.post('/orders/:id/refund', requireAdminPermission('refunds.manage'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (order.paymentStatus !== 'verified') return res.status(409).json({ code: 'conflict', message: 'Only collected payments can enter the refund workflow.' });
    const amount = Number(req.body?.amount ?? order.total);
    if (!Number.isFinite(amount) || amount <= 0 || amount > order.total) return res.status(400).json({ code: 'validation_error', message: 'Refund amount must be greater than zero and no more than the collected amount.' });
    const existing = await Refund.findOne({ orderId: order._id, state: { $in: ['REFUND_PENDING', 'REFUND_PROCESSING', 'REFUNDED'] } });
    if (existing) return res.status(409).json({ code: 'conflict', message: 'A refund workflow already exists for this order.' });
    const reason = String(req.body?.reason || '').trim().slice(0, 500) || 'Customer refund requested.';
    // A customer with an account is always refunded into the FXH Wallet, never
    // to a bank account. Only legacy guest orders are paid back outside the site.
    if (order.userId) {
      if (!Number.isInteger(amount)) return res.status(400).json({ code: 'validation_error', message: 'FXH Wallet refunds are whole rupees.' });
      const { refund, created } = await walletService.refundOrderToWallet({ order, amount, reason, adminId: req.admin._id, by: req.admin.email });
      if (!created) return res.status(409).json({ code: 'conflict', message: 'A refund workflow already exists for this order.' });
      await audit(req, 'refund_to_wallet', true, { orderId: String(order._id), refundId: String(refund._id), amount });
      void emailEvents.refundCompleted(refund.toObject(), (await Order.findById(order._id).lean()) || order.toObject());
      return res.status(201).json({ data: refund });
    }
    const refund = await Refund.create({ orderId: order._id, amount, currency: order.currency || 'PKR', reason, method: req.body?.method === 'PAYMENT_REVERSAL' ? 'PAYMENT_REVERSAL' : 'MANUAL_REPAYMENT', initiatedBy: req.admin._id });
    await audit(req, 'refund_initiated', true, { orderId: String(order._id), refundId: String(refund._id), amount });
    void emailEvents.refundInitiated(refund.toObject(), order.toObject());
    return res.status(201).json({ data: refund });
  } catch (error) { return next(error); }
});

router.patch('/refunds/:id', requireAdminPermission('refunds.manage'), async (req, res, next) => {
  try {
    const state = String(req.body?.state || '');
    if (!['REFUND_PROCESSING', 'REFUNDED', 'REFUND_FAILED'].includes(state)) return res.status(400).json({ code: 'validation_error', message: 'Invalid refund state.' });
    const refund = await Refund.findOne({ _id: req.params.id, state: { $in: ['REFUND_PENDING', 'REFUND_PROCESSING'] } });
    if (!refund) return res.status(409).json({ code: 'conflict', message: 'Refund is already completed or unavailable.' });
    if (refund.method === 'WALLET') {
      // A wallet refund that stopped half way: finishing it credits the wallet once.
      if (state !== 'REFUNDED') return res.status(409).json({ code: 'conflict', message: 'An FXH Wallet refund can only be completed.' });
      const walletOrder = await Order.findById(refund.orderId);
      if (!walletOrder?.userId) return res.status(409).json({ code: 'conflict', message: 'The order of this refund has no customer account.' });
      await walletService.finishWalletRefund(refund, walletOrder, { adminId: req.admin._id, by: req.admin.email });
      await audit(req, 'refund_state_updated', true, { refundId: req.params.id, state });
      void emailEvents.refundCompleted(refund.toObject(), (await Order.findById(refund.orderId).lean()) || walletOrder.toObject());
      return res.json({ data: refund });
    }
    if (state === 'REFUNDED' && !String(req.body?.reference || '').trim()) return res.status(400).json({ code: 'validation_error', message: 'A real repayment or reversal reference is required to mark a refund completed.' });
    refund.state = state;
    refund.reference = String(req.body?.reference || '').trim().slice(0, 160);
    if (state === 'REFUNDED') { refund.completedBy = req.admin._id; refund.completedAt = new Date(); await Order.findByIdAndUpdate(refund.orderId, { $set: { paymentStatus: 'refunded', paymentLifecycle: 'REFUNDED', updatedAt: new Date() } }); }
    await refund.save();
    await audit(req, 'refund_state_updated', true, { refundId: req.params.id, state });
    // "Refund completed" is only emailed once a real repayment reference was recorded.
    if (state === 'REFUNDED') { const refundedOrder = await Order.findById(refund.orderId).lean(); if (refundedOrder) void emailEvents.refundCompleted(refund.toObject(), refundedOrder); }
    return res.json({ data: refund });
  } catch (error) { return next(error); }
});

/* --------------------- Shipment, fulfilment and invoices --------------------- */

const TRACKING_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 \-/]{3,59}$/;

/** Records the courier and tracking number entered by staff (never invented). */
router.patch('/orders/:id/shipment', requireAdminPermission('orders.manage'), async (req, res, next) => {
  try {
    if (mongoose.Types.ObjectId.isValid(req.params.id) && await Order.exists({ _id: req.params.id, marketplace: true })) return res.status(409).json({ code: 'marketplace_order', message: 'This order contains marketplace seller items. Manage each seller sub-order from Marketplace → Orders.' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const courierName = String(req.body?.courierName ?? '').replace(/[\u0000-\u001F<>]/g, '').trim().slice(0, 60);
    const trackingNumber = String(req.body?.trackingNumber ?? '').trim();
    const trackingUrl = String(req.body?.trackingUrl ?? '').trim();
    if (!courierName || courierName.length < 2) return res.status(400).json({ code: 'validation_error', message: 'Enter the courier name.' });
    if (!TRACKING_PATTERN.test(trackingNumber)) return res.status(400).json({ code: 'validation_error', message: 'Enter the tracking number exactly as issued by the courier (letters, digits, spaces, - or /).' });
    if (trackingUrl && !/^https:\/\/[^\s<>"']{4,490}$/i.test(trackingUrl)) return res.status(400).json({ code: 'validation_error', message: 'The tracking link must be an https:// address.' });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (order.statusIndex < 0) return res.status(409).json({ code: 'conflict', message: 'Tracking cannot be added to a cancelled order.' });
    const previous = { courierName: order.courierName || '', trackingNumber: order.trackingNumber || '', trackingUrl: order.trackingUrl || '' };
    if (previous.courierName === courierName && previous.trackingNumber === trackingNumber && previous.trackingUrl === trackingUrl) return res.json({ data: orderView(order), message: 'No changes.' });
    order.courierName = courierName; order.trackingNumber = trackingNumber; order.trackingUrl = trackingUrl; order.updatedAt = new Date();
    await order.save();
    await audit(req, 'order_shipment_updated', true, { orderId: req.params.id, previousTrackingNumber: previous.trackingNumber, trackingNumber, courierName });
    void emailEvents.trackingUpdated(order.toObject(), { previousTrackingNumber: previous.trackingNumber && previous.trackingNumber !== trackingNumber ? previous.trackingNumber : '' });
    return res.json({ data: orderView(order) });
  } catch (error) { return next(error); }
});

/** Staff-confirmed fulfilment milestones: packed, ready for dispatch, out for delivery, failed attempt, returned. */
router.post('/orders/:id/fulfillment-events', requireAdminPermission('orders.manage'), async (req, res, next) => {
  try {
    const code = String(req.body?.code || '');
    const definition = emailEvents.FULFILLMENT_EVENTS[code];
    if (!definition || !mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(400).json({ code: 'validation_error', message: 'Choose a valid fulfilment step.' });
    const note = String(req.body?.note || '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, 500);
    if (['delivery_failed', 'returned'].includes(code) && note.length < 3) return res.status(400).json({ code: 'validation_error', message: 'Add a short note the customer will see (at least 3 characters).' });
    const order = await Order.findById(req.params.id);
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (order.statusIndex < 0) return res.status(409).json({ code: 'conflict', message: 'This order is cancelled.' });
    const done = (order.fulfillmentEvents || []).filter((event) => event.code === code);
    if (done.length && code !== 'delivery_failed') return res.status(409).json({ code: 'conflict', message: `“${definition.label}” is already recorded for this order.` });
    if (code === 'out_for_delivery' && order.statusIndex < 5) return res.status(409).json({ code: 'conflict', message: 'Mark the order as shipped (dispatched) first.' });
    if (code === 'returned' && order.statusIndex < 5) return res.status(409).json({ code: 'conflict', message: 'Only dispatched or delivered orders can be returned.' });
    order.fulfillmentEvents.push({ code, note, by: req.admin.email, at: new Date() });
    if (definition.statusIndex !== null && order.statusIndex < definition.statusIndex) order.statusIndex = definition.statusIndex;
    order.updatedAt = new Date();
    await order.save();
    await audit(req, 'order_fulfillment_recorded', true, { orderId: req.params.id, code, note: note.slice(0, 200) });
    void emailEvents.fulfillmentRecorded(order.toObject(), code, { note, sequence: done.length });
    return res.status(201).json({ data: orderView(order) });
  } catch (error) { return next(error); }
});

/** Issues (once) and returns the invoice PDF for an order. */
router.get('/orders/:id/invoice.pdf', requireAdminPermission('orders.read'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const order = await Order.findById(req.params.id).lean();
    if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    if (order.statusIndex < 0) return res.status(409).json({ code: 'conflict', message: 'No invoice is issued for a cancelled order.' });
    const { issueInvoice, renderInvoicePdf } = require('../services/email/invoices');
    const { invoice, created } = await issueInvoice(order, { createdBy: req.admin.email });
    const pdf = await renderInvoicePdf(invoice);
    await audit(req, created ? 'invoice_issued' : 'invoice_downloaded', true, { orderId: String(order._id), invoiceNumber: invoice.number });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${invoice.number}.pdf"`);
    return res.send(pdf);
  } catch (error) { return next(error); }
});

module.exports = router;
// Shared with the seller portal so seller products follow the same rules.
module.exports.helpers = { validateProductCategoryPair, validateVariants, validateFlexibleFields, validImageValue, productView, audit };
