/**
 * What a scanned FXH Code number stands for.
 *
 * Tags printed before the database knew them are listed in
 * config/printed-tags.json; such a number is stored on its first scan.
 */
const Product = require('../models/product');
const ProductUnit = require('../models/productUnit');
const OfflineSale = require('../models/offlineSale');
const { availableQuantity, isUntracked } = require('./stockReservation');
const { PAYMENT_METHODS, SALESPEOPLE, SaleError, recordSale, saleView } = require('./shopSales');
const printedTags = require('../config/printed-tags.json');

class UnitError extends Error {
  constructor(code, message) { super(message); this.status = 404; this.code = code; }
}

const printedTag = (number) => printedTags.find((tag) => number >= tag.first && number < tag.first + tag.pieces) || null;

function view(unit, product, variant, sale) {
  const item = variant || product;
  return {
    number: unit._id,
    status: unit.status,
    sale: sale ? saleView(sale) : null,
    // Choices for the sell form of the app.
    canSell: ['AVAILABLE', 'RETURNED'].includes(unit.status) && !isUntracked(product) && availableQuantity(product, variant?._id) > 0,
    salespeople: SALESPEOPLE,
    paymentMethods: PAYMENT_METHODS,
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
      stock: isUntracked(product) ? null : availableQuantity(product, variant?._id),
      availability: product.availabilityStatus,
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
  const sale = unit.status === 'SOLD' ? await OfflineSale.findOne({ unitNumber: number, cancelledAt: null }).sort({ createdAt: -1 }).lean() : null;
  return view(unit, product, variant, sale);
}

/** Sell the scanned piece; answers with the piece as it is afterwards. */
async function sellUnit(number, { price, customerName, customerPhone, paymentMethod, salesperson, notes, eventId }, adminId) {
  if (!Number.isInteger(Number(price)) || Number(price) < 1) throw new SaleError(400, 'Enter the selling price in whole rupees.');
  if (!eventId) throw new SaleError(400, 'The request id is missing. Scan the code again.');
  await findUnit(number); // stores a printed tag that was never scanned before
  const unit = await ProductUnit.findById(number).lean();
  await recordSale({
    productId: String(unit.productId), variantId: unit.variantId ? String(unit.variantId) : null, unitNumber: number, quantity: 1, sellingPrice: Number(price),
    customer: { name: customerName, phone: customerPhone, paymentMethod: PAYMENT_METHODS.includes(paymentMethod) ? paymentMethod : '' }, salesperson, notes, eventId,
  }, adminId);
  return findUnit(number);
}

module.exports = { UnitError, findUnit, sellUnit };
