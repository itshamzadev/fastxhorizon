/**
 * Import the 7 KAMS Botanics Beauty & Personal Care products into the LOCAL
 * database, and create the Beauty & Personal Care category tree.
 *
 *   node scripts/import-kams-botanics-local.js <imageDir>            # dry run
 *   node scripts/import-kams-botanics-local.js <imageDir> --apply    # write
 *
 * - Refuses to run against a non-local MongoDB.
 * - Idempotent: categories are matched by path, products by supplierKey.
 * - SKUs use the global FASTXHORIZON sequence (sku_counters/FXH_GLOBAL):
 *   FXH-FXH-KB-<number>, numbers unique across all FXH-FXH-* SKUs.
 * - Images: the untouched source is kept under media/originals, a WebP display
 *   copy (q84) under media/products, and all responsive WebP widths are
 *   pre-generated with the existing media-variant pipeline.
 * - Opening stock is recorded as an ADJUSTMENT inventory transaction.
 * - Only label information visible on the supplied images is used. Ingredients,
 *   directions, warnings, manufacturer and expiry are NOT on the images and are
 *   therefore not published.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const mongoose = require('mongoose');
const Product = require('../models/product');
const Category = require('../models/category');
const InventoryTransaction = require('../models/inventoryTransaction');

const APPLY = process.argv.includes('--apply');
const SOURCE_DIR = process.argv[2] && !process.argv[2].startsWith('--') ? path.resolve(process.argv[2]) : null;
const MONGO_URI = process.env.MONGO_URI || '';
const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'media'));
process.env.MEDIA_STORAGE_ROOT = MEDIA_ROOT; // the variant service reads it at require time
const { ALLOWED_WIDTHS, ensureVariant } = require('../services/mediaVariants');

const BRAND = 'KAMS Botanics';
const SOURCE_FORMAT = 'FXH_KAMS_BOTANICS_2026';
const SKU_CODE = 'KB';
const STOCK_REASON = 'Opening stock: KAMS Botanics local import';

// ── Category tree ───────────────────────────────────────────────────────────
// `image` names a product handle whose image represents the category.
const CATEGORIES = [
  { path: 'beauty-personal-care', name: 'Beauty & Personal Care', sortOrder: 40, image: 'milk-thistle-glow-serum',
    description: 'Skin care, hair care and personal care essentials.',
    filters: [{ key: 'brand', label: 'Brand', source: 'brand' }, { key: 'collection', label: 'Collection', source: 'specification' }, { key: 'skin_type', label: 'Skin type', source: 'specification' }] },
  { path: 'beauty-personal-care/skin-care', name: 'Skin Care', sortOrder: 10, image: 'milk-thistle-fresh-glow-toner', description: 'Face serums, toners and masks.' },
  { path: 'beauty-personal-care/skin-care/face-serums', name: 'Face Serums', sortOrder: 10, image: 'acne-clear-serum', description: 'Facial serums for everyday skincare routines.' },
  { path: 'beauty-personal-care/skin-care/face-toners', name: 'Face Toners', sortOrder: 20, image: 'acne-toner', description: 'Facial toners to follow cleansing.' },
  { path: 'beauty-personal-care/skin-care/face-masks', name: 'Face Masks', sortOrder: 30, image: 'milk-thistle-restore-skin-mask', description: 'Facial masks for a dedicated skincare routine.' },
  { path: 'beauty-personal-care/hair-care', name: 'Hair Care', sortOrder: 20, image: 'blue-rays-regrowth-hair-serum', description: 'Hair care products.' },
  { path: 'beauty-personal-care/hair-care/hair-serums', name: 'Hair Serums', sortOrder: 10, image: 'blue-rays-regrowth-hair-serum', description: 'Hair serums.' },
  { path: 'beauty-personal-care/intimate-care', name: 'Intimate Care', sortOrder: 30, image: 'intimate-v-drops', description: 'Feminine personal care.' },
];

// ── Products (prices and stock supplied by the owner) ───────────────────────
const BEFORE_USE = [
  'Before use',
  '• Read the full product label, including ingredients, directions and any warnings, before use.',
  "• Follow the manufacturer's directions.",
  '• Packaging design may vary slightly from the images shown.',
];

const PRODUCTS = [
  {
    file: 'Acne Clear Serum', handle: 'acne-clear-serum', price: 1450, stock: 10,
    name: 'KAMS Botanics Acne Clear Serum', leaf: 'beauty-personal-care/skin-care/face-serums', collection: 'Anti-Blemish Series',
    size: '30 ml', skinType: null, packaging: 'Pump bottle with outer box', packName: 'Echinacea Acne Clear Serum',
    short: 'A facial serum designed for blemish-prone skin and everyday skincare routines.',
    long: "Complete your skincare routine with KAMS Botanics Acne Clear Serum, part of the brand's anti-blemish collection. Designed for targeted facial care, this serum is intended for customers concerned about blemishes and the appearance of uneven skin.",
    highlights: ['Anti-blemish skincare collection', 'Facial serum', 'Designed for blemish-prone skincare routines', 'Convenient pump bottle packaging'],
    alt: 'KAMS Botanics Acne Clear Serum, 30 ml pump bottle shown with its orange box',
    seoDescription: 'Shop KAMS Botanics Acne Clear Serum (30 ml), a facial serum from the Anti-Blemish Series for blemish-prone skincare routines. Delivery across Pakistan.',
    tags: ['acne clear serum', 'face serum', 'serum', 'anti-blemish', 'blemish-prone skin', 'echinacea'],
  },
  {
    file: 'Glow Toner', handle: 'milk-thistle-fresh-glow-toner', price: 1300, stock: 10,
    name: 'KAMS Botanics Milk Thistle Fresh Glow Toner', leaf: 'beauty-personal-care/skin-care/face-toners', collection: 'Brightening Series',
    size: '100 ml', skinType: 'All skin types', packaging: 'Bottle with flip-top cap and outer box', packName: 'Milk Thistle Fresh Glow Toner',
    short: 'A milk thistle facial toner designed to complement a fresh and radiant-looking skincare routine.',
    long: 'Refresh your skincare collection with KAMS Botanics Fresh Glow Toner from the Milk Thistle Brightening Series. This facial toner is intended to complement cleansing and facial skincare routines for a fresh, well-cared-for appearance.',
    highlights: ['Milk Thistle collection', 'Brightening skincare series', 'Facial toner', 'Suitable as a skincare routine step, according to label directions'],
    alt: 'KAMS Botanics Milk Thistle Fresh Glow Toner, 100 ml bottle shown with its purple box',
    seoDescription: 'Shop KAMS Botanics Milk Thistle Fresh Glow Toner (100 ml), a facial toner from the Brightening Series, labelled for all skin types. Delivery across Pakistan.',
    tags: ['glow toner', 'fresh glow toner', 'face toner', 'toner', 'milk thistle', 'brightening'],
  },
  {
    file: 'Glow Serum', handle: 'milk-thistle-glow-serum', price: 1450, stock: 10,
    name: 'KAMS Botanics Milk Thistle Glow Serum', leaf: 'beauty-personal-care/skin-care/face-serums', collection: 'Brightening Series',
    size: '30 ml', skinType: 'All skin types', packaging: 'Pump bottle with outer box', packName: 'Milk Thistle Super Glow Serum',
    short: 'A facial glow serum from the KAMS Botanics Milk Thistle skincare collection.',
    long: "Discover KAMS Botanics Milk Thistle Glow Serum, part of the brand's brightening skincare range. Designed for facial care routines focused on a radiant-looking complexion, this serum complements the other products in the Milk Thistle collection.",
    highlights: ['Milk Thistle collection', 'Facial glow serum', 'Brightening skincare series', 'Pump bottle packaging'],
    alt: 'KAMS Botanics Milk Thistle Glow Serum, 30 ml pump bottle shown with its purple box',
    seoDescription: 'Shop KAMS Botanics Milk Thistle Glow Serum (30 ml), a facial serum from the Brightening Series, labelled for all skin types. Delivery across Pakistan.',
    tags: ['glow serum', 'super glow serum', 'face serum', 'serum', 'milk thistle', 'brightening'],
  },
  {
    file: 'V Drops', handle: 'intimate-v-drops', price: 950, stock: 10,
    name: 'KAMS Botanics Intimate V Drops', leaf: 'beauty-personal-care/intimate-care', collection: 'Femme Care',
    size: '50 ml', skinType: null, packaging: 'Bottle with flip-top cap and outer box', packName: 'Lilium Intimate V Drops',
    short: 'A specialized personal care product from the KAMS Botanics feminine care collection.',
    long: "KAMS Botanics Intimate V Drops are a feminine personal care product. Customers should carefully review the original packaging, ingredients, intended application, and manufacturer's instructions before use.",
    highlights: ['Feminine personal care collection', 'Compact bottle packaging', 'Follow manufacturer-provided directions'],
    alt: 'KAMS Botanics Lilium Intimate V Drops, 50 ml bottle shown with its pink box',
    seoDescription: "KAMS Botanics Intimate V Drops (50 ml), a feminine personal care product from the Femme Care range. Review the label and manufacturer's directions before use.",
    tags: ['v drops', 'intimate care', 'feminine care', 'femme care', 'personal care', 'lilium'],
  },
  {
    file: 'Blue Rays Hiar Oil', handle: 'blue-rays-regrowth-hair-serum', price: 750, stock: 10,
    name: 'KAMS Botanics Blue Rays Regrowth Hair Serum', leaf: 'beauty-personal-care/hair-care/hair-serums', collection: 'Blue Rays',
    size: '30 ml', skinType: null, packaging: 'Applicator bottle with outer box', packName: 'Blue Rays Formula Regrowth Hair Serum',
    short: 'A specialized hair serum from the KAMS Botanics Blue Rays hair care collection.',
    long: "Add KAMS Botanics Blue Rays Regrowth Hair Serum to your hair care collection. Presented in compact applicator-style packaging, this product is intended for hair care according to the manufacturer's instructions.",
    highlights: ['Blue Rays hair care collection', 'Hair serum', 'Convenient applicator bottle', 'Specialized hair care product'],
    note: '"Regrowth" is part of the product name as printed on the packaging. It is not a promise of hair regrowth, and this product is not presented as a treatment for hair loss.',
    alt: 'KAMS Botanics Blue Rays Regrowth Hair Serum, 30 ml applicator bottle shown with its blue box',
    seoDescription: "KAMS Botanics Blue Rays Regrowth Hair Serum (30 ml) in a compact applicator bottle, a hair care product to use as directed by the manufacturer.",
    tags: ['hair serum', 'blue rays', 'hair care', 'hair oil', 'regrowth hair serum'],
  },
  {
    file: 'Skin Mask', handle: 'milk-thistle-restore-skin-mask', price: 750, stock: 10,
    name: 'KAMS Botanics Milk Thistle Restore Skin Mask', leaf: 'beauty-personal-care/skin-care/face-masks', collection: 'Brightening Series',
    size: '150 g', skinType: 'Normal to oily skin', packaging: 'Jar with outer box', packName: 'Milk Thistle Restore Skin Mask',
    short: 'A facial skin mask from the KAMS Botanics Milk Thistle skincare collection.',
    long: "Enhance your facial care routine with KAMS Botanics Milk Thistle Restore Skin Mask. Part of the brand's brightening collection, this mask complements a dedicated skincare routine focused on a fresh and well-cared-for appearance.",
    highlights: ['Milk Thistle collection', 'Facial skincare mask', 'Brightening skincare series', 'Jar packaging'],
    alt: 'KAMS Botanics Milk Thistle Restore Skin Mask, 150 g jar shown with its purple box',
    seoDescription: 'Shop KAMS Botanics Milk Thistle Restore Skin Mask (150 g), a facial mask from the Brightening Series, labelled for normal to oily skin. Delivery across Pakistan.',
    tags: ['skin mask', 'face mask', 'restore skin mask', 'mask', 'milk thistle', 'brightening'],
  },
  {
    file: 'Acne Toner', handle: 'acne-toner', price: 1300, stock: 10,
    name: 'KAMS Botanics Acne Toner', leaf: 'beauty-personal-care/skin-care/face-toners', collection: 'Anti-Blemish Series',
    size: '100 ml', skinType: 'Acne-prone, oily skin', packaging: 'Bottle with flip-top cap and outer box', packName: 'Echinacea Post Acne Toner',
    short: 'A facial toner designed for skincare routines focused on blemish-prone skin.',
    long: "KAMS Botanics Acne Toner is part of the brand's anti-blemish skincare collection. Designed to complement facial cleansing and skincare routines, this toner can be paired with other products from the collection according to the manufacturer's directions.",
    highlights: ['Anti-blemish skincare collection', 'Facial toner', 'Designed for blemish-prone skincare routines', 'Bottle packaging'],
    alt: 'KAMS Botanics Acne Toner, 100 ml bottle shown with its orange box',
    seoDescription: 'Shop KAMS Botanics Acne Toner (100 ml), a facial toner from the Anti-Blemish Series, labelled for acne-prone, oily skin. Delivery across Pakistan.',
    tags: ['acne toner', 'post acne toner', 'face toner', 'toner', 'anti-blemish', 'blemish-prone skin', 'echinacea'],
  },
];

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const slugify = s => s.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function assertLocal() {
  let host;
  try { host = new URL(MONGO_URI).hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`Refusing to run: MONGO_URI is not a local database (${host || 'unset'}).`);
}

function findSource(base) {
  const match = fs.readdirSync(SOURCE_DIR).find(f => path.parse(f).name.toLowerCase() === base.toLowerCase() && /\.(png|jpe?g|webp|avif|tiff?)$/i.test(f));
  if (!match) throw new Error(`Missing image "${base}" in ${SOURCE_DIR}`);
  return path.join(SOURCE_DIR, match);
}

async function prepareImage(file, created) {
  const buffer = fs.readFileSync(file);
  const meta = await sharp(buffer, { failOn: 'error' }).metadata();
  const hash = sha256(buffer);
  const filename = `${hash}.webp`;
  const publicPath = path.join(MEDIA_ROOT, 'products', filename);
  const originalPath = path.join(MEDIA_ROOT, 'originals', `${hash}${path.extname(file).toLowerCase()}`);
  if (APPLY) {
    fs.mkdirSync(path.dirname(publicPath), { recursive: true });
    fs.mkdirSync(path.dirname(originalPath), { recursive: true });
    if (!fs.existsSync(originalPath)) { fs.writeFileSync(originalPath, buffer, { flag: 'wx' }); created.push(originalPath); }
    if (!fs.existsSync(publicPath)) {
      const webp = await sharp(buffer, { failOn: 'error' }).rotate().webp({ quality: 84, effort: 5 }).toBuffer();
      fs.writeFileSync(publicPath, webp, { flag: 'wx' }); created.push(publicPath);
    }
    for (const width of ALLOWED_WIDTHS) await ensureVariant(filename, width, 'webp');
  }
  return { url: `/media/products/${filename}`, width: meta.width, height: meta.height, source: file, sourceBytes: buffer.length, sha256: hash };
}

/** Numbers already used by FXH-FXH-<CODE>-#### SKUs (global sequence). */
async function skuState(db) {
  const used = new Set(); let highest = 0;
  for (const row of await db.collection('products').find({}, { projection: { sku: 1, 'variants.sku': 1 } }).toArray()) {
    for (const sku of [row.sku, ...(row.variants || []).map(v => v.sku)]) {
      const m = String(sku || '').match(/^FXH-FXH-[A-Z]+-([0-9]{4,})$/);
      if (m) { const n = Number(m[1]); used.add(n); highest = Math.max(highest, n); }
    }
  }
  const counter = await db.collection('sku_counters').findOne({ _id: 'FXH_GLOBAL' });
  return { used, highest: Math.max(highest, Number(counter?.value) || 0) };
}

