const { publicCompareAtPrice } = require('./referencePrice');

/** Enabled options of a product with only the fields the storefront needs. */
const publicVariants = product => (Array.isArray(product.variants) ? product.variants : [])
  .filter(variant => variant.enabled !== false)
  .map(variant => ({ id: variant._id, key: variant.key, sku: variant.sku || null, options: variant.options || {}, price: variant.price, compareAtPrice: publicCompareAtPrice(product, variant.compareAtPrice), images: variant.images || [], inventoryMode: variant.inventoryMode, stock: variant.stock, availabilityStatus: variant.availabilityStatus }));

module.exports = { publicVariants };
