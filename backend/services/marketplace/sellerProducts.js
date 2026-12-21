const crypto = require('crypto');
const mongoose = require('mongoose');
const Product = require('../../models/product');
const { ProductApprovalEvent } = require('../../models/sellerSupport');
const { getSettings } = require('./settings');

/**
 * Seller product rules. Sellers write only the whitelisted fields below
 * (mass-assignment protection); ownership, status, approval, featured flags,
 * supplier/pricing internals and SEO canonical paths are never seller input.
 */
const CONTENT_FIELDS = ['name', 'description', 'shortDescription', 'longDescription', 'category', 'subcategory', 'categoryId', 'brand', 'image', 'images', 'tags',
  'productType', 'specifications', 'attributes', 'variantsEnabled', 'variantAttributes', 'variants', 'physicalConfiguration', 'imageAlt'];
const PRICE_FIELDS = ['price', 'compareAtPrice'];
const INVENTORY_FIELDS = ['stock', 'inventoryMode'];
const SELLER_FIELDS = new Set([...CONTENT_FIELDS, ...PRICE_FIELDS, ...INVENTORY_FIELDS, 'sellerSku']);
const EDITABLE_DIRECT = new Set(['draft', 'rejected', 'changes_requested', 'pending_review']);
const LIVE = new Set(['approved', 'published', 'out_of_stock']);

class ProductRuleError extends Error {
  constructor(message, status = 400, fields = undefined) { super(message); this.status = status; this.fields = fields; }
}

/** Number from client input; blank or missing values are NaN, never 0. */
const inputNumber = (value) => (value === null || value === undefined || String(value).trim() === '' ? NaN : Number(value));

/** True when a submitted value is what the product already has (only submitted keys are compared). */
function sameValue(next, current) {
  const blank = (value) => value === null || value === undefined || value === '';
  if (blank(next) || blank(current)) return blank(next) && blank(current);
  if (next instanceof mongoose.Types.ObjectId || current instanceof mongoose.Types.ObjectId) return String(next) === String(current);
  if (Array.isArray(next)) return Array.isArray(current) && next.length === current.length && next.every((value, index) => sameValue(value, current[index]));
  if (typeof next === 'object') return typeof current === 'object' && Object.keys(next).every((key) => sameValue(next[key], current[key]));
  return next === current;
}

const sellerImage = (value) => typeof value === 'string' && /^\/media\/products\/[a-f0-9]{64}\.webp$/.test(value);

function slugify(value) {
  return String(value || '').trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
}

/** Global, collision-free marketplace SKU: FXH-MP-000001, ... */
async function nextSku() {
  const counter = await mongoose.connection.db.collection('sku_counters').findOneAndUpdate({ _id: 'FXH_MARKETPLACE' }, { $inc: { value: 1 } }, { upsert: true, returnDocument: 'after' });
  const value = counter?.value ?? counter?.value?.value;
  return `FXH-MP-${String(value).padStart(6, '0')}`;
}

/**
 * Validates and normalises seller input. `helpers` are the admin product
 * validators (same category / variant / specification rules as the admin).
 */