function buildDoc(p, sku, image, leafChain) {
  const spec = (key, label, value, order) => ({ key, label, value, type: 'text', unit: '', public: true, order });
  const details = [
    `• Size: ${p.size} (as printed on the packaging)`,
    p.skinType ? `• Skin type: ${p.skinType} (as printed on the packaging)` : null,
    `• Packaging: ${p.packaging}`,
    `• Name on packaging: ${p.packName}`,
  ].filter(Boolean);
  const longDescription = [
    p.long, '',
    'Highlights', ...p.highlights.map(h => `• ${h}`), '',
    'Product details', ...details, '',
    ...(p.note ? ['Please note', `• ${p.note}`, ''] : []),
    ...BEFORE_USE,
  ].join('\n');
  const specs = [
    spec('size', 'Size', p.size, 0),
    ...(p.skinType ? [spec('skin_type', 'Skin type', p.skinType, 1)] : []),
    spec('collection', 'Collection', p.collection, 2),
    spec('packaging', 'Packaging', p.packaging, 3),
    spec('name_on_packaging', 'Name on packaging', p.packName, 4),
  ];
  const sizeSlug = p.size.replace(/\s+/g, '').toLowerCase();
  return {
    name: p.name, description: longDescription, shortDescription: p.short, longDescription,
    price: p.price, compareAtPrice: null, currency: 'PKR',
    sellingPrice: p.price, draftSellingPrice: p.price, pricingStatus: 'MANUAL_OVERRIDE', lastPriceReviewAt: new Date(),
    category: leafChain[0].name, subcategory: leafChain[1] ? leafChain[1].name : '',
    categoryPath: leafChain.map(c => c.name), categoryId: leafChain[leafChain.length - 1]._id, categoryKeys: leafChain.map(c => c.path),
    productType: 'PHYSICAL', storeName: 'FASTXHORIZON', status: 'active',
    stock: p.stock, inventoryMode: 'NUMERIC', availabilityStatus: p.stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK', allowArrangeOnRequest: false,
    brand: BRAND, supplierName: BRAND, sku,
    supplierKey: `${SOURCE_FORMAT}:${p.handle}`, sourceHandle: p.handle, sourceFormat: SOURCE_FORMAT, sourcePublished: 'active',
    slug: slugify(`${BRAND} ${p.name.replace(/^KAMS Botanics\s+/i, '')} ${sizeSlug}`),
    image: image.url, images: [image.url], imageAlt: p.alt,
    tags: [...new Set(['kams botanics', 'kams', ...p.tags, p.collection.toLowerCase(), ...leafChain.map(c => c.name.toLowerCase())])],
    specifications: specs,
    seo: { title: `${p.name} ${p.size.replace(/\s+/g, '')} | FASTXHORIZON`.slice(0, 160), description: p.seoDescription.slice(0, 320), canonicalPath: '' },
    physicalConfiguration: { condition: 'new', ownershipMode: 'PURCHASED' },
  };
}

