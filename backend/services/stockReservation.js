const Product = require('../models/product');

const AVAILABILITY_MODES = ['AVAILABILITY_BASED', 'AVAILABILITY'];
const UNTRACKED_MODES = [...AVAILABILITY_MODES, 'SUPPLIER_BASED'];

/** Enabled options (colour, size…) of a product. */
const enabledVariants = product => (Array.isArray(product?.variants) ? product.variants : []).filter(variant => variant.enabled !== false);

/**
 * The option whose own quantity limits a sale, or null.
 *
 * Only products with two or more options track stock per option. With a single
 * option the product stock is the one real figure (admins restock it there),
 * so the option's copy is never used to block or count a sale.
 */
function stockVariant(product, variantId) {
  if (!variantId) return null;
  const options = enabledVariants(product);
  if (options.length < 2) return null;
  const variant = options.find(entry => String(entry._id) === String(variantId));
  return variant && (variant.inventoryMode || 'NUMERIC') === 'NUMERIC' ? variant : null;
}

/** Ordered without a local quantity: availability or supplier based items. */
function isUntracked(product) {
  return UNTRACKED_MODES.includes(product?.inventoryMode) || product?.availabilityStatus === 'AVAILABLE_TO_ORDER';
}

/** How many pieces of this line can be sold now (Infinity when untracked). */
function availableQuantity(product, variantId) {
  if (isUntracked(product)) return Infinity;
  const variant = stockVariant(product, variantId);
  const stock = Math.max(0, Number(product?.stock) || 0);
  return variant ? Math.min(stock, Math.max(0, Number(variant.stock) || 0)) : stock;
}

/** Keeps the in-stock / sold-out labels in step with the quantities. */
async function syncAvailability(productId, variantId = null) {
  const numeric = { _id: productId, inventoryMode: { $nin: UNTRACKED_MODES }, availabilityStatus: { $ne: 'AVAILABLE_TO_ORDER' } };
  await Product.updateOne({ ...numeric, stock: { $lte: 0 } }, { $set: { availabilityStatus: 'OUT_OF_STOCK', updatedAt: new Date() } });
  await Product.updateOne({ ...numeric, stock: { $gt: 0 } }, { $set: { availabilityStatus: 'IN_STOCK', updatedAt: new Date() } });
  if (!variantId) return;
  await Product.updateOne({ _id: productId, variants: { $elemMatch: { _id: variantId, stock: { $lte: 0 } } } }, { $set: { 'variants.$.availabilityStatus': 'OUT_OF_STOCK' } });
  await Product.updateOne({ _id: productId, variants: { $elemMatch: { _id: variantId, stock: { $gt: 0 } } } }, { $set: { 'variants.$.availabilityStatus': 'IN_STOCK' } });
}

/**
 * Takes the stock of one order line in a single atomic update. Returns null
 * when it cannot be sold; otherwise { tracked, variantTracked, product }.
 */
async function reserveLine({ productId, variantId, quantity }, { anyStatus = false } = {}) {
  // Shop sales need an active product; a counter sale may also sell a draft.
  const status = anyStatus ? { $ne: 'archived' } : 'active';
  const candidate = await Product.findOne({ _id: productId, status }).select('stock status inventoryMode availabilityStatus variants').lean();
  if (!candidate) return null;
  if (isUntracked(candidate)) {
    const orderable = candidate.inventoryMode === 'SUPPLIER_BASED' ? candidate.availabilityStatus === 'AVAILABLE_TO_ORDER' : ['IN_STOCK', 'AVAILABLE_TO_ORDER'].includes(candidate.availabilityStatus);
    return orderable ? { tracked: false, variantTracked: false, product: candidate } : null;
  }
  const variant = stockVariant(candidate, variantId);
  const updated = await Product.findOneAndUpdate(
    { _id: productId, status, stock: { $gte: quantity }, ...(variant ? { variants: { $elemMatch: { _id: variant._id, stock: { $gte: quantity } } } } : {}) },
    { $inc: { stock: -quantity, ...(variant ? { 'variants.$.stock': -quantity } : {}) }, $set: { updatedAt: new Date() } },
    { new: true },
  );
  if (!updated) return null;
  await syncAvailability(productId, variant?._id);
  return { tracked: true, variantTracked: Boolean(variant), product: updated };
}

/** Puts reserved stock back (failed checkout, cancelled or returned line). */
async function releaseLine({ productId, variantId, quantity, variantTracked = false }) {
  const restored = variantTracked && variantId
    ? await Product.updateOne({ _id: productId, 'variants._id': variantId }, { $inc: { stock: quantity, 'variants.$.stock': quantity }, $set: { updatedAt: new Date() } })
    : null;
  // The option may have been deleted since the sale: the product still gets it back.
  if (!restored?.matchedCount) await Product.updateOne({ _id: productId }, { $inc: { stock: quantity }, $set: { updatedAt: new Date() } });
  await syncAvailability(productId, variantTracked ? variantId : null);
}

module.exports = { enabledVariants, stockVariant, isUntracked, availableQuantity, reserveLine, releaseLine };
