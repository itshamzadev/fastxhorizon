/**
 * Add the "Custom Printed Sublimation Mug" (customer's own design) to the
 * LOCAL database, with a Personalized Gifts > Custom Mugs category.
 *
 *   node scripts/import-custom-mug-local.js <imageDir>            # dry run
 *   node scripts/import-custom-mug-local.js <imageDir> --apply    # write
 *
 * <imageDir> holds mug-1 … mug-4 (jpg/png/webp), in gallery order.
 *
 * - Refuses to run against a non-local MongoDB. Idempotent (supplierKey).
 * - SKU from the global FASTXHORIZON sequence: FXH-FXH-MUG-<number>.
 * - Images: untouched original in media/originals, WebP q84 in media/products,
 *   responsive widths pre-generated (same pipeline as other imports).
 * - Made to order: SUPPLIER_BASED / AVAILABLE_TO_ORDER, no stock number.
 * - customDesign.enabled: every order line must carry the customer's design
 *   (upload or "send on WhatsApp").
 * - No size, capacity or care claims are published (not supplied).
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const mongoose = require('mongoose');
const Product = require('../models/product');
const Category = require('../models/category');

const APPLY = process.argv.includes('--apply');
const SOURCE_DIR = process.argv[2] && !process.argv[2].startsWith('--') ? path.resolve(process.argv[2]) : null;
const MONGO_URI = process.env.MONGO_URI || '';
const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'media'));
process.env.MEDIA_STORAGE_ROOT = MEDIA_ROOT;
const { ALLOWED_WIDTHS, ensureVariant } = require('../services/mediaVariants');

const SOURCE_FORMAT = 'FXH_CUSTOM_MUG_2026';
const HANDLE = 'custom-sublimation-mug';
const SKU_CODE = 'MUG';
const PRICE = 700;

const CATEGORIES = [
  { path: 'personalized-gifts', name: 'Personalized Gifts', sortOrder: 50, description: 'Gifts printed with your own photo, name, logo or design.' },
  { path: 'personalized-gifts/custom-mugs', name: 'Custom Mugs', sortOrder: 10, description: 'Mugs printed with your own design.' },
];

const IMAGES = [
  { file: 'mug-1', alt: 'Stack of white mugs printed with a company logo, an example of a custom printed mug order' },
  { file: 'mug-2', alt: 'White mug printed with a purple "Let\'s Write Our Story" design, an example of a custom printed mug' },
  { file: 'mug-3', alt: 'White mug with a leopard-print pumpkin design, an example of a custom printed mug' },
  { file: 'mug-4', alt: 'Stacked white mugs printed with a company logo, an example of a corporate custom mug order' },
];

const NAME = 'Custom Printed Sublimation Mug (Your Own Design)';
const SHORT = 'A white ceramic mug printed with your own photo, logo, name or artwork using sublimation printing. PKR 700 per mug.';
const LONG = [
  'Turn a favourite photo, a quote, your name or your company logo into a mug. We print your design on a white ceramic mug using sublimation printing, made to order for you.',
  '',
  'How to order',
  '• Upload your image on this page, or choose "Send on WhatsApp" and send it after you place your order.',
  '• Choose how many mugs you want with the same design. For a different design, add the mug to your bag again with the other image.',
  '• Printing starts after your order is confirmed and we have your design.',
  '',
  'For a sharp print',
  '• Send the original photo or design file (JPG, PNG or WebP, up to 25 MB). Uploaded files reach us in full quality.',
  '• Screenshots and images sent as WhatsApp photos are compressed and can print blurry. On WhatsApp, send the file as a Document.',
  '',
  'Product details',
  '• Price: PKR 700 per mug',
  '• Mug: white ceramic',
  '• Printing: sublimation',
  '• Made to order with your design',
  '',
  'Please note',
  '• The photos show example designs. Your mug is printed with the design you send.',
  '• Please send only images you have the right to print (your own photos, your own logo, or artwork you have permission to use).',
].join('\n');

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

function assertLocal() {
  let host;
  try { host = new URL(MONGO_URI).hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`Refusing to run: MONGO_URI is not a local database (${host || 'unset'}).`);
}

function findSource(base) {
  const match = fs.readdirSync(SOURCE_DIR).find(f => path.parse(f).name.toLowerCase() === base && /\.(png|jpe?g|webp)$/i.test(f));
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
      const webp = await sharp(buffer, { failOn: 'error' }).rotate().flatten({ background: '#ffffff' }).webp({ quality: 84, effort: 5 }).toBuffer();
      fs.writeFileSync(publicPath, webp, { flag: 'wx' }); created.push(publicPath);
    }
    for (const width of ALLOWED_WIDTHS) await ensureVariant(filename, width, 'webp');
  }
  return { url: `/media/products/${filename}`, width: meta.width, height: meta.height, source: path.basename(file) };
}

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

(async () => {
  if (!SOURCE_DIR) throw new Error('Usage: node scripts/import-custom-mug-local.js <imageDir> [--apply]');
  assertLocal();
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const report = { mode: APPLY ? 'apply' : 'dry-run', categories: [], product: null, images: [] };
  const createdFiles = []; const createdCategoryIds = []; let createdProductId = null;
  try {
    const existing = await Product.findOne({ supplierKey: `${SOURCE_FORMAT}:${HANDLE}` }).select('_id sku').lean();
    if (existing) { report.product = { skipped: 'already imported', sku: existing.sku }; console.log(JSON.stringify(report, null, 2)); await mongoose.disconnect(); return; }

    const images = [];
    for (const img of IMAGES) images.push({ ...(await prepareImage(findSource(img.file), createdFiles)), alt: img.alt });
    report.images = images.map(i => ({ source: i.source, size: `${i.width}x${i.height}`, url: i.url }));

    const byPath = new Map();
    for (const c of CATEGORIES) {
      const parts = c.path.split('/');
      const parentPath = parts.slice(0, -1).join('/') || null;
      const parent = parentPath ? byPath.get(parentPath) : null;
      const found = await Category.findOne({ path: c.path }).lean();
      if (found) { byPath.set(c.path, found); report.categories.push({ path: c.path, action: 'reused' }); continue; }
      const doc = {
        name: c.name, slug: parts[parts.length - 1], parentSlug: parentPath, parentId: parent ? parent._id : null, path: c.path,
        ancestors: parent ? [...(parent.ancestors || []), { _id: parent._id, name: parent.name, slug: parent.slug, path: parent.path }] : [],
        level: parts.length - 1, sortOrder: c.sortOrder, description: c.description, image: images[0].url, active: true,
      };
      if (APPLY) { const saved = await Category.create(doc); createdCategoryIds.push(saved._id); byPath.set(c.path, saved.toObject()); }
      else byPath.set(c.path, { ...doc, _id: new mongoose.Types.ObjectId() });
      report.categories.push({ path: c.path, action: APPLY ? 'created' : 'would create' });
    }
    const chain = CATEGORIES.map(c => byPath.get(c.path));

    const state = await skuState(db);
    let number = state.highest + 1;
    while (state.used.has(number)) number += 1;
    const sku = `FXH-FXH-${SKU_CODE}-${String(number).padStart(4, '0')}`;
    const spec = (key, label, value, order) => ({ key, label, value, type: 'text', unit: '', public: true, order });
    const doc = {
      name: NAME, description: LONG, shortDescription: SHORT, longDescription: LONG,
      price: PRICE, compareAtPrice: null, currency: 'PKR',
      sellingPrice: PRICE, draftSellingPrice: PRICE, pricingStatus: 'MANUAL_OVERRIDE', lastPriceReviewAt: new Date(),
      category: chain[0].name, subcategory: chain[1].name,
      categoryPath: chain.map(c => c.name), categoryId: chain[chain.length - 1]._id, categoryKeys: chain.map(c => c.path),
      productType: 'PHYSICAL', storeName: 'FASTXHORIZON', status: 'active',
      stock: 0, inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER', allowArrangeOnRequest: false,
      customDesign: { enabled: true, allowWhatsApp: true, instructions: 'Upload your photo, logo or artwork, or send it on WhatsApp after you order. We print it on your mug.' },
      brand: 'FASTXHORIZON', supplierName: 'FASTXHORIZON', sku,
      supplierKey: `${SOURCE_FORMAT}:${HANDLE}`, sourceHandle: HANDLE, sourceFormat: SOURCE_FORMAT, sourcePublished: 'active',
      slug: 'custom-printed-sublimation-mug',
      image: images[0].url, images: images.map(i => i.url), imageAlt: images[0].alt,
      tags: ['custom mug', 'printed mug', 'sublimation mug', 'photo mug', 'logo mug', 'personalized mug', 'personalised gift', 'corporate gift', 'mug', 'personalized gifts', 'custom mugs'],
      specifications: [
        spec('mug', 'Mug', 'White ceramic', 0),
        spec('printing', 'Printing', 'Sublimation', 1),
        spec('design', 'Design', 'Your own (upload or WhatsApp)', 2),
        spec('price_per_mug', 'Price', 'PKR 700 per mug', 3),
      ],
      seo: { title: 'Custom Printed Mug with Your Photo or Logo | FASTXHORIZON', description: 'Order a white ceramic sublimation mug printed with your own photo, logo or design for PKR 700 per mug. Upload your image or send it on WhatsApp. Delivery across Pakistan.', canonicalPath: '' },
      physicalConfiguration: { condition: 'new', ownershipMode: 'PURCHASED' },
    };
    const clash = await Product.findOne({ $or: [{ sku }, { 'variants.sku': sku }, { slug: doc.slug }, { name: doc.name }] }).select('_id').lean();
    if (clash) throw new Error(`Conflict with product ${clash._id} (sku/slug/name).`);
    await new Product(doc).validate();

    if (APPLY) {
      const counter = db.collection('sku_counters');
      await counter.updateOne({ _id: 'FXH_GLOBAL' }, { $max: { value: state.highest } }, { upsert: true });
      const reserved = await counter.findOneAndUpdate({ _id: 'FXH_GLOBAL' }, { $inc: { value: 1 } }, { returnDocument: 'after' });
      const value = reserved && reserved.value && reserved.value.value !== undefined ? reserved.value.value : reserved.value;
      if (value !== number) throw new Error(`SKU sequence changed during allocation (${value} != ${number}); nothing written, retry.`);
      const saved = await Product.create(doc);
      createdProductId = saved._id;
      report.product = { id: String(saved._id), name: saved.name, sku: saved.sku, slug: saved.slug, price: saved.price, category: doc.categoryPath.join(' > '), images: doc.images.length };
    } else {
      report.product = { name: doc.name, sku, slug: doc.slug, price: doc.price, category: doc.categoryPath.join(' > '), images: doc.images.length };
    }
  } catch (error) {
    if (APPLY) {
      if (createdProductId) await Product.deleteOne({ _id: createdProductId });
      if (createdCategoryIds.length) await Category.deleteMany({ _id: { $in: createdCategoryIds } });
      for (const f of createdFiles) fs.rmSync(f, { force: true });
    }
    throw error;
  }
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async err => { console.error('Import failed:', err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
