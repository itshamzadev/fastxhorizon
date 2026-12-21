const express = require('express');
const router = express.Router();
const publicSellers = require('../services/marketplace/publicSellers');

router.use(publicSellers.storeFilterMiddleware);
const Product = require('../models/product');
const { categoryPathCondition } = require('../services/categoryTree');
const { publicVariants } = require('../utils/publicVariants');
const { publicCompareAtPrice } = require('../utils/referencePrice');

const MAX_QUERY_LENGTH = 100;
const MAX_PAGE_SIZE = 24;
const PUBLIC_FIELDS = 'name sku variantsEnabled variants description shortDescription category subcategory categoryPath categoryKeys productType tags slug image images price compareAtPrice currency brand storeName stock inventoryMode availabilityStatus allowArrangeOnRequest customDesign rating numReviews createdAt specifications attributes physicalConfiguration digitalConfiguration supplierName sourceFormat supplierKey compareAtPriceVerified merchantId';
const escapeRegex = value => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const normalizeQuery = value => String(value || '').trim().slice(0, MAX_QUERY_LENGTH);
const searchableFields = ['name', 'description', 'shortDescription', 'category', 'subcategory', 'categoryPath', 'productType', 'tags', 'brand'];
const publicImages = product => {
  const values = Array.isArray(product.images) ? product.images : (product.image ? [product.image] : []);
  return /yourmart|arto/i.test(`${product.supplierName || ''} ${product.sourceFormat || ''} ${product.supplierKey || ''}`) ? values.filter((value) => !/^https?:\/\//i.test(String(value || ''))) : values;
};

const publicProduct = product => ({
  id: product._id,
  name: product.name,
  description: product.description || '',
  shortDescription: product.shortDescription || product.description || '',
  category: product.category,
  subcategory: product.subcategory || '',
  categoryPath: product.categoryPath || [],
  productType: product.productType || '',
  tags: product.tags || [],
  slug: product.slug,
  image: publicImages(product)[0] || '',
  images: publicImages(product),
  price: product.price,
  compareAtPrice: publicCompareAtPrice(product, product.compareAtPrice),
  currency: product.currency || 'PKR',
  brand: product.brand || '',
  storeName: publicSellers.sellerFor(product).name,
  seller: publicSellers.sellerFor(product),
  sku: product.sku || null,
  // Cards need the options: such a product opens its page to choose one.
  variantsEnabled: Boolean(product.variantsEnabled),
  variants: publicVariants(product),
  stock: product.stock,
  inventoryMode: product.inventoryMode,
  availabilityStatus: product.availabilityStatus,
  allowArrangeOnRequest: product.allowArrangeOnRequest === true,
  ...(product.customDesign?.enabled ? { customDesign: { enabled: true, allowWhatsApp: product.customDesign.allowWhatsApp !== false } } : {}),
  rating: product.rating || 0,
  numReviews: product.numReviews || 0,
  createdAt: product.createdAt,
  productType: product.productType === 'DIGITAL' ? 'DIGITAL' : 'PHYSICAL',
  specifications: Array.isArray(product.specifications) ? product.specifications.filter(item => item.public !== false) : [],
  attributes: Array.isArray(product.attributes) ? product.attributes.filter(item => item.public !== false) : [],
  physicalConfiguration: product.productType === 'DIGITAL' || !product.physicalConfiguration ? null : { weight: product.physicalConfiguration.weight, weightUnit: product.physicalConfiguration.weightUnit, dimensions: product.physicalConfiguration.dimensions, warranty: product.physicalConfiguration.warranty, condition: product.physicalConfiguration.condition, shippingInfo: product.physicalConfiguration.shippingInfo, ownershipMode: product.physicalConfiguration.ownershipMode },
  digitalConfiguration: product.productType === 'DIGITAL' && product.digitalConfiguration ? { deliveryType: product.digitalConfiguration.deliveryType, version: product.digitalConfiguration.version, releaseNotes: product.digitalConfiguration.releaseNotes, supportedPlatforms: product.digitalConfiguration.supportedPlatforms, systemRequirements: product.digitalConfiguration.systemRequirements, licenseType: product.digitalConfiguration.licenseType, downloadLimit: product.digitalConfiguration.downloadLimit, accessDurationDays: product.digitalConfiguration.accessDurationDays, updatePolicy: product.digitalConfiguration.updatePolicy, instructions: product.digitalConfiguration.instructions, documentationUrl: product.digitalConfiguration.documentationUrl } : null,
});

// A search term matches at the start of a word ("ring" finds "Ring"/"Rings"
// but not "Earrings"), and punctuation/spaces inside names are optional
// ("mariab" or "maria b" find "Maria.B.", "asimjofa" finds "Asim Jofa").
const SEPARATOR = String.raw`[\s.'’&/-]?`;
const termPattern = term => {
  const chars = [...String(term).toLowerCase().replace(/[^a-z0-9]/g, '')];
  if (!chars.length) return null;
  return `(?:^|[^a-z0-9])${chars.map(escapeRegex).join(SEPARATOR)}`;
};
const fieldsMatch = pattern => ({ $or: searchableFields.map(field => ({ [field]: { $regex: pattern, $options: 'i' } })) });
// Every word must match; for multi-word queries the words written together
// also count ("gul ahmed" finds "GulAhmed").
const termsFilter = (query, terms) => {
  const all = { $and: terms.map(fieldsMatch) };
  const joined = terms.length > 1 ? termPattern(query.replace(/\s+/g, '')) : null;
  return joined ? { $or: [all, fieldsMatch(joined)] } : all;
};
const searchTerms = query => query.toLowerCase().split(/\s+/).map(termPattern).filter(Boolean);

const scoreProduct = (product, patterns) => {
  const name = String(product.name || '');
  const brand = String(product.brand || '');
  const haystack = searchableFields.map(field => Array.isArray(product[field]) ? product[field].join(' ') : String(product[field] || '')).join(' ');
  return patterns.reduce((score, pattern) => {
    const re = new RegExp(pattern, 'i');
    return score + (re.test(name) ? 25 : 0) + (re.test(brand) ? 15 : 0) + (re.test(haystack) ? 5 : 0);
  }, 0);
};

/**
 * @swagger
 * /api/search:
 *   get:
 *     summary: Search for products
 *     description: Retrieve a list of products that match the provided search query in their name or description. If no query is provided, it returns all products.
 *     tags:
 *       - Search
 *     parameters:
 *       - in: query
 *         name: q
 *         schema:
 *           type: string
 *         required: false
 *         description: The search query to match against product names or descriptions.
 *     responses:
 *       200:
 *         description: A list of products matching the search query.
 *         content:
 *           application/json:
 *             schema:
 *               type: array
 *               items:
 *                 type: object
 *                 properties:
 *                   _id:
 *                     type: string
 *                     description: The unique identifier for the product.
 *                   name:
 *                     type: string
 *                     description: The name of the product.
 *                   description:
 *                     type: string
 *                     description: The description of the product.
 *                   price:
 *                     type: number
 *                     format: float
 *                     description: The price of the product.
 *                   category:
 *                     type: string
 *                     description: The category of the product.
 *                   createdAt:
 *                     type: string
 *                     format: date-time
 *                     description: The date the product was created.
 *                   updatedAt:
 *                     type: string
 *                     format: date-time
 *                     description: The date the product was last updated.
 *       500:
 *         description: An internal server error occurred.
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                   description: A message describing the error.
 */
router.get('/', async (req, res) => {
  try {
    const query = normalizeQuery(req.query.q);
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const requestedLimit = Number.parseInt(req.query.limit, 10) || 12;
    const limit = Math.min(MAX_PAGE_SIZE, Math.max(1, requestedLimit));
    if (!query) return res.json({ products: [], total: 0, page, limit, pageSize: limit, totalPages: 0, hasMore: false, query: '' });

    const terms = searchTerms(query);
    if (!terms.length) return res.json({ products: [], total: 0, page, limit, pageSize: limit, totalPages: 0, hasMore: false, query });
    const filter = {
      status: 'active',
      price: { $gt: 0 },
      merchantHidden: { $ne: true },
      approvalStatus: { $in: [null, 'published'] },
      $or: [{ image: { $type: 'string', $ne: '' } }, { images: { $elemMatch: { $type: 'string', $ne: '' } } }],
      $and: [termsFilter(query, terms)],
    };
    const category = String(req.query.category || '').trim().slice(0, 80);
    if (category) filter.$and.push(category.includes('/') ? { categoryKeys: category.toLowerCase() } : { $or: [{ category }, { subcategory: category }, { categoryPath: category }, { categoryKeys: category.toLowerCase() }] });
    const categoryPathKey = String(req.query.categoryPath || '').trim().toLowerCase().slice(0, 300);
    if (categoryPathKey && /^[a-z0-9-]+(\/[a-z0-9-]+)*$/.test(categoryPathKey)) filter.$and.push(categoryPathCondition(categoryPathKey));
    if (req.query[publicSellers.STORE_FILTER]) filter.$and.push(req.query[publicSellers.STORE_FILTER]);
    if (req.query.featured === 'true') filter.$and.push({ $or: [{ featured: true }, { rating: { $gte: 4.5 } }] });
    if (req.query.availability === 'available') filter.$and.push({ $or: [{ inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER' }, { inventoryMode: { $in: ['AVAILABILITY_BASED', 'AVAILABILITY'] }, availabilityStatus: 'IN_STOCK' }, { inventoryMode: { $nin: ['SUPPLIER_BASED', 'AVAILABILITY_BASED', 'AVAILABILITY'] }, stock: { $gt: 0 } }] });
    const queryBuilder = Product.find(filter);
    const matches = typeof queryBuilder.select === 'function'
      ? await queryBuilder.select(PUBLIC_FIELDS).lean()
      : await queryBuilder;
    let ranked = matches
      .map(product => ({ product, score: scoreProduct(product, terms) }))
      .sort((a, b) => b.score - a.score || new Date(b.product.createdAt || 0) - new Date(a.product.createdAt || 0))
      .map(entry => entry.product);
    const sort = String(req.query.sort || 'relevance');
    if (sort === 'priceLow') ranked = ranked.sort((a, b) => (a.price || 0) - (b.price || 0));
    if (sort === 'priceHigh') ranked = ranked.sort((a, b) => (b.price || 0) - (a.price || 0));
    if (sort === 'rating') ranked = ranked.sort((a, b) => (b.rating || 0) - (a.rating || 0) || new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    if (sort === 'newest') ranked = ranked.sort((a, b) => new Date(b.createdAt || 0) - new Date(a.createdAt || 0));
    const total = ranked.length;
    const start = (page - 1) * limit;
    const totalPages = Math.ceil(total / limit);
    res.json({ products: ranked.slice(start, start + limit).map(publicProduct), total, page, limit, pageSize: limit, totalPages, hasMore: page < totalPages, query });
  } catch (error) {
    console.error('Error searching products:', error);
    res.status(500).json({ error: 'An error occurred during the search.' });
  }
});

module.exports = router;
