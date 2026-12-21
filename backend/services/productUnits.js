/**
 * What a scanned FXH Code number stands for.
 *
 * Tags printed before the database knew them are listed in
 * config/printed-tags.json; such a number is stored on its first scan.
 */
const Product = require('../models/product');
const ProductUnit = require('../models/productUnit');
const printedTags = require('../config/printed-tags.json');

class UnitError extends Error {
  constructor(code, message) { super(message); this.status = 404; this.code = code; }
}

const printedTag = (number) => printedTags.find((tag) => number >= tag.first && number < tag.first + tag.pieces) || null;

function view(unit, product, variant) {
  const item = variant || product;
  const counted = item.inventoryMode === 'NUMERIC';
  // With several options both the product and the option count limit a sale.
  const shared = variant && product.variants.length > 1 && product.inventoryMode === 'NUMERIC';
  return {
    number: unit._id,
    status: unit.status,
    product: {
      id: String(product._id),
      name: product.name,
      brand: product.brand || '',
      sku: item.sku || product.sku || '',
      option: Object.values(variant?.options || {}).filter((value) => typeof value === 'string' && value).join(' / '),
      images: [...new Set([...(variant?.images || []), product.image, ...(product.images || [])])].filter(Boolean),
      category: (product.categoryPath?.length ? product.categoryPath : [product.category]).filter(Boolean).join(' › '),
      description: product.longDescription || product.description || product.shortDescription || '',
      details: (product.specifications || []).map(({ label, value, unit }) => ({ label, value: [value, unit].filter(Boolean).join(' ') })),
      price: item.price,
      originalPrice: item.compareAtPrice > item.price ? item.compareAtPrice : null,
      stock: counted ? (shared ? Math.min(item.stock, product.stock) : item.stock) : null,
      availability: item.availabilityStatus,
      onWebsite: product.status === 'active' && !product.merchantHidden && variant?.enabled !== false,
    },
  };
}

async function findUnit(number) {
  let unit = await ProductUnit.findById(number).lean();
  const tag = unit ? null : printedTag(number);
  if (!unit && !tag) throw new UnitError('unit_unknown', 'This code is not linked to any product.');

  const { productId, variantId } = unit || tag;
  const product = await Product.findById(productId).lean();
  const variant = variantId ? product?.variants?.find((item) => String(item._id) === String(variantId)) : null;
  if (!product || (variantId && !variant)) {
    throw new UnitError('unit_product_missing', tag ? `This tag is for ${tag.sku}, which is not on the website yet.` : 'The product of this code no longer exists.');
  }
  if (!unit) {
    try {
      unit = (await ProductUnit.create({ _id: number, productId, variantId })).toObject();
    } catch (error) {
      if (error.code !== 11000) throw error;
      unit = await ProductUnit.findById(number).lean(); // scanned twice at the same moment
    }
  }
  return view(unit, product, variant);
}

module.exports = { UnitError, findUnit };
