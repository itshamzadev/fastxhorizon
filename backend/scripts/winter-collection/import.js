'use strict';
/**
 * New Winter Collection importer (LOCAL database only).
 *
 *   node scripts/winter-collection/import.js --mode=audit
 *       Parse every folder / Details.txt / image. No database access.
 *   node scripts/winter-collection/import.js --mode=dry-run
 *       Audit + read-only database checks (duplicates, SKU/slug collisions,
 *       image fingerprints against existing media) + the exact documents
 *       that would be inserted. Writes nothing.
 *   node scripts/winter-collection/import.js --mode=validate
 *       Dry run + Mongoose schema validation. Exit code 1 on any blocking issue.
 *   node scripts/winter-collection/import.js --mode=import --backup=<backupDir>
 *       Validate, then copy media and insert NEW products only. Requires a
 *       fresh backup (backup.js) whose product id list equals the live one.
 *       Re-running is safe: products whose supplierKey exists are skipped,
 *       existing documents are never modified.
 *   node scripts/winter-collection/import.js --mode=verify --backup=<backupDir>
 *       Post-import checks against the backup (originals unchanged, counts,
 *       unique SKUs/slugs, media files present).
 *
 * Reports are written to scripts/winter-collection/out/. Uses the native
 * driver (no Mongoose hooks) and refuses non-local MongoDB hosts (lib.js).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const sharp = require('sharp');
const mongoose = require('mongoose');
const { ObjectId, BSON } = mongoose.mongo;
const { EJSON } = BSON;
const { arg, connect } = require('../catalog-upgrade/lib');
const { readDetails, parseDetails } = require('./parse-details');
const C = require('./curation');
const { runCorrections } = require('./corrections');

const MODE = String(arg('mode', 'dry-run'));
const MODES = ['audit', 'dry-run', 'validate', 'import', 'verify', 'diff', 'correct'];
if (!MODES.includes(MODE)) { console.error(`--mode must be one of ${MODES.join(', ')}`); process.exit(2); }

const REPO_ROOT = path.resolve(__dirname, '..', '..', '..');
const SOURCE_ROOT = path.resolve(String(arg('source', path.join(REPO_ROOT, C.SOURCE_ROOT))));
const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(REPO_ROOT, 'backend', 'data', 'media'));
const OUT_DIR = path.join(__dirname, 'out');
const IMAGE_RE = /\.(png|jpe?g|webp)$/i;
const STAMP = new Date().toISOString().replace(/[:.]/g, '-');
const RUN_SOURCE = 'new-winter-collection-2026';
const NEAR_DUPLICATE_DISTANCE = 6; // dHash (64-bit) Hamming distance

const issues = [];
const issue = (severity, code, message, context = {}) => issues.push({ severity, code, message, ...context });

const titleCase = value => String(value || '').toLowerCase().replace(/(^|[\s/&-])([a-z])/g, (m, p, c) => p + c.toUpperCase());
const slugify = value => String(value || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 120);
const normWords = value => String(value || '').toLowerCase().replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, ' ').trim();
const displayBrand = value => String(value).split(' ').map(word => word.split('.').map(part => (part.length > 2 && part === part.toUpperCase() && /[A-Z]/.test(part) ? part.charAt(0) + part.slice(1).toLowerCase() : part)).join('.')).join(' ');
const sha256 = buffer => crypto.createHash('sha256').update(buffer).digest('hex');

async function dHash(input) {
  const px = await sharp(input).resize(9, 8, { fit: 'fill' }).greyscale().raw().toBuffer();
  let bits = '';
  for (let y = 0; y < 8; y += 1) for (let x = 0; x < 8; x += 1) bits += px[y * 9 + x] > px[y * 9 + x + 1] ? '1' : '0';
  return bits;
}
const hamming = (a, b) => { let d = 0; for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) d += 1; return d; };

// ---------------------------------------------------------------- scanning
function scanSource() {
  if (!fs.existsSync(SOURCE_ROOT)) throw new Error(`Source folder not found: ${SOURCE_ROOT}`);
  const folders = fs.readdirSync(SOURCE_ROOT, { withFileTypes: true }).filter(e => e.isDirectory()).map(e => e.name).sort();
  const scan = { root: SOURCE_ROOT, folders: [], strayFiles: fs.readdirSync(SOURCE_ROOT, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name) };
  for (const folder of folders) {
    const walk = dir => fs.readdirSync(dir, { withFileTypes: true }).flatMap(e => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
    const files = walk(path.join(SOURCE_ROOT, folder)).map(f => path.relative(path.join(SOURCE_ROOT, folder), f).replace(/\\/g, '/'));
    const detailsFile = files.find(f => /^details\.txt$/i.test(path.basename(f)));
    const details = detailsFile ? readDetails(path.join(SOURCE_ROOT, folder, detailsFile)) : null;
    scan.folders.push({
      folder,
      detailsFile: detailsFile || null,
      detailsEncoding: details ? details.encoding : null,
      detailsEmpty: details ? details.empty : null,
      parsed: details && !details.empty ? parseDetails(details.text) : null,
      images: files.filter(f => IMAGE_RE.test(f)).sort(),
      otherFiles: files.filter(f => !IMAGE_RE.test(f) && f !== detailsFile),
    });
  }
  return scan;
}

// --------------------------------------------------------------- planning
function colourInText(colour, text) {
  const words = normWords(colour).split(' ').filter(w => w && w !== 'and');
  const hay = ` ${normWords(text).replace(/-/g, ' ')} `;
  return words.every(w => hay.includes(` ${w} `));
}

// Resolve a filename written in Details.txt to an actual file in `files`:
// exact match, then the same name with an image extension, then (for names
// cut short with "...") a unique prefix match. Returns { file, how } or null.
function resolveImage(name, files, incomplete) {
  const lower = String(name).toLowerCase();
  const exact = files.find(f => f.toLowerCase() === lower);
  if (exact) return { file: exact, how: 'exact' };
  const withExt = files.filter(f => f.toLowerCase().replace(/\.(png|jpe?g|webp)$/, '') === lower);
  if (withExt.length === 1) return { file: withExt[0], how: 'extension_added' };
  if (incomplete === 'truncated') {
    const prefixed = files.filter(f => f.toLowerCase().startsWith(lower));
    if (prefixed.length === 1) return { file: prefixed[0], how: 'truncated_prefix' };
  }
  return null;
}

function buildPlan(scan) {
  const byFolder = new Map(scan.folders.map(f => [f.folder, f]));
  const claimed = new Map(); // "folder/file" -> source key
  const groups = [];

  for (const folder of scan.folders) {
    if (!folder.detailsFile) issue('warning', 'details_missing', `${folder.folder}: no Details.txt`, { folder: folder.folder });
    else if (folder.detailsEmpty) issue('warning', 'details_empty', `${folder.folder}/Details.txt is empty`, { folder: folder.folder });
    if (folder.otherFiles.length) issue('info', 'other_files', `${folder.folder}: non-image files ignored: ${folder.otherFiles.join(', ')}`, { folder: folder.folder });
  }
  const curatedDetails = new Set(C.SOURCES.map(s => s.detailsFolder));
  for (const folder of scan.folders) {
    if (folder.parsed && !curatedDetails.has(folder.folder)) issue('blocking', 'details_not_curated', `${folder.folder}/Details.txt has product data but no curation entry`, { folder: folder.folder });
  }

  for (const source of C.SOURCES) {
    const det = byFolder.get(source.detailsFolder);
    const ctx = { source: source.key, detailsFolder: source.detailsFolder };
    if (!det || !det.parsed) { issue('blocking', 'details_unavailable', `${source.detailsFolder}/Details.txt missing or empty`, ctx); continue; }
    const p = det.parsed;

    // Locate the folder that holds every listed image.
    const incompleteOf = img => (p.incompleteImageEntries.find(e => e.filename === img) || {}).incomplete;
    const candidates = scan.folders.filter(f => p.images.every(img => resolveImage(img, f.images, incompleteOf(img)))).map(f => f.folder);
    const located = candidates.includes(source.detailsFolder) ? source.detailsFolder : (candidates.length === 1 ? candidates[0] : null);
    if (located !== source.imageFolder) {
      issue('blocking', 'image_folder_mismatch', `${source.detailsFolder}/Details.txt images found in [${candidates.join(', ') || 'none'}], curation says ${source.imageFolder}`, ctx);
      continue;
    }
    if (located !== source.detailsFolder) issue('info', 'details_relocated', `${source.detailsFolder}/Details.txt describes the images in "${located}" (all ${p.images.length} listed files found there only)`, ctx);
    for (const dup of p.duplicateImageEntries) issue('info', 'duplicate_image_entry', `${source.detailsFolder}: "${dup.filename}" listed twice${dup.annotation ? ` (${dup.annotation})` : ''}; kept once`, ctx);

    // Prices are mandatory; nothing is defaulted.
    const { originalPrice, sellingPrice, youSave } = p.pricing;
    if (!(sellingPrice > 0)) { issue('blocking', 'price_missing', `${source.detailsFolder}: selling price missing`, ctx); continue; }
    if (originalPrice != null && !(originalPrice > sellingPrice)) issue('blocking', 'price_inconsistent', `${source.detailsFolder}: original price ${originalPrice} is not above selling price ${sellingPrice}`, ctx);
    if (originalPrice != null && youSave != null && originalPrice - sellingPrice !== youSave) issue('warning', 'saving_mismatch', `${source.detailsFolder}: "You Save" ${youSave} != ${originalPrice - sellingPrice}`, ctx);

    const imageFolder = byFolder.get(located);
    const items = p.images.map((img, i) => {
      const resolved = resolveImage(img, imageFolder.images, incompleteOf(img));
      const file = resolved.file;
      if (resolved.how !== 'exact') issue('info', `image_name_${resolved.how}`, `${source.detailsFolder}: listed "${img}${incompleteOf(img) === 'truncated' ? '...' : ''}" resolved to "${file}"`, ctx);
      let colour = source.mode === 'single' ? p.colour : p.variants[i];
      const override = source.colourOverrides && source.colourOverrides[i];
      const review = [];
      if (override) { colour = override.colour; review.push(override.review); }
      return { index: i, file, relPath: `${located}/${file}`, suppliedName: p.names[i] || null, colour: colour ? titleCase(colour) : null, review };
    });
    if (source.mode !== 'single' && p.variants.length !== p.images.length) issue('blocking', 'variant_count_mismatch', `${source.detailsFolder}: ${p.variants.length} colours vs ${p.images.length} images`, ctx);
    if (p.names.length !== p.images.length) issue('blocking', 'name_count_mismatch', `${source.detailsFolder}: ${p.names.length} names vs ${p.images.length} images`, ctx);
    for (const item of items) {
      if (!item.colour) issue('blocking', 'colour_missing', `${item.relPath}: no colour`, ctx);
      else {
        if (!colourInText(item.colour, item.file)) issue('warning', 'colour_not_in_filename', `${item.relPath}: colour "${item.colour}" not found in filename`, ctx);
        if (item.suppliedName && !colourInText(item.colour, item.suppliedName) && !(source.colourOverrides && source.colourOverrides[item.index])) issue('warning', 'colour_not_in_name', `"${item.suppliedName}": colour "${item.colour}" not in supplied name`, ctx);
      }
      const k = item.relPath.toLowerCase();
      if (claimed.has(k)) issue('blocking', 'image_claimed_twice', `${item.relPath} claimed by ${claimed.get(k)} and ${source.key}`, ctx);
      claimed.set(k, source.key);
    }
    const colours = items.map(i => i.colour);
    if (new Set(colours.map(c => String(c).toLowerCase())).size !== colours.length) issue('blocking', 'duplicate_colour', `${source.key}: duplicate colours ${colours.join(', ')}`, ctx);
    groups.push({ source, parsed: p, imageFolder: located, items });
  }

  const unreferenced = [];
  for (const folder of scan.folders) for (const img of folder.images) {
    if (claimed.has(`${folder.folder}/${img}`.toLowerCase())) continue;
    unreferenced.push(`${folder.folder}/${img}`);
    const known = C.UNSOURCED_IMAGE_FOLDERS[folder.folder];
    issue(known ? 'skipped' : 'warning', 'image_unreferenced', `${folder.folder}/${img}: not listed by any Details.txt${known ? ' (no product data — not imported)' : ''}`, { folder: folder.folder });
  }
  return { groups, unreferenced, claimedCount: claimed.size };
}

// ------------------------------------------------------- document building
function specs(list) {
  return list.filter(([, , value]) => value).map(([key, label, value], order) => ({ key, label, value: String(value).slice(0, 500), type: 'text', unit: '', public: true, order }));
}

function buildContent(group, colours, single) {
  const { source, parsed: p } = group;
  const brand = C.BRANDS[p.brand];
  const brandText = displayBrand(brand);
  const piecesConfirmed = String(p.pieces || '').trim() === '3';
  // Owner-confirmed 2026-11-22: every suit in this collection is unstitched.
  const unstitched = source.category === 'unstitched' || /unstitched|ready to stitch/i.test(p.stitching || '');
  const suit = `${piecesConfirmed ? '3-piece ' : ''}${unstitched ? 'unstitched ' : ''}suit`;
  const designCode = source.designCodeOnly ? (single && single.toLowerCase() === source.designCodeOnly.colour.toLowerCase() ? p.designCode : null) : p.designCode;
  const line = `${source.collectionLine}${designCode ? ` ${designCode}` : ''}`;
  const short = single
    ? `${brandText} ${line} embroidered dhanak ${suit} in ${single.toLowerCase()}, from the ${C.COLLECTION_NAME}.`
    : `${brandText} ${line} embroidered dhanak ${suit} from the ${C.COLLECTION_NAME}, available in ${colours.length} colours: ${colours.join(', ')}.`;
  const lines = [short, '', piecesConfirmed ? "What's included" : 'Product details'];
  for (const part of p.description) {
    // Drop supplier lines that describe a stitched shirt (contradicts unstitched).
    const items = part.items.filter(item => !/^not specified/i.test(item) && !(unstitched && /(?<!un)stitched/i.test(item)));
    lines.push(part.part);
    if (items.length) items.forEach(item => lines.push(`• ${item}`));
    else lines.push('• Not specified on the brand label');
  }
  if (p.fabricDetails.length) {
    lines.push('', 'Fabric');
    p.fabricDetails.forEach(f => lines.push(`• ${f.part} – ${/^not specified/i.test(f.fabric) ? 'not specified on the brand label' : f.fabric}`));
  }
  if (p.care.length) { lines.push('', 'Care'); p.care.forEach(c => lines.push(`• ${c}`)); }
  lines.push('', 'Good to know');
  if (!piecesConfirmed) lines.push('• The number of pieces is not confirmed on the brand label. Please confirm with our team before ordering.');
  if (unstitched) lines.push('• Unstitched: the shirt is ready to stitch. Tailoring is not included.');
  if (!single) lines.push('• Select your colour from the available options.');
  lines.push('• Colours may appear slightly different due to photographic lighting.');
  lines.push('• Stock for this design is confirmed on request. Use "Request This Product" and our team will confirm availability.');
  const long = lines.join('\n');
  const fab = key => (p.fabricDetails.find(f => key.test(f.part)) || {}).fabric;
  const keepFabric = value => (value && !/^not specified/i.test(value) ? value : null);
  const specifications = specs([
    ['fabric', 'Fabric', p.fabric],
    ['pieces', 'Pieces', piecesConfirmed ? '3-Piece' : null],
    ['stitching', 'Stitching', unstitched ? 'Unstitched' : null],
    ['colour', 'Colour', single],
    ['collection', 'Collection', C.COLLECTION_NAME],
    ['designer_collection', 'Designer Collection', source.collectionLine],
    ['design_code', 'Design Code', designCode],
    ['shirt_fabric', 'Shirt Fabric', keepFabric(fab(/shirt/i))],
    ['dupatta_fabric', 'Dupatta / Shawl Fabric', keepFabric(fab(/dupatta|shawl/i))],
    ['trouser_fabric', 'Trouser Fabric', keepFabric(fab(/trouser/i))],
    ['season', 'Season', p.season],
  ]);
  const tags = [...new Set([
    brandText, source.collectionLine, C.COLLECTION_NAME, 'winter', 'dhanak', 'embroidered', 'clothing', 'women', 'suits',
    ...(piecesConfirmed ? ['3-piece'] : []), ...(unstitched ? ['unstitched', 'unstitched suits'] : []),
    ...(designCode ? [designCode] : []), ...colours,
  ].map(t => String(t).toLowerCase().trim()).filter(Boolean))];
  const review = [];
  if (!piecesConfirmed) review.push('Number of pieces not confirmed on the label (Details.txt); title avoids a 3-piece claim.');
  if (p.fabricDetails.some(f => /^not specified/i.test(f.fabric))) review.push('Trouser fabric / inclusion not specified on the label.');
  if (source.designCodeOnly && !designCode) review.push(`Design code ${p.designCode} is only confirmed for the ${source.designCodeOnly.colour} colour.`);
  review.push('Stock quantity not supplied: imported as out of stock (Request This Product enabled).');
  return { brand, short, long, specifications, tags, review, piecesConfirmed, unstitched };
}

function buildDocuments(plan, categoriesByPath, media) {
  const docs = [];
  const now = new Date();
  for (const group of plan.groups) {
    const { source, parsed: p } = group;
    const catPath = C.CATEGORY[source.category || 'suits'];
    const cat = categoriesByPath.get(catPath);
    if (!cat) { issue('blocking', 'category_missing', `Category ${catPath} not found`, { source: source.key }); continue; }
    const categoryPath = [...(cat.ancestors || []).map(a => a.name), cat.name];
    const categoryKeys = [...(cat.ancestors || []).map(a => a.path), cat.path];
    const base = {
      price: p.pricing.sellingPrice, compareAtPrice: p.pricing.originalPrice ?? null, currency: 'PKR',
      category: categoryPath[0], subcategory: categoryPath[1] || '', categoryPath, categoryId: cat._id, categoryKeys,
      productType: 'PHYSICAL', storeName: 'FASTXHORIZON',
      attributes: [], digitalConfiguration: null,
      physicalConfiguration: { weight: null, weightUnit: 'g', dimensions: { length: null, width: null, height: null, unit: 'cm' }, warranty: '', condition: 'new', shippingInfo: '', trackingEnabled: false, lowStockThreshold: 0, supplierId: null, ownershipMode: 'PURCHASED' },
      stock: 0, inventoryMode: 'NUMERIC', availabilityStatus: 'OUT_OF_STOCK', allowArrangeOnRequest: false,
      supplierSKU: '', sourceParent: '', sourceFormat: C.SOURCE_FORMAT, sourcePublished: 'active', sourceInStock: false, sourceUrl: '',
      supplierImageSources: [], sourcePrice: null, confirmedSupplierCost: null, operationalCostEstimate: null,
      sellingPrice: p.pricing.sellingPrice, draftSellingPrice: p.pricing.sellingPrice, targetProfit: null, estimatedNetProfit: null,
      pricingStatus: 'REVIEW_REQUIRED', lastPriceReviewAt: null,
      status: 'active', featured: false, rating: 0, numReviews: 0, createdAt: now, updatedAt: now,
    };
    const urlOf = item => media.get(item.relPath.toLowerCase()).url;
    const make = (items, seq, single) => {
      const colours = items.map(i => i.colour);
      const content = buildContent(group, colours, single);
      const name = single ? `${source.title} – ${single}` : source.title;
      const sku = `${C.SKU_PREFIX}${String(seq).padStart(4, '0')}`;
      const handle = single && source.mode === 'separate' ? `${source.key}-${slugify(single)}` : source.key;
      const images = items.map(urlOf);
      const review = [...content.review, ...items.flatMap(i => i.review)];
      const doc = {
        _id: new ObjectId(), ...base,
        name, description: content.long, shortDescription: content.short.slice(0, 300), longDescription: content.long,
        tags: content.tags, slug: slugify(name), image: images[0], images,
        variantsEnabled: !single, variantAttributes: single ? [] : [{ name: 'color', type: 'color', values: colours }],
        variants: single ? [] : items.map((item, i) => ({
          _id: new ObjectId(), key: slugify(item.colour), options: { color: item.colour }, sku: `${sku}-${String(i + 1).padStart(2, '0')}`,
          price: p.pricing.sellingPrice, compareAtPrice: p.pricing.originalPrice ?? null, images: [urlOf(item)],
          inventoryMode: 'NUMERIC', stock: 0, availabilityStatus: 'OUT_OF_STOCK', allowArrangeOnRequest: false, enabled: true,
        })),
        specifications: content.specifications,
        seo: { title: `${name} | FASTXHORIZON`.slice(0, 160), description: content.short.slice(0, 320), canonicalPath: '' },
        sku, brand: content.brand, supplierKey: `${C.SUPPLIER_KEY_PREFIX}${handle}`, supplierName: content.brand, sourceHandle: handle,
        sourceTitle: items.map(i => i.suppliedName).filter(Boolean).join(' | ').slice(0, 300),
        catalogReview: { status: review.length ? 'needs_review' : 'ok', reasons: review, updatedAt: now },
      };
      docs.push({ doc, group: source.key, sourceImages: items.map(i => i.relPath), detailsFile: `${source.detailsFolder}/Details.txt` });
    };
    if (source.mode === 'separate') group.items.forEach((item, i) => make([item], source.sku + i, item.colour));
    else if (source.mode === 'single') make(group.items, source.sku, group.items[0].colour);
    else make(group.items, source.sku, null);
  }
  return docs;
}

// ------------------------------------------------------------------ media
async function planMedia(plan) {
  const media = new Map();
  for (const group of plan.groups) for (const item of group.items) {
    const abs = path.join(SOURCE_ROOT, item.relPath);
    const buffer = fs.readFileSync(abs);
    const isPng = buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    const isJpeg = buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    if (!isPng && !isJpeg) { issue('blocking', 'image_format', `${item.relPath}: not a PNG/JPEG file`); continue; }
    const meta = await sharp(buffer, { failOn: 'error' }).metadata();
    const hash = sha256(buffer);
    const ext = isPng ? '.png' : '.jpg';
    media.set(item.relPath.toLowerCase(), {
      source: `${C.SOURCE_ROOT}/${item.relPath}`, sha256: hash, bytes: buffer.length, width: meta.width, height: meta.height,
      original: `originals/${hash}${ext}`, public: `products/${hash}.webp`, url: `/media/products/${hash}.webp`,
      dhash: await dHash(buffer), abs,
    });
  }
  return media;
}

async function compareWithExistingMedia(media) {
  const dir = path.join(MEDIA_ROOT, 'products');
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => IMAGE_RE.test(f)) : [];
  const ours = new Set([...media.values()].map(m => path.basename(m.public)));
  const existing = [];
  for (const f of files) {
    if (ours.has(f)) continue; // our own output from an earlier run
    try { existing.push({ f, h: await dHash(path.join(dir, f)) }); } catch { /* unreadable file: ignore */ }
  }
  const matches = [];
  for (const m of media.values()) {
    for (const e of existing) {
      const d = hamming(m.dhash, e.h);
      if (d <= NEAR_DUPLICATE_DISTANCE) matches.push({ source: m.source, existing: `/media/products/${e.f}`, distance: d });
    }
  }
  return { existingFilesCompared: existing.length, matches };
}

