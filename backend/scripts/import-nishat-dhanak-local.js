/**
 * Import the Nishat printed Dhanak 3-piece unstitched suits (9 designs) into
 * the LOCAL database.
 *
 *   node scripts/import-nishat-dhanak-local.js <imageDir>            # dry run
 *   node scripts/import-nishat-dhanak-local.js <imageDir> --apply    # write
 *
 * <imageDir> must contain the source photos named in PRODUCTS[].file.
 * Images are auto-rotated, re-encoded to WebP (q84) and stored as
 * <sha256>.webp under MEDIA_STORAGE_ROOT/products, with the untouched source
 * kept under MEDIA_STORAGE_ROOT/originals. Existing files are never overwritten.
 * Re-running is safe: products whose supplierKey already exists are skipped.
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const sharp = require('sharp');
const mongoose = require('mongoose');
const Product = require('../models/product');

const APPLY = process.argv.includes('--apply');
const SOURCE_DIR = process.argv[2] && !process.argv[2].startsWith('--') ? path.resolve(process.argv[2]) : null;
const MONGO_URI = process.env.MONGO_URI || '';
const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', 'data', 'media'));

const BRAND = 'Nishat';
const PRICE = 2600;
const COMPARE_AT = 3300;
const STOCK = 1; // default; per-product override via PRODUCTS[].stock
const SOURCE_FORMAT = 'FXH_NISHAT_DHANAK_2026';
const SKU_PREFIX = 'FXH-NSH-DH-';
const CATEGORY_ID = 'eeb20a930e78f58e389d0762'; // Clothing › Women › Suits › Unstitched Suits

const PRODUCTS = [
  { file: '1.jpg', colour: 'Coral Pink', design: 'Floral Bouquet', handle: 'coral-pink-floral-bouquet',
    shirt: ['Printed Dhanak shirt with all-over floral bouquet print', 'Printed neckline panel', 'Printed daman border', 'Printed sleeves'],
    dupatta: 'Printed Dhanak dupatta with check and large floral print and printed border',
    look: 'a bright coral-pink base with white and charcoal floral bouquets' },
  { file: '2.jpg', colour: 'Black', design: 'Floral Vine', handle: 'black-floral-vine',
    shirt: ['Printed Dhanak shirt with all-over beige floral vine print', 'Printed neckline panel', 'Geometric printed daman border', 'Printed sleeves'],
    dupatta: 'Printed Dhanak dupatta with floral vine print and geometric borders',
    look: 'a classic black base with a delicate beige floral vine print' },
  { file: '3.jpg', stock: 2, colour: 'Maroon', design: 'Floral Daman', handle: 'maroon-floral-daman',
    shirt: ['Printed Dhanak shirt with scattered floral buti', 'Printed V-notch neckline panel', 'Large floral daman print with dark border', 'Printed sleeve borders'],
    dupatta: 'Printed Dhanak dupatta with floral buti and wide floral borders',
    look: 'a rich maroon base with antique-gold floral bunches and a dark navy border' },
  { file: '4.jpg', colour: 'Black & Ivory', design: 'Floral Jaal', handle: 'black-ivory-floral-jaal',
    shirt: ['Printed Dhanak shirt with all-over ivory floral jaal print', 'Printed sleeve borders'],
    dupatta: 'Printed Dhanak dupatta with star motifs and ornate ivory leaf borders',
    look: 'a black base with an ivory floral jaal and ornate borders' },
  { file: '5.jpg', colour: 'Navy Blue', design: 'Paisley Daman', handle: 'navy-blue-paisley-daman',
    shirt: ['Printed Dhanak shirt with all-over silver buti print', 'Printed paisley and floral daman', 'Printed side panel and sleeve borders'],
    dupatta: 'Printed Dhanak dupatta with floral print and borders',
    look: 'a deep navy base with silver-white buti and a paisley daman' },
  { file: '6.jpg', colour: 'Plum', design: 'Gold Motif', handle: 'plum-gold-motif',
    shirt: ['Printed Dhanak shirt with golden motif print', 'Printed neckline panel', 'Ornate golden front panel and daman border', 'Printed sleeve borders'],
    dupatta: 'Printed Dhanak dupatta with golden buti and wide ornamental borders',
    look: 'a deep plum base with an ornate antique-gold print' },
  { file: '7.jpg', colour: 'Black & Gold', design: 'Paisley Buti', handle: 'black-gold-paisley-buti',
    shirt: ['Printed Dhanak shirt with golden paisley buti', 'Multicolour printed V-notch neckline', 'Multicolour printed sleeve and daman borders'],
    dupatta: 'Printed Dhanak dupatta with golden paisley buti and rust scroll border',
    look: 'a black base with golden paisley buti and multicolour borders' },
  { file: '8.png', colour: 'Teal Blue', design: 'Rose Floral', handle: 'teal-blue-rose-floral',
    shirt: ['Printed Dhanak shirt with small buti print', 'Printed neckline panel', 'Navy rose floral daman print with ornamental border', 'Printed sleeve borders'],
    dupatta: 'Printed Dhanak dupatta with navy rose floral print and scroll borders',
    look: 'a teal-blue base with navy rose florals' },
  { file: '9.jpg', colour: 'Bottle Green', design: 'Paisley', handle: 'bottle-green-paisley',
    shirt: ['Printed Dhanak shirt with all-over ivory paisley print', 'Printed neckline panel', 'Printed daman border'],
    dupatta: 'Printed Dhanak dupatta with paisley buti and floral scroll borders',
    look: 'a bottle-green base with an ivory paisley print' },
];

const slugify = s => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const sha256 = b => crypto.createHash('sha256').update(b).digest('hex');

function assertLocal() {
  let host;
  try { host = new URL(MONGO_URI).hostname; } catch { host = ''; }
  if (!['127.0.0.1', 'localhost', '::1'].includes(host)) throw new Error(`Refusing to run: MONGO_URI is not a local database (${host || 'unset'}).`);
}

function buildDoc(p, index, imageUrl) {
  const name = `${BRAND} Printed Dhanak 3-Piece Unstitched Suit – ${p.colour} ${p.design}`;
  const intro = `${BRAND} printed Dhanak 3-piece unstitched suit in ${p.look}. A warm, soft winter fabric for everyday and casual wear.`;
  const description = [
    intro, '',
    "What's included",
    'Shirt', ...p.shirt.map(x => `• ${x}`),
    'Dupatta', `• ${p.dupatta}`,
    'Trouser', '• Plain dyed Dhanak trouser', '',
    'Fabric', '• Shirt – Dhanak', '• Dupatta – Dhanak', '• Trouser – Dhanak', '',
    'Good to know',
    '• Unstitched: ready to stitch. Tailoring is not included.',
    '• Colours may appear slightly different due to photographic lighting.',
  ].join('\n');
  const sku = `${SKU_PREFIX}${String(index + 1).padStart(4, '0')}`;
  const spec = (key, label, value, order) => ({ key, label, value, type: 'text', unit: '', public: true, order });
  return {
    name, description, shortDescription: intro, longDescription: description,
    price: PRICE, compareAtPrice: COMPARE_AT, compareAtPriceVerified: true, currency: 'PKR',
    sellingPrice: PRICE, draftSellingPrice: PRICE, pricingStatus: 'MANUAL_OVERRIDE', lastPriceReviewAt: new Date(),
    category: 'Clothing', subcategory: 'Women', clothingType: 'Unstitched Suit', fabricMaterial: 'Dhanak',
    categoryPath: ['Clothing', 'Women', 'Suits', 'Unstitched Suits'],
    categoryId: new mongoose.Types.ObjectId(CATEGORY_ID),
    categoryKeys: ['clothing', 'clothing/women', 'clothing/women/suits', 'clothing/women/suits/unstitched-suits'],
    productType: 'PHYSICAL', storeName: 'FASTXHORIZON', status: 'active',
    stock: p.stock ?? STOCK, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', allowArrangeOnRequest: false,
    brand: BRAND, supplierName: BRAND, sku,
    supplierKey: `${SOURCE_FORMAT}:${p.handle}`, sourceHandle: p.handle, sourceFormat: SOURCE_FORMAT, sourcePublished: 'active',
    slug: slugify(`${BRAND} printed dhanak 3 piece suit ${p.colour} ${p.design}`),
    image: imageUrl, images: [imageUrl],
    tags: [BRAND.toLowerCase(), 'dhanak', 'printed', 'winter', '3-piece', 'unstitched', 'unstitched suits', 'clothing', 'women', 'suits', p.colour.toLowerCase(), p.design.toLowerCase()],
    specifications: [
      spec('fabric', 'Fabric', 'Dhanak', 0), spec('pieces', 'Pieces', '3-Piece', 1), spec('stitching', 'Stitching', 'Unstitched', 2),
      spec('colour', 'Colour', p.colour, 3), spec('design', 'Design', `${p.design} Print`, 4),
      spec('shirt_fabric', 'Shirt Fabric', 'Dhanak', 5), spec('dupatta_fabric', 'Dupatta Fabric', 'Dhanak', 6),
      spec('trouser_fabric', 'Trouser Fabric', 'Dhanak', 7), spec('season', 'Season', 'Winter', 8),
    ],
    seo: { title: `${name} | FASTXHORIZON`.slice(0, 160), description: intro.slice(0, 300), canonicalPath: '' },
    physicalConfiguration: { condition: 'new', ownershipMode: 'PURCHASED' },
  };
}

async function prepareImage(file) {
  const buffer = fs.readFileSync(file);
  await sharp(buffer, { failOn: 'error' }).metadata();
  const hash = sha256(buffer);
  const ext = path.extname(file).toLowerCase();
  const publicPath = path.join(MEDIA_ROOT, 'products', `${hash}.webp`);
  const originalPath = path.join(MEDIA_ROOT, 'originals', `${hash}${ext}`);
  if (APPLY) {
    fs.mkdirSync(path.dirname(publicPath), { recursive: true });
    fs.mkdirSync(path.dirname(originalPath), { recursive: true });
    if (!fs.existsSync(originalPath)) fs.writeFileSync(originalPath, buffer, { flag: 'wx' });
    if (!fs.existsSync(publicPath)) {
      const webp = await sharp(buffer, { failOn: 'error' }).rotate().webp({ quality: 84, effort: 4 }).toBuffer();
      fs.writeFileSync(publicPath, webp, { flag: 'wx' });
    }
  }
  return `/media/products/${hash}.webp`;
}

(async () => {
  if (!SOURCE_DIR) throw new Error('Usage: node scripts/import-nishat-dhanak-local.js <imageDir> [--apply]');
  assertLocal();
  for (const p of PRODUCTS) if (!fs.existsSync(path.join(SOURCE_DIR, p.file))) throw new Error(`Missing image ${p.file}`);
  await mongoose.connect(MONGO_URI);

  const report = { mode: APPLY ? 'apply' : 'dry-run', inserted: [], skipped: [], conflicts: [] };
  const docs = [];
  for (const [i, p] of PRODUCTS.entries()) {
    const url = await prepareImage(path.join(SOURCE_DIR, p.file));
    const doc = buildDoc(p, i, url);
    const existing = await Product.findOne({ supplierKey: doc.supplierKey }).select('_id sku').lean();
    if (existing) { report.skipped.push({ sku: existing.sku, reason: 'already imported' }); continue; }
    const clash = await Product.findOne({ $or: [{ sku: doc.sku }, { 'variants.sku': doc.sku }, { slug: doc.slug }] }).select('_id sku slug').lean();
    if (clash) { report.conflicts.push({ sku: doc.sku, slug: doc.slug, clashesWith: String(clash._id) }); continue; }
    await new Product(doc).validate();
    docs.push(doc);
  }
  if (report.conflicts.length) throw new Error(`Conflicts found, nothing written: ${JSON.stringify(report.conflicts)}`);

  if (APPLY) {
    for (const doc of docs) {
      const saved = await Product.create(doc);
      report.inserted.push({ id: String(saved._id), sku: saved.sku, slug: saved.slug, name: saved.name, image: saved.image });
    }
  } else {
    report.inserted = docs.map(d => ({ sku: d.sku, slug: d.slug, name: d.name, image: d.image }));
  }
  console.log(JSON.stringify(report, null, 2));
  await mongoose.disconnect();
})().catch(async err => { console.error('Import failed:', err.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