async function sanitize(body, helpers, { partial = false, current = null } = {}) {
  const input = {};
  for (const [key, value] of Object.entries(body || {})) if (SELLER_FIELDS.has(key)) input[key] = value;
  const out = {};
  const errors = {};
  const has = (key) => Object.prototype.hasOwnProperty.call(input, key);

  if (has('name') || !partial) {
    const name = String(input.name || '').trim();
    if (name.length < 3 || name.length > 120) errors.name = 'Product name must be 3–120 characters.';
    out.name = name;
  }
  if (has('description') || !partial) {
    const description = String(input.description || '').trim();
    if (description.length < 20 || description.length > 5000) errors.description = 'Description must be 20–5000 characters.';
    out.description = description;
    out.longDescription = description;
  }
  if (has('shortDescription')) out.shortDescription = String(input.shortDescription || '').trim().slice(0, 300);
  if (has('brand')) out.brand = String(input.brand || '').trim().slice(0, 80);
  if (has('imageAlt')) out.imageAlt = String(input.imageAlt || '').trim().slice(0, 250);
  if (has('tags')) out.tags = (Array.isArray(input.tags) ? input.tags : []).map((tag) => String(tag).trim().slice(0, 40)).filter(Boolean).slice(0, 20);
  if (has('sellerSku')) out.sellerSku = String(input.sellerSku || '').trim().toUpperCase().slice(0, 60);
  if (has('images') || has('image') || !partial) {
    const images = (Array.isArray(input.images) ? input.images : [input.image]).filter(Boolean).slice(0, 12);
    if (!images.length) errors.images = 'Add at least one product photo.';
    if (images.some((image) => !sellerImage(image))) errors.images = 'Upload photos through the seller portal.';
    out.images = images;
    out.image = images[0] || '';
  }
  if (has('price') || !partial) {
    const price = inputNumber(input.price);
    // Tolerance: 19.99 * 100 is 1998.9999999999998 in floating point.
    if (!Number.isFinite(price) || price <= 0 || price > 10_000_000 || Math.abs(Math.round(price * 100) - price * 100) > 1e-6) errors.price = 'Enter a price in PKR (up to 2 decimals).';
    out.price = price;
  }
  if (has('compareAtPrice')) {
    const value = input.compareAtPrice === '' || input.compareAtPrice === null ? null : Number(input.compareAtPrice);
    if (value !== null && (!Number.isFinite(value) || value <= (out.price ?? current?.price ?? 0))) errors.compareAtPrice = 'Original price must be higher than the sale price.';
    out.compareAtPrice = value;
    // A seller's "original price" is never shown as verified reference pricing.
    out.compareAtPriceVerified = false;
  }
  if (has('inventoryMode')) {
    if (!['NUMERIC', 'AVAILABILITY_BASED'].includes(input.inventoryMode)) errors.inventoryMode = 'Choose how stock is tracked.';
    out.inventoryMode = input.inventoryMode;
  }
  if (has('stock') || !partial) {
    const stock = has('stock') ? inputNumber(input.stock) : 0;
    if (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000) errors.stock = 'Stock must be a whole number.';
    out.stock = stock;
    out.availabilityStatus = stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK';
  }
  if (has('productType')) {
    if (input.productType !== 'PHYSICAL') errors.productType = 'Only physical products can be listed by marketplace sellers.';
    out.productType = 'PHYSICAL';
  }
  for (const key of ['specifications', 'attributes']) if (has(key)) out[key] = input[key];
  if (has('physicalConfiguration')) {
    const pc = input.physicalConfiguration || {};
    const weight = inputNumber(pc.weight);
    if (String(pc.weight ?? '').trim() !== '' && !(Number.isFinite(weight) && weight > 0)) errors.weight = 'Weight must be a number, e.g. 500. Choose g or kg separately.';
    out.physicalConfiguration = {
      weight: Number.isFinite(weight) ? weight : null, weightUnit: ['g', 'kg'].includes(pc.weightUnit) ? pc.weightUnit : 'g',
      dimensions: { length: pc.dimensions?.length ? Number(pc.dimensions.length) : null, width: pc.dimensions?.width ? Number(pc.dimensions.width) : null, height: pc.dimensions?.height ? Number(pc.dimensions.height) : null, unit: ['mm', 'cm', 'in'].includes(pc.dimensions?.unit) ? pc.dimensions.unit : 'cm' },
      warranty: String(pc.warranty || '').trim().slice(0, 200), condition: ['new', 'used', 'refurbished'].includes(pc.condition) ? pc.condition : 'new',
      shippingInfo: String(pc.shippingInfo || '').trim().slice(0, 500), returnEligible: pc.returnEligible !== false,
    };
  }
  const flexibleError = helpers.validateFlexibleFields(out);
  if (flexibleError) errors.specifications = flexibleError;
  if (has('variantAttributes') || has('variants')) {
    const variants = Array.isArray(input.variants) ? input.variants : [];
    if (variants.some((variant) => (variant.images || []).some((image) => !sellerImage(image)))) errors.variants = 'Upload variant photos through the seller portal.';
    const variantError = helpers.validateVariants(input.variantAttributes || [], variants);
    if (variantError) errors.variants = variantError;
    out.variantsEnabled = input.variantsEnabled === true && variants.length > 0;
    out.variantAttributes = input.variantAttributes || [];
    out.variants = variants.map((variant) => ({ ...variant, inventoryMode: 'NUMERIC', availabilityStatus: Number(variant.stock) > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK', allowArrangeOnRequest: false }));
  }
  if (has('category') || has('categoryId') || has('subcategory') || !partial) {
    const pair = await helpers.validateProductCategoryPair(String(input.category || current?.category || '').trim(), String(input.subcategory ?? current?.subcategory ?? '').trim(), { categoryId: input.categoryId || undefined, current: current || undefined });
    if (pair.error) errors.category = pair.error;
    else Object.assign(out, { category: pair.category, subcategory: pair.subcategory, categoryPath: pair.categoryPath, categoryId: pair.categoryId, categoryKeys: pair.categoryKeys });
  }
  if (Object.keys(errors).length) throw new ProductRuleError('Please correct the highlighted fields.', 400, errors);
  return out;
}

async function logEvent({ product, merchantId, action, from, to, actor, note = '', changedFields = [] }) {
  try {
    await ProductApprovalEvent.create({ productId: product._id, merchantId, action, fromStatus: from || '', toStatus: to || '', actorType: actor.type, actorEmail: actor.email || '', note: String(note || '').slice(0, 1000), changedFields });
  } catch (error) { console.error('Product approval event failed:', error.message); }
}

async function createDraft({ merchant, body, helpers, actor }) {
  const fields = await sanitize(body, helpers);
  const sku = await nextSku();
  const product = await Product.create({
    ...fields,
    merchantId: merchant._id, storeName: merchant.displayName, sku,
    slug: `${slugify(fields.name)}-${crypto.randomBytes(3).toString('hex')}`,
    variants: (fields.variants || []).map((variant, index) => ({ ...variant, sku: `${sku}-V${index + 1}` })),
    status: 'draft', approvalStatus: 'draft', currency: 'PKR', productType: 'PHYSICAL',
    pricingStatus: 'MANUAL_OVERRIDE', merchantHidden: merchant.status === 'active' ? undefined : true,
  });
  await logEvent({ product, merchantId: merchant._id, action: 'created', to: 'draft', actor });
  return product;
}

/**
 * Applies a seller edit. Drafts and rejected products change directly. For
 * live (approved/published) products, content changes are stored as a pending
 * revision and the approved content stays live until an admin approves it.
 * Stock always changes directly; price follows the marketplace setting.
 */
async function applyEdit({ product, merchant, body, helpers, actor }) {
  if (['archived', 'suspended'].includes(product.approvalStatus)) throw new ProductRuleError('This product cannot be edited.', 409);
  const fields = await sanitize(body, helpers, { partial: true, current: product });
  if (fields.variants) fields.variants = fields.variants.map((variant, index) => ({ ...variant, sku: variant.sku && String(variant.sku).startsWith(product.sku) ? variant.sku : `${product.sku}-V${index + 1}` }));

  // The editor always submits the whole form: keep only what really changed.
  const live = product.toObject();
  const unchanged = Object.keys(fields).filter((key) => sameValue(fields[key], live[key]));
  for (const key of unchanged) delete fields[key];
  const pending = { ...(live.pendingRevision?.fields || {}) };
  const reverted = unchanged.filter((key) => Object.prototype.hasOwnProperty.call(pending, key));
  for (const key of reverted) delete pending[key];
  const changed = Object.keys(fields);
  if (!changed.length && !reverted.length) return { product, revision: false };

  if (EDITABLE_DIRECT.has(product.approvalStatus)) {
    const updated = await Product.findOneAndUpdate({ _id: product._id, merchantId: merchant._id }, { $set: { ...fields, updatedAt: new Date() } }, { new: true, runValidators: true });
    await logEvent({ product, merchantId: merchant._id, action: 'edited', from: product.approvalStatus, to: product.approvalStatus, actor, changedFields: changed });
    return { product: updated, revision: false };
  }
  if (!LIVE.has(product.approvalStatus)) throw new ProductRuleError('This product cannot be edited right now.', 409);

  const settings = await getSettings();
  const direct = {};
  const review = {};
  for (const [key, value] of Object.entries(fields)) {
    if (['stock', 'availabilityStatus', 'inventoryMode'].includes(key)) direct[key] = value;
    else if (['price', 'compareAtPrice', 'compareAtPriceVerified'].includes(key) && !settings.priceChangeRequiresReview) direct[key] = value;
    else review[key] = value;
  }
  const update = { $set: { ...direct, updatedAt: new Date() } };
  // A field set back to its live value no longer needs review.
  const nextPending = { ...pending, ...review };
  if (Object.keys(nextPending).length && (Object.keys(review).length || reverted.length)) {
    update.$set.pendingRevision = { fields: nextPending, submittedAt: new Date(), submittedBy: actor.email || '' };
    update.$set.submittedForReviewAt = new Date();
  } else if (reverted.length) update.$unset = { pendingRevision: 1 };
  const updated = await Product.findOneAndUpdate({ _id: product._id, merchantId: merchant._id }, update, { new: true, runValidators: true });
  await logEvent({ product, merchantId: merchant._id, action: Object.keys(review).length ? 'revision_submitted' : 'edited_live', from: product.approvalStatus, to: product.approvalStatus, actor, changedFields: changed });
  return { product: updated, revision: Object.keys(review).length > 0 };
}

/** Ready-for-review check (required public information). */
function reviewProblems(product) {
  const problems = [];
  if (!product.name || product.name.length < 3) problems.push('Product name');
  if (!product.description || product.description.length < 20) problems.push('Description');
  if (!(Number(product.price) > 0)) problems.push('Price');
  if (!product.image) problems.push('At least one photo');
  if (!product.category) problems.push('Category');
  return problems;
}

module.exports = { CONTENT_FIELDS, PRICE_FIELDS, INVENTORY_FIELDS, SELLER_FIELDS, ProductRuleError, inputNumber, sameValue, sanitize, createDraft, applyEdit, reviewProblems, logEvent, nextSku, sellerImage, slugify };