async function writeMedia(media) {
  const written = [];
  await fs.promises.mkdir(path.join(MEDIA_ROOT, 'products'), { recursive: true });
  await fs.promises.mkdir(path.join(MEDIA_ROOT, 'originals'), { recursive: true });
  for (const m of media.values()) {
    const buffer = fs.readFileSync(m.abs);
    if (sha256(buffer) !== m.sha256) throw new Error(`${m.source} changed during the run`);
    const originalTarget = path.join(MEDIA_ROOT, m.original);
    const publicTarget = path.join(MEDIA_ROOT, m.public);
    let createdOriginal = false; let createdPublic = false;
    if (!fs.existsSync(originalTarget)) { await fs.promises.writeFile(originalTarget, buffer, { flag: 'wx' }); createdOriginal = true; }
    if (!fs.existsSync(publicTarget)) {
      const optimized = await sharp(buffer, { failOn: 'error' }).rotate().webp({ quality: 84, effort: 4 }).toBuffer();
      await fs.promises.writeFile(publicTarget, optimized, { flag: 'wx' }); createdPublic = true;
    }
    written.push({ ...m, createdOriginal, createdPublic, publicBytes: fs.statSync(publicTarget).size });
  }
  return written;
}

// ------------------------------------------------------------ db checks
async function databaseChecks(db, docs) {
  const products = db.collection('products');
  const planned = { skus: new Set(), slugs: new Set() };
  const results = [];
  const existingAll = await products.find({}, { projection: { name: 1, sku: 1, slug: 1, supplierKey: 1, brand: 1, 'variants.sku': 1, tags: 1 } }).toArray();
  const allSkus = new Map();
  for (const e of existingAll) { if (e.sku) allSkus.set(e.sku, e); for (const v of e.variants || []) if (v.sku) allSkus.set(v.sku, e); }
  for (const entry of docs) {
    const d = entry.doc;
    const r = { sku: d.sku, name: d.name, supplierKey: d.supplierKey, action: 'insert', conflicts: [] };
    const already = existingAll.find(e => e.supplierKey === d.supplierKey);
    if (already) { r.action = 'skip_existing'; r.existingId = String(already._id); results.push(r); continue; }
    for (const sku of [d.sku, ...d.variants.map(v => v.sku)]) {
      if (allSkus.has(sku)) r.conflicts.push({ type: 'sku_taken', sku, by: String(allSkus.get(sku)._id) });
      if (planned.skus.has(sku)) r.conflicts.push({ type: 'sku_duplicate_in_plan', sku });
      planned.skus.add(sku);
    }
    const slugOwner = existingAll.find(e => e.slug === d.slug);
    if (slugOwner) r.conflicts.push({ type: 'slug_taken', slug: d.slug, by: String(slugOwner._id) });
    if (planned.slugs.has(d.slug)) r.conflicts.push({ type: 'slug_duplicate_in_plan', slug: d.slug });
    planned.slugs.add(d.slug);
    const nameTwin = existingAll.find(e => normWords(e.name) === normWords(d.name));
    if (nameTwin) r.conflicts.push({ type: 'same_title', existing: nameTwin.name, by: String(nameTwin._id) });
    // Same brand + same designer collection / design code already in the catalogue?
    const line = (d.specifications.find(s => s.key === 'designer_collection') || {}).value;
    const code = (d.specifications.find(s => s.key === 'design_code') || {}).value;
    for (const e of existingAll) {
      if (!e.brand || normWords(e.brand) !== normWords(d.brand)) continue;
      const hay = ` ${normWords(e.name)} ${(e.tags || []).map(normWords).join(' ')} `;
      // A design code identifies the design; the collection line only does
      // when there is no code (several Maria.B. codes share one line).
      const sameDesign = code ? hay.includes(` ${normWords(code)} `) : (line && hay.includes(` ${normWords(line)} `));
      if (sameDesign) r.conflicts.push({ type: 'same_brand_design', existing: e.name, by: String(e._id) });
    }
    if (r.conflicts.length) r.action = 'conflict';
    results.push(r);
  }
  return results;
}