(async () => {
  if (!SOURCE_DIR) throw new Error('Usage: node scripts/import-kams-botanics-local.js <imageDir> [--apply]');
  assertLocal();
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const report = { mode: APPLY ? 'apply' : 'dry-run', categories: [], products: [], skipped: [], conflicts: [], before: {}, after: {} };
  report.before.products = await db.collection('products').countDocuments();
  report.before.categories = await db.collection('categories').countDocuments();

  const createdFiles = []; const createdCategoryIds = []; const createdProductIds = []; const createdTxIds = [];
  try {
    // Images first, so a bad file aborts before any database write.
    const images = new Map();
    for (const p of PRODUCTS) images.set(p.handle, await prepareImage(findSource(p.file), createdFiles));

    // Categories (parents before children), reused when they already exist.
    const byPath = new Map();
    for (const c of CATEGORIES) {
      const parts = c.path.split('/');
      const slug = parts[parts.length - 1];
      const parentPath = parts.slice(0, -1).join('/') || null;
      const parent = parentPath ? byPath.get(parentPath) : null;
      let existing = await Category.findOne({ path: c.path }).lean();
      if (existing) { report.categories.push({ path: c.path, action: 'reused' }); byPath.set(c.path, existing); continue; }
      const doc = {
        name: c.name, slug, parentSlug: parentPath, parentId: parent ? parent._id : null, path: c.path,
        ancestors: parent ? [...(parent.ancestors || []), { _id: parent._id, name: parent.name, slug: parent.slug, path: parent.path }] : [],
        level: parts.length - 1, sortOrder: c.sortOrder, description: c.description, image: images.get(c.image).url, active: true,
        ...(c.filters ? { filters: c.filters } : {}),
      };
      if (APPLY) { const saved = await Category.create(doc); createdCategoryIds.push(saved._id); byPath.set(c.path, saved.toObject()); }
      else byPath.set(c.path, { ...doc, _id: new mongoose.Types.ObjectId() });
      report.categories.push({ path: c.path, action: APPLY ? 'created' : 'would create', image: doc.image });
    }

    // SKU allocation from the global sequence.
    const pending = [];
    for (const p of PRODUCTS) {
      const existing = await Product.findOne({ supplierKey: `${SOURCE_FORMAT}:${p.handle}` }).select('_id sku').lean();
      if (existing) report.skipped.push({ handle: p.handle, sku: existing.sku, reason: 'already imported' });
      else pending.push(p);
    }
    const state = await skuState(db);
    const numbers = []; let candidate = state.highest + 1;
    while (numbers.length < pending.length) { if (!state.used.has(candidate)) numbers.push(candidate); candidate += 1; }

    const docs = [];
    for (const [i, p] of pending.entries()) {
      const chainPaths = p.leaf.split('/').map((_, idx, arr) => arr.slice(0, idx + 1).join('/'));
      const chain = chainPaths.map(cp => byPath.get(cp));
      if (chain.some(c => !c)) throw new Error(`Category chain missing for ${p.leaf}`);
      const doc = buildDoc(p, `FXH-FXH-${SKU_CODE}-${String(numbers[i]).padStart(4, '0')}`, images.get(p.handle), chain);
      const clash = await Product.findOne({ $or: [{ sku: doc.sku }, { 'variants.sku': doc.sku }, { slug: doc.slug }, { name: doc.name }] }).select('_id sku slug name').lean();
      if (clash) { report.conflicts.push({ handle: p.handle, sku: doc.sku, slug: doc.slug, clashesWith: String(clash._id) }); continue; }
      await new Product(doc).validate();
      docs.push(doc);
    }
    if (report.conflicts.length) throw new Error(`Conflicts found, nothing written: ${JSON.stringify(report.conflicts)}`);

    if (APPLY && docs.length) {
      const counter = db.collection('sku_counters');
      await counter.updateOne({ _id: 'FXH_GLOBAL' }, { $max: { value: state.highest } }, { upsert: true });
      const reserved = await counter.findOneAndUpdate({ _id: 'FXH_GLOBAL' }, { $inc: { value: docs.length } }, { returnDocument: 'after' });
      const value = reserved && reserved.value && reserved.value.value !== undefined ? reserved.value.value : reserved.value;
      if (value - docs.length + 1 !== numbers[0]) throw new Error('SKU sequence changed during allocation; nothing written, retry.');
      for (const doc of docs) {
        const saved = await Product.create(doc);
        createdProductIds.push(saved._id);
        const tx = await InventoryTransaction.create({ eventId: `opening-${saved.sku}`, productId: saved._id, type: 'ADJUSTMENT', quantity: saved.stock, stockBefore: 0, stockAfter: saved.stock, referenceId: String(saved._id), reason: STOCK_REASON, metadata: { source: SOURCE_FORMAT } });
        createdTxIds.push(tx._id);
      }
    }
    for (const doc of docs) {
      const img = images.get(doc.sourceHandle);
      report.products.push({ name: doc.name, sku: doc.sku, slug: doc.slug, price: doc.price, stock: doc.stock, category: doc.categoryPath.join(' > '), image: doc.image, source: img.source, sourceSize: `${img.width}x${img.height}` });
    }
  } catch (error) {
    if (APPLY) {
      if (createdTxIds.length) await InventoryTransaction.deleteMany({ _id: { $in: createdTxIds } });
      if (createdProductIds.length) await Product.deleteMany({ _id: { $in: createdProductIds } });
      if (createdCategoryIds.length) await Category.deleteMany({ _id: { $in: createdCategoryIds } });
      for (const f of createdFiles) fs.rmSync(f, { force: true });
    }
    throw error;
  }
  report.after.products = await db.collection('products').countDocuments();
  report.after.categories = await db.collection('categories').countDocuments();
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async err => { console.error('Import failed:', err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
