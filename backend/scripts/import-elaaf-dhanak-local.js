/**
 * Import 9 ELAAF printed Dhanak 3-piece unstitched suits into the LOCAL database.
 *
 *   node scripts/import-elaaf-dhanak-local.js <imageDir>            # dry run
 *   node scripts/import-elaaf-dhanak-local.js <imageDir> --apply    # write
 *
 * <imageDir> holds 1.png … 9.png (owner-supplied photos). Price PKR 3,150,
 * compare-at PKR 4,000 (owner-confirmed), stock 1 per design.
 * Idempotent by supplierKey; SKUs from the global FXH-FXH sequence (code EL);
 * originals kept, WebP display copy + responsive variants generated; opening
 * stock recorded as an ADJUSTMENT inventory transaction. Refuses non-local DBs.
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

const BRAND = 'Elaaf';
const PRICE = 3150;
const COMPARE_AT = 4000;
const STOCK = 1;
const SOURCE_FORMAT = 'FXH_ELAAF_DHANAK_2026';
const SKU_CODE = 'EL';
const LEAF_PATH = 'clothing/women/suits/unstitched-suits';

const PRODUCTS = [
  { file: '1.png', colour: 'Pink', design: 'Lily Floral', handle: 'pink-lily-floral',
    shirt: ['Printed Dhanak shirt with grey and magenta lily florals on a pink base', 'Vertical printed stripe detailing'],
    dupatta: 'Printed Dhanak dupatta in pink with a large floral pallu and magenta border',
    trouser: 'Plain pink Dhanak trouser', look: 'a soft pink base with grey and magenta lily florals' },
  { file: '2.png', colour: 'Rust Brown', design: 'Ivory Floral', handle: 'rust-brown-ivory-floral',
    shirt: ['Printed Dhanak shirt with ivory floral buti on a textured rust-brown base', 'Printed neckline motif', 'Printed daman and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta in rust brown with large ivory florals',
    trouser: 'Plain rust-brown Dhanak trouser', look: 'a rust-brown base with ivory floral buti' },
  { file: '3.png', colour: 'Rust & Grey', design: 'Ikat Peony', handle: 'rust-grey-ikat-peony',
    shirt: ['Printed Dhanak shirt with a rust and grey ikat-style pattern', 'Ivory neckline motif and scattered motifs', 'Printed daman and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta in rust with cream peony florals',
    trouser: 'Plain taupe Dhanak trouser', look: 'a rust and grey ikat-style pattern with cream peony florals on the dupatta' },
  { file: '4.png', colour: 'Royal Blue', design: 'Floral Jaal', handle: 'royal-blue-floral-jaal',
    shirt: ['Printed Dhanak shirt with an all-over white floral jaal on royal blue'],
    dupatta: 'Printed Dhanak dupatta in royal blue with white dotted stripes',
    trouser: 'Plain royal-blue Dhanak trouser', look: 'a royal-blue base with a white floral jaal' },
  { file: '5.png', colour: 'Beige & Navy', design: 'Diamond Motif', handle: 'beige-navy-diamond-motif',
    shirt: ['Printed Dhanak shirt with navy diamond motifs on a beige base', 'Ivory neckline and front motif detailing', 'Green and yellow floral daman and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta in beige with geometric and floral borders and a mustard edge',
    trouser: 'Plain beige-grey Dhanak trouser', look: 'a beige base with navy diamond motifs and green-yellow floral borders' },
  { file: '6.png', colour: 'Teal', design: 'Paisley Buti', handle: 'teal-paisley-buti',
    shirt: ['Printed Dhanak shirt with paisley buti and pink floral motifs on teal', 'Black and ivory daman and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta in teal with florals and a black and ivory border',
    trouser: 'Plain teal Dhanak trouser', look: 'a deep teal base with paisley buti and black-and-ivory borders' },
  { file: '7.png', colour: 'Parrot Green', design: 'Floral Buti', handle: 'parrot-green-floral-buti',
    shirt: ['Printed Dhanak shirt with rust floral buti on parrot green', 'Multicolour printed daman and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta in red and green with ornate printed borders',
    trouser: 'Plain green Dhanak trouser', look: 'a parrot-green base with rust florals and a red-and-green dupatta' },
  { file: '8.png', colour: 'Peach', design: 'Navy Floral', handle: 'peach-navy-floral',
    shirt: ['Printed Dhanak shirt with navy and green florals on a peach base', 'Printed front motifs', 'Printed daman and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta in peach with navy floral stripes',
    trouser: 'Plain peach Dhanak trouser', look: 'a peach base with navy and green florals' },
  { file: '9.png', colour: 'Plum & Aqua', design: 'Leaf Floral', handle: 'plum-aqua-leaf-floral',
    shirt: ['Printed Dhanak shirt with white leaf and pink floral print on deep plum', 'Ivory neckline detailing', 'Printed front panel'],
    dupatta: 'Printed Dhanak dupatta in plum and aqua with floral borders',
    trouser: 'Plain plum Dhanak trouser', look: 'a deep plum base with a white leaf print and an aqua dupatta' },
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
  const name = `${BRAND} Printed Dhanak 3-Piece Unstitched Suit – ${p.colour} ${p.design}`;
  const intro = `${BRAND} printed Dhanak 3-piece unstitched suit in ${p.look}. A warm, soft winter fabric for everyday and casual wear.`;
  const description = [
    intro, '',
    "What's included",
    'Shirt', ...p.shirt.map(x => `• ${x}`),
    'Dupatta', `• ${p.dupatta}`,
    'Trouser', `• ${p.trouser}`, '',
    'Fabric', '• Shirt – Dhanak', '• Dupatta – Dhanak', '• Trouser – Dhanak', '',
    'Good to know',
    '• Unstitched: ready to stitch. Tailoring is not included.',
    '• Photos show the suit styled and stitched for display only.',
    '• Colours may appear slightly different due to photographic lighting.',
  ].join('\n');
  const spec = (key, label, value, order) => ({ key, label, value, type: 'text', unit: '', public: true, order });
  return {
    name, description, shortDescription: intro, longDescription: description,
    price: PRICE, compareAtPrice: COMPARE_AT, compareAtPriceVerified: true, currency: 'PKR',
    sellingPrice: PRICE, draftSellingPrice: PRICE, pricingStatus: 'MANUAL_OVERRIDE', lastPriceReviewAt: new Date(),
    category: chain[0].name, subcategory: chain[1].name, clothingType: 'Unstitched Suit', fabricMaterial: 'Dhanak',
    categoryPath: chain.map(c => c.name), categoryId: chain[chain.length - 1]._id, categoryKeys: chain.map(c => c.path),
    productType: 'PHYSICAL', storeName: 'FASTXHORIZON', status: 'active',
    stock: STOCK, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', allowArrangeOnRequest: false,
    brand: BRAND, supplierName: BRAND, sku,
    supplierKey: `${SOURCE_FORMAT}:${p.handle}`, sourceHandle: p.handle, sourceFormat: SOURCE_FORMAT, sourcePublished: 'active',
    slug: slugify(`${BRAND} printed dhanak 3 piece suit ${p.colour} ${p.design}`),
    image: image.url, images: [image.url],
    imageAlt: `${BRAND} printed Dhanak 3-piece suit in ${p.colour.toLowerCase()} with ${p.design.toLowerCase()} print, shown with dupatta and trouser`,
    tags: [BRAND.toLowerCase(), 'elaaf', 'dhanak', 'printed', 'winter', '3-piece', 'unstitched', 'unstitched suits', 'clothing', 'women', 'suits', p.colour.toLowerCase(), p.design.toLowerCase()],
    specifications: [
      spec('fabric', 'Fabric', 'Dhanak', 0), spec('pieces', 'Pieces', '3-Piece', 1), spec('stitching', 'Stitching', 'Unstitched', 2),
      spec('colour', 'Colour', p.colour, 3), spec('design', 'Design', `${p.design} Print`, 4),
      spec('shirt_fabric', 'Shirt Fabric', 'Dhanak', 5), spec('dupatta_fabric', 'Dupatta Fabric', 'Dhanak', 6),
      spec('trouser_fabric', 'Trouser Fabric', 'Dhanak', 7), spec('season', 'Season', 'Winter', 8),
    ],
    seo: {
      title: `${BRAND} Dhanak 3-Piece Suit – ${p.colour} ${p.design} | FASTXHORIZON`.slice(0, 160),
      description: `Shop the ${BRAND} printed Dhanak 3-piece unstitched suit in ${p.colour.toLowerCase()} with a ${p.design.toLowerCase()} print. Rs. 3,150. Delivery across Pakistan.`.slice(0, 320),
      canonicalPath: '',
    },
    physicalConfiguration: { condition: 'new', ownershipMode: 'PURCHASED' },
  };
}

(async () => {
  if (!SOURCE_DIR) throw new Error('Usage: node scripts/import-elaaf-dhanak-local.js <imageDir> [--apply]');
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
      const clash = await Product.findOne({ $or: [{ sku: doc.sku }, { 'variants.sku': doc.sku }, { slug: doc.slug }, { name: doc.name }] }).select('_id').lean();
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
        const tx = await InventoryTransaction.create({ eventId: `opening-${saved.sku}`, productId: saved._id, type: 'ADJUSTMENT', quantity: saved.stock, stockBefore: 0, stockAfter: saved.stock, referenceId: String(saved._id), reason: 'Opening stock: Elaaf Dhanak local import', metadata: { source: SOURCE_FORMAT } });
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