function schemaValidate(docs) {
  // Validation only: constructing a document runs no hooks and writes nothing.
  const Product = require('../../models/product');
  for (const entry of docs) {
    const err = new Product(entry.doc).validateSync();
    if (err) issue('blocking', 'schema_invalid', `${entry.doc.sku}: ${err.message}`, { sku: entry.doc.sku });
  }
}

async function readBackupProductIds(backupDir) {
  const file = path.join(backupDir, 'product-ids.json');
  if (!fs.existsSync(file)) throw new Error(`Backup has no product-ids.json: ${backupDir}`);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

async function readEjsonLines(file) {
  const docs = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file), crlfDelay: Infinity });
  for await (const line of rl) if (line.trim()) docs.push(EJSON.parse(line, { relaxed: false }));
  return docs;
}

// ----------------------------------------------------------------- verify
async function verify(db, backupDir) {
  const out = { checks: {} };
  const products = db.collection('products');
  const backupProducts = await readEjsonLines(path.join(backupDir, 'products.ejson'));
  const live = new Map((await products.find({ _id: { $in: backupProducts.map(p => p._id) } }).toArray()).map(p => [String(p._id), p]));
  const changed = [];
  const isWinter = doc => String(doc.supplierKey || '').startsWith(C.SUPPLIER_KEY_PREFIX);
  const { MANAGED } = require('./corrections');
  const winterIdentityProblems = [];
  for (const original of backupProducts) {
    const now = live.get(String(original._id));
    if (!now) { changed.push({ id: String(original._id), problem: 'missing' }); continue; }
    if (!isWinter(original)) {
      if (EJSON.stringify(now, { relaxed: false }) !== EJSON.stringify(original, { relaxed: false })) changed.push({ id: String(original._id), problem: 'modified' });
      continue;
    }
    // Winter products may be corrected, but only in importer-managed fields;
    // identity, stock and variant identities must be preserved.
    const strip = doc => { const copy = { ...doc }; for (const f of [...MANAGED, 'updatedAt']) delete copy[f]; return EJSON.stringify(copy, { relaxed: false }); };
    if (strip(now) !== strip(original)) winterIdentityProblems.push({ sku: original.sku, problem: 'unmanaged field changed' });
    for (const v of original.variants || []) {
      const live = (now.variants || []).find(x => String(x._id) === String(v._id));
      if (!live) winterIdentityProblems.push({ sku: original.sku, problem: `variant ${v.sku} removed` });
      else if (['sku', 'stock', 'availabilityStatus', 'inventoryMode'].some(f => EJSON.stringify(live[f] ?? null, { relaxed: false }) !== EJSON.stringify(v[f] ?? null, { relaxed: false }))) winterIdentityProblems.push({ sku: original.sku, problem: `variant ${v.sku} identity/stock changed` });
    }
  }
  const nonWinter = backupProducts.filter(p => !isWinter(p));
  out.checks.originalProducts = { expected: nonWinter.length, present: nonWinter.filter(p => live.has(String(p._id))).length, unchangedDocuments: nonWinter.length - changed.filter(c => nonWinter.some(p => String(p._id) === c.id)).length, changed };
  out.checks.winterIdentity = { backupWinterProducts: backupProducts.length - nonWinter.length, problems: winterIdentityProblems, ok: !winterIdentityProblems.length };
  const imported = await products.find({ supplierKey: { $regex: `^${C.SUPPLIER_KEY_PREFIX}` } }).toArray();
  const total = await products.countDocuments();
  out.checks.counts ={ original: nonWinter.length, imported: imported.length, total, equation: `${nonWinter.length} + ${imported.length} = ${nonWinter.length + imported.length}`, ok: total === nonWinter.length + imported.length };
  const dupSku = await products.aggregate([{ $project: { s: { $setUnion: [[{ $ifNull: ['$sku', null] }], { $map: { input: { $ifNull: ['$variants', []] }, in: '$$this.sku' } }] } } }, { $unwind: '$s' }, { $match: { s: { $nin: [null, ''] } } }, { $group: { _id: '$s', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray();
  const dupSlug = await products.aggregate([{ $match: { slug: { $type: 'string' } } }, { $group: { _id: '$slug', n: { $sum: 1 } } }, { $match: { n: { $gt: 1 } } }]).toArray();
  out.checks.uniqueness = { duplicateSkus: dupSku, duplicateSlugs: dupSlug, ok: !dupSku.length && !dupSlug.length };
  const missingMedia = [];
  for (const p of imported) for (const url of new Set([p.image, ...(p.images || []), ...(p.variants || []).flatMap(v => v.images || [])])) {
    const file = path.join(MEDIA_ROOT, 'products', path.basename(url));
    if (!url.startsWith('/media/products/') || !fs.existsSync(file)) missingMedia.push({ sku: p.sku, url });
  }
  out.checks.media = { missing: missingMedia, ok: !missingMedia.length };
  const OPERATIONAL = ['orders', 'users', 'paymentsubmissions', 'paymentconfigurations', 'refunds', 'arrangementrequests', 'admins', 'reviews', 'offlinesales', 'inventorytransactions'];
  const manifest = JSON.parse(fs.readFileSync(path.join(backupDir, 'manifest.json'), 'utf8'));
  const operational = {};
  for (const name of OPERATIONAL) {
    if (!manifest.collections[name]) continue;
    const hash = crypto.createHash('sha256');
    let count = 0;
    for await (const doc of db.collection(name).find({}).sort({ _id: 1 })) { hash.update(`${EJSON.stringify(doc, { relaxed: false })}\n`); count += 1; }
    operational[name] = { count, expected: manifest.collections[name].count, identical: hash.digest('hex') === manifest.collections[name].sha256 };
  }
  out.checks.operationalCollections = operational;
  out.imported = imported.map(p => ({ id: String(p._id), sku: p.sku, slug: p.slug, name: p.name, price: p.price, compareAtPrice: p.compareAtPrice, variants: (p.variants || []).map(v => `${v.options?.color} (${v.sku})`), status: p.status, stock: p.stock, availabilityStatus: p.availabilityStatus }));
  out.ok = !changed.length && out.checks.winterIdentity.ok && out.checks.counts.ok && out.checks.uniqueness.ok && out.checks.media.ok && Object.values(operational).every(o => o.identical);
  return out;
}

// ------------------------------------------------------------------- main
function writeReport(name, data) {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const file = path.join(OUT_DIR, `${name}-${STAMP}.json`);
  fs.writeFileSync(file, JSON.stringify(data, (k, v) => (k === 'abs' || k === 'kvLookup' || k === 'dhash' ? undefined : v), 2));
  return file;
}

function auditSummary(scan, plan) {
  const totalImages = scan.folders.reduce((n, f) => n + f.images.length, 0);
  return {
    sourceRoot: scan.root,
    foldersScanned: scan.folders.length,
    detailsFiles: scan.folders.filter(f => f.detailsFile).length,
    detailsWithData: scan.folders.filter(f => f.parsed).length,
    detailsEmpty: scan.folders.filter(f => f.detailsEmpty).map(f => f.folder),
    imagesDiscovered: totalImages,
    imagesMatched: plan.claimedCount,
    imagesUnreferenced: plan.unreferenced.length,
    designs: plan.groups.length,
    folders: scan.folders.map(f => ({ folder: f.folder, images: f.images.length, details: f.detailsFile ? (f.detailsEmpty ? 'empty' : f.detailsEncoding) : 'missing', brand: f.parsed?.brand || null, collection: f.parsed?.collection || null })),
  };
}

async function main() {
  const scan = scanSource();
  const plan = buildPlan(scan);
  const audit = auditSummary(scan, plan);
  if (MODE === 'audit') {
    const file = writeReport('audit', { audit, groups: plan.groups.map(g => ({ key: g.source.key, mode: g.source.mode, details: `${g.source.detailsFolder}/Details.txt`, imageFolder: g.imageFolder, brand: g.parsed.brand, collection: g.parsed.collection, pricing: g.parsed.pricing, pieces: g.parsed.pieces, items: g.items })), issues });
    console.log(JSON.stringify({ mode: MODE, report: file, ...audit, folders: undefined, issues: countIssues() }, null, 2));
    return;
  }

  const { client, db, target } = await connect();
  try {
    if (MODE === 'verify') {
      const backupDir = path.resolve(String(arg('backup', '')));
      const result = await verify(db, backupDir);
      const file = writeReport('verify', { target: target.display, backupDir, ...result });
      console.log(JSON.stringify({ mode: MODE, report: file, ok: result.ok, checks: { ...result.checks, originalProducts: { ...result.checks.originalProducts, changed: result.checks.originalProducts.changed.length } } }, null, 2));
      if (!result.ok) process.exitCode = 1;
      return;
    }

    const categories = await db.collection('categories').find({}).toArray();
    const categoriesByPath = new Map(categories.map(c => [c.path, c]));
    const media = await planMedia(plan);
    const docs = buildDocuments(plan, categoriesByPath, media);
    const existingMedia = await compareWithExistingMedia(media);
    for (const m of existingMedia.matches) issue('blocking', 'image_near_duplicate', `${m.source} resembles existing ${m.existing} (distance ${m.distance})`);
    const dbResults = await databaseChecks(db, docs);
    for (const r of dbResults) for (const c of r.conflicts) issue('blocking', `conflict_${c.type}`, `${r.sku} ${r.name}: ${JSON.stringify(c)}`, { sku: r.sku });
    if (MODE !== 'dry-run') schemaValidate(docs);

    const toInsert = docs.filter(e => dbResults.find(r => r.supplierKey === e.doc.supplierKey).action === 'insert');
    const skipped = dbResults.filter(r => r.action === 'skip_existing');
    const blocking = issues.filter(i => i.severity === 'blocking');
    const clothingFilters = C.CATEGORY_FILTER ? (categoriesByPath.get(C.CATEGORY_FILTER.categoryPath) || {}).filters || [] : [];
    const filterChangeNeeded = Boolean(C.CATEGORY_FILTER) && !clothingFilters.some(f => f.key === C.CATEGORY_FILTER.filter.key);
    const productCount = await db.collection('products').countDocuments();
    const report = {
      target: target.display, mode: MODE, audit,
      productCountBefore: productCount,
      plannedProducts: docs.length, plannedVariants: docs.reduce((n, e) => n + e.doc.variants.length, 0),
      toInsert: toInsert.length, skippedExisting: skipped.length,
      categoryFilterChange: filterChangeNeeded ? { categoryPath: C.CATEGORY_FILTER.categoryPath, add: C.CATEGORY_FILTER.filter } : null,
      existingMediaCompared: existingMedia.existingFilesCompared, nearDuplicateImages: existingMedia.matches,
      databaseChecks: dbResults,
      products: docs.map(e => ({ sku: e.doc.sku, name: e.doc.name, slug: e.doc.slug, brand: e.doc.brand, price: e.doc.price, compareAtPrice: e.doc.compareAtPrice, category: e.doc.categoryKeys[e.doc.categoryKeys.length - 1], variants: e.doc.variants.map(v => ({ sku: v.sku, colour: v.options.color, image: v.images[0] })), image: e.doc.image, images: e.doc.images, sourceImages: e.sourceImages, details: e.detailsFile, specifications: e.doc.specifications.map(s => `${s.label}: ${s.value}`), review: e.doc.catalogReview.reasons })),
      mediaManifest: [...media.values()],
      issues,
    };

    if (MODE === 'diff' || MODE === 'correct') {
      await runCorrections({ db, target, docs, dbResults, media, report, blocking, filterChangeNeeded, productCount, mode: MODE, arg, writeReport, writeMedia, readBackupProductIds, issue });
      return;
    }

    if (MODE !== 'import') {
      if (arg('show-docs')) report.documents = docs.map(e => e.doc);
      const file = writeReport(MODE, report);
      console.log(JSON.stringify({ mode: MODE, report: file, productCountBefore: productCount, plannedProducts: report.plannedProducts, plannedVariants: report.plannedVariants, toInsert: toInsert.length, skippedExisting: skipped.length, nearDuplicateImages: existingMedia.matches.length, issues: countIssues() }, null, 2));
      if (MODE === 'validate' && blocking.length) process.exitCode = 1;
      return;
    }

    // ------------------------------------------------------------ import
    if (blocking.length) throw new Error(`Refusing to import: ${blocking.length} blocking issue(s). Run --mode=validate.`);
    if (!toInsert.length && !filterChangeNeeded) {
      console.log(JSON.stringify({ mode: MODE, inserted: 0, skippedExisting: skipped.length, productCountBefore: productCount, message: 'Nothing to import: every product already exists and the category filter is present. No run recorded. (Corrections to existing products use --mode=correct.)' }, null, 2));
      return;
    }
    const backupDir = path.resolve(String(arg('backup', '')));
    if (!arg('backup')) throw new Error('--backup=<backupDir> is required for --mode=import (create one with scripts/catalog-upgrade/backup.js).');
    const backupIds = await readBackupProductIds(backupDir);
    const liveIds = (await db.collection('products').find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray()).map(d => String(d._id));
    const ourIds = new Set((await db.collection('products').find({ supplierKey: { $regex: `^${C.SUPPLIER_KEY_PREFIX}` } }, { projection: { _id: 1 } }).toArray()).map(d => String(d._id)));
    // Compare the non-winter products only: the backup may predate or follow
    // an earlier winter import; winter products themselves are never deleted.
    if (JSON.stringify(liveIds.filter(id => !ourIds.has(id))) !== JSON.stringify(backupIds.filter(id => !ourIds.has(id)))) throw new Error('Backup product ids do not match the live database. Take a fresh backup first.');
    const mediaWritten = await writeMedia(media);
    const runId = new ObjectId();
    const ledger = db.collection('catalogimportruns');
    await ledger.insertOne({ _id: runId, source: RUN_SOURCE, status: 'started', startedAt: new Date(), backupDir, productCountBefore: productCount, insertedProductIds: [], categoryFilterChange: null, mediaFiles: mediaWritten.map(m => ({ source: m.source, sha256: m.sha256, original: m.original, public: m.public, createdOriginal: m.createdOriginal, createdPublic: m.createdPublic })) });
    const inserted = [];
    const failed = [];
    for (const entry of toInsert) {
      try {
        await db.collection('products').insertOne(entry.doc);
        inserted.push(entry.doc._id);
        await ledger.updateOne({ _id: runId }, { $push: { insertedProductIds: entry.doc._id } });
      } catch (error) {
        failed.push({ sku: entry.doc.sku, error: error.message });
      }
    }
    let filterChange = null;
    if (filterChangeNeeded) {
      const cat = categoriesByPath.get(C.CATEGORY_FILTER.categoryPath);
      const before = cat.filters === undefined ? null : cat.filters;
      const after = [...(cat.filters || []), C.CATEGORY_FILTER.filter];
      const res = await db.collection('categories').updateOne({ _id: cat._id, filters: before === null ? { $exists: false } : before }, { $set: { filters: after, updatedAt: new Date() } });
      filterChange = { categoryId: cat._id, path: cat.path, before, after, updatedAtBefore: cat.updatedAt || null, applied: res.modifiedCount === 1 };
    }
    const productCountAfter = await db.collection('products').countDocuments();
    await ledger.updateOne({ _id: runId }, { $set: { status: failed.length ? 'partial' : 'completed', finishedAt: new Date(), categoryFilterChange: filterChange, failed, productCountAfter } });
    const result = { ...report, runId: String(runId), inserted: inserted.map(String), failed, categoryFilterChange: filterChange, productCountAfter, mediaWritten: mediaWritten.map(m => ({ source: m.source, url: m.url, createdOriginal: m.createdOriginal, createdPublic: m.createdPublic, publicBytes: m.publicBytes })) };
    const file = writeReport('import', result);
    fs.writeFileSync(path.join(OUT_DIR, 'media-manifest.json'), JSON.stringify({ generatedAt: new Date().toISOString(), mediaRoot: 'MEDIA_STORAGE_ROOT (local: backend/data/media)', publicUrlPrefix: '/media/products/', files: mediaWritten.map(m => ({ source: m.source, sha256: m.sha256, width: m.width, height: m.height, originalBytes: m.bytes, original: m.original, public: m.public, publicBytes: m.publicBytes, url: m.url })) }, null, 2));
    console.log(JSON.stringify({ mode: MODE, report: file, runId: String(runId), inserted: inserted.length, failed: failed.length, skippedExisting: skipped.length, productCountBefore: productCount, productCountAfter, categoryFilterChange: filterChange && filterChange.applied }, null, 2));
    if (failed.length) process.exitCode = 1;
  } finally {
    await client.close();
  }
}

function countIssues() {
  return issues.reduce((acc, i) => { acc[i.severity] = (acc[i.severity] || 0) + 1; return acc; }, {});
}

main().catch(error => { console.error(error.stack || error.message); process.exitCode = 1; });
