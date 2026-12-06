/**
 * Import 4 more ORIENT's by AU Dhanak suits into the LOCAL database, matching
 * the existing ORIENT's by AU DHANAK listings exactly (name, PKR 3,000 with
 * compare-at PKR 6,350, stock 1, same description, Fabric = DHANAK, single
 * variant, Unstitched Suits category).
 *
 *   node scripts/import-orient-dhanak-batch2-local.js <imageDir>            # dry run
 *   node scripts/import-orient-dhanak-batch2-local.js <imageDir> --apply    # write
 *
 * <imageDir> holds 1.png … 4.png. Idempotent by supplierKey; SKUs from the
 * global FXH-FXH sequence (code BN, same as the existing ORIENT's items).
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
process.env.MEDIA_STORAGE_ROOT = MEDIA_ROOT;
const { ALLOWED_WIDTHS, ensureVariant } = require('../services/mediaVariants');

const BRAND = "ORIENT's by AU";
const NAME = "ORIENT's by AU DHANAK";
const PRICE = 3000;
const COMPARE_AT = 6350;
const STOCK = 1;
const SOURCE_FORMAT = 'FXH_ORIENT_DHANAK_2026_B2';
const SKU_CODE = 'BN';
const LEAF_PATH = 'clothing/women/suits/unstitched-suits';
const DESCRIPTION = ['PREMIUM UNSTITCHED DHANAK', '', 'SHIRT:', 'PRINTED PREMIUM DHANAK', '', 'DUPATTA:', 'PRINTED PREMIUM DHANAK', '', 'TROUSER:', 'DYED PREMIUM DHANAK'].join('\n');

const PRODUCTS = [
  { file: '1.png', handle: 'black-paisley-floral', alt: "ORIENT's by AU printed Dhanak 3-piece suit in black with maroon and gold paisley florals" },
  { file: '2.png', handle: 'teal-buti-stripe', alt: "ORIENT's by AU printed Dhanak 3-piece suit in teal with navy and white striped dupatta" },
  { file: '3.png', handle: 'black-ivory-buti', alt: "ORIENT's by AU printed Dhanak 3-piece suit in black with ivory buti and floral dupatta" },
  { file: '4.png', handle: 'charcoal-leaf-print', alt: "ORIENT's by AU printed Dhanak 3-piece suit in charcoal grey with white leaf print" },
];

const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');
const slugify = s => s.toLowerCase().replace(/&/g, ' ').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

function assertLocal() {
  let host;
  try { host = new URL(MONGO_URI).hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`Refusing to run: MONGO_URI is not a local database (${host || 'unset'}).`);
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
  return { url: `/media/products/${filename}`, width: meta.width, height: meta.height };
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

function buildDoc(p, sku, image, chain) {
  return {
    name: NAME, description: DESCRIPTION, shortDescription: '', longDescription: DESCRIPTION,
    price: PRICE, compareAtPrice: COMPARE_AT, currency: 'PKR',
    sellingPrice: PRICE, draftSellingPrice: PRICE, pricingStatus: 'REVIEW_REQUIRED',
    category: chain[0].name, subcategory: chain[1].name,
    categoryPath: chain.map(c => c.name), categoryId: chain[chain.length - 1]._id, categoryKeys: chain.map(c => c.path),
    productType: 'PHYSICAL', storeName: 'FASTXHORIZON', status: 'active',
    stock: STOCK, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', allowArrangeOnRequest: false,
    brand: BRAND, sku,
    supplierKey: `${SOURCE_FORMAT}:${p.handle}`, sourceHandle: p.handle, sourceFormat: SOURCE_FORMAT, sourcePublished: 'active', sourceInStock: true,
    slug: `orient-s-by-au-dhanak-${p.handle}-${sku.toLowerCase()}`,
    image: image.url, images: [image.url], imageAlt: p.alt,
    tags: ['DHANAK', BRAND],
    variantsEnabled: true,
    variants: [{ key: sku, sku, price: PRICE, compareAtPrice: COMPARE_AT, images: [image.url], inventoryMode: 'NUMERIC', stock: STOCK, availabilityStatus: 'IN_STOCK', allowArrangeOnRequest: false, enabled: true }],
    specifications: [{ key: 'fabric', label: 'Fabric', value: 'DHANAK', type: 'text', unit: '', public: true, order: 0 }],
    physicalConfiguration: { condition: 'new', ownershipMode: 'PURCHASED' },
  };
}

(async () => {
  if (!SOURCE_DIR) throw new Error('Usage: node scripts/import-orient-dhanak-batch2-local.js <imageDir> [--apply]');
  assertLocal();
  for (const p of PRODUCTS) if (!fs.existsSync(path.join(SOURCE_DIR, p.file))) throw new Error(`Missing image ${p.file}`);
  await mongoose.connect(MONGO_URI);
  const db = mongoose.connection.db;
  const report = { mode: APPLY ? 'apply' : 'dry-run', products: [], skipped: [], conflicts: [], before: await db.collection('products').countDocuments() };

  const chainPaths = LEAF_PATH.split('/').map((_, i, arr) => arr.slice(0, i + 1).join('/'));
  const chain = [];
  for (const cp of chainPaths) { const c = await Category.findOne({ path: cp }).lean(); if (!c) throw new Error(`Category missing: ${cp}`); chain.push(c); }

  const created = []; const createdIds = []; const txIds = [];
  try {
    const pending = [];
    for (const p of PRODUCTS) {
      const existing = await Product.findOne({ supplierKey: `${SOURCE_FORMAT}:${p.handle}` }).select('sku').lean();
      if (existing) report.skipped.push({ handle: p.handle, sku: existing.sku }); else pending.push(p);
    }
    const state = await skuState(db);
    const numbers = []; let candidate = state.highest + 1;
    while (numbers.length < pending.length) { if (!state.used.has(candidate)) numbers.push(candidate); candidate += 1; }

    const docs = [];
    for (const [i, p] of pending.entries()) {
      const image = await prepareImage(path.join(SOURCE_DIR, p.file), created);
      const doc = buildDoc(p, `FXH-FXH-${SKU_CODE}-${String(numbers[i]).padStart(4, '0')}`, image, chain);
      const clash = await Product.findOne({ $or: [{ sku: doc.sku }, { 'variants.sku': doc.sku }, { slug: doc.slug }] }).select('_id').lean();
      if (clash) { report.conflicts.push({ handle: p.handle, clashesWith: String(clash._id) }); continue; }
      await new Product(doc).validate();
      docs.push(doc);
    }
    if (report.conflicts.length) throw new Error(`Conflicts found, nothing written: ${JSON.stringify(report.conflicts)}`);

    if (APPLY && docs.length) {
      const counter = db.collection('sku_counters');
      await counter.updateOne({ _id: 'FXH_GLOBAL' }, { $max: { value: state.highest } }, { upsert: true });
      const reserved = await counter.findOneAndUpdate({ _id: 'FXH_GLOBAL' }, { $inc: { value: docs.length } }, { returnDocument: 'after' });
      const value = reserved && reserved.value && reserved.value.value !== undefined ? reserved.value.value : reserved.value;
      if (value - docs.length + 1 !== numbers[0]) throw new Error('SKU sequence changed during allocation; retry.');
      for (const doc of docs) {
        const saved = await Product.create(doc);
        createdIds.push(saved._id);
        const tx = await InventoryTransaction.create({ eventId: `opening-${saved.sku}`, productId: saved._id, type: 'ADJUSTMENT', quantity: saved.stock, stockBefore: 0, stockAfter: saved.stock, referenceId: String(saved._id), reason: "Opening stock: ORIENT's Dhanak local import", metadata: { source: SOURCE_FORMAT } });
        txIds.push(tx._id);
      }
    }
    report.products = docs.map(d => ({ sku: d.sku, name: d.name, slug: d.slug, price: d.price, compareAt: d.compareAtPrice, stock: d.stock, image: d.image }));
  } catch (error) {
    if (APPLY) {
      if (txIds.length) await InventoryTransaction.deleteMany({ _id: { $in: txIds } });
      if (createdIds.length) await Product.deleteMany({ _id: { $in: createdIds } });
      for (const f of created) fs.rmSync(f, { force: true });
    }
    throw error;
  }
  report.after = await db.collection('products').countDocuments();
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async err => { console.error('Import failed:', err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
