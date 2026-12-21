'use strict';
/**
 * Local release generator. Compares the local catalog with a production
 * baseline (a restored production backup) and writes a versioned release
 * package. Read-only on both databases; never connects to production.
 *
 * Only catalog data is read (products, categories, storefront settings, SKU
 * counters). Customers, orders, payments, admins and every other collection
 * are never read into a release.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  CATEGORY_CONTENT_FIELDS, CATEGORY_CREATE_FIELDS, FORMAT_VERSION, INDEX_MODELS,
  PRODUCT_CONTENT_FIELDS, PRODUCT_PRIVATE_FIELDS, PROTECTED_COLLECTIONS,
  PROTECTED_INVENTORY_FIELDS, RELEASE_TYPES, SETTING_FIELDS, VARIANT_CONTENT_FIELDS,
} = require('./constants');
const { releaseChecksum, sameValue, sortKeys, toEjson } = require('./canonical');
const { mediaRefs, mediaFilename, validateRelease } = require('./validationService');

const IGNORED_FIELDS = new Set(['_id', '__v', 'createdAt', 'updatedAt', 'rating', 'numReviews', 'weaviateId', 'pineconeId', 'supplierImageSources', 'categoryId']);
const TEST_PATTERN = /^(demo|test|qa)[-_]/i;

function plain(value) {
  return JSON.parse(JSON.stringify(toEjson(value)));
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function isTestProduct(product) {
  const tags = (product.tags || []).map((tag) => String(tag).toLowerCase());
  return TEST_PATTERN.test(String(product.sku || '')) || tags.includes('demo') || tags.includes('test product') || /local-demo/i.test(String(product.supplierKey || ''));
}

const isNumeric = (item) => (item.inventoryMode || 'NUMERIC') === 'NUMERIC';
const isSoldOut = (item) => isNumeric(item) && (Number(item.stock) || 0) === 0;

function stripPrivate(doc) {
  const out = { ...doc };
  for (const field of PRODUCT_PRIVATE_FIELDS) delete out[field];
  delete out.categoryId; // resolved from categoryKeys in production
  delete out.createdAt;
  delete out.updatedAt;
  return out;
}

/** Latest timestamp present in the baseline: orders after it are "since the snapshot". */
async function baselineSnapshotAt(baseline) {
  const candidates = [];
  for (const [collection, field] of [['orders', 'createdAt'], ['orders', 'updatedAt'], ['products', 'updatedAt'], ['paymentsubmissions', 'createdAt'], ['users', 'updatedAt'], ['adminauditlogs', 'createdAt'], ['inventorytransactions', 'createdAt']]) {
    const doc = await baseline.collection(collection).find({ [field]: { $type: 'date' } }).sort({ [field]: -1 }).limit(1).next().catch(() => null);
    if (doc?.[field]) candidates.push(doc[field]);
  }
  return candidates.length ? new Date(Math.max(...candidates.map((date) => date.getTime()))) : null;
}

function diffFields(local, base, fields) {
  const changes = {};
  for (const field of fields) {
    if (!sameValue(field, local[field], base[field])) changes[field] = { from: plain(base[field] ?? null), to: plain(local[field] ?? null) };
  }
  return changes;
}

/**
 * @param {object} input
 * @param {import('mongodb').Db} input.local      local catalog database
 * @param {import('mongodb').Db} input.baseline   restored production baseline
 * @param {'initial'|'incremental'} input.type
 * @param {string} input.version
 * @param {number} input.sequence
 * @param {string[]} input.dependencies
 * @param {string} input.description
 * @param {string} input.localMediaDir       folder with local product images
 * @param {string|null} input.productionMediaDir  folder with the production media snapshot (images already on the server)
 * @param {string} input.baselineLabel
 * @param {string[]} [input.excludeSkus]
 * @param {string[]} [input.soldOutSkus]  products to mark sold out in production (incremental only);
 *   the product and each variant whose local numeric stock is 0 are listed
 * @param {string[]} [input.stockCountSkus]  products counted by hand (incremental only): their local stock,
 *   availability and inventory mode are packaged; items at 0 go to the sold-out list
 * @param {boolean} [input.renameSkus]  match products by document id and package changed SKUs as renames
 * @param {boolean} [input.soldOutOnly]  package only the sold-out list, no catalog changes
 */
async function generateRelease(input) {
  const type = input.type === 'initial' ? RELEASE_TYPES.INITIAL_CATALOG_SYNC : RELEASE_TYPES.INCREMENTAL_UPDATE;
  const initial = type === RELEASE_TYPES.INITIAL_CATALOG_SYNC;
  const soldOutSkus = [...new Set(input.soldOutSkus || [])];
  if (initial && soldOutSkus.length) throw new Error('A sold-out list is only allowed in an incremental release.');
  const countSkus = new Set(input.stockCountSkus || []);
  if (initial && (countSkus.size || input.renameSkus)) throw new Error('Stock counts and SKU renames are only allowed in an incremental release.');
  if (input.soldOutOnly && !soldOutSkus.length) throw new Error('--sold-out-only needs --sold-out=SKU1,SKU2.');
  const slug = initial ? 'initial-catalog-sync' : (input.soldOutOnly ? 'sold-out-update' : 'catalog-update');
  const releaseId = `fxh-db-${input.version}-${slug}`;
  const report = { excludedTestProducts: [], productsWithoutSku: [], productsOnlyInProduction: [], ignoredDifferences: {}, protectedInventoryDifferences: [], categoryStructureDifferences: [], missingLocalMedia: [], baselineConflicts: [] };
  const exclude = new Set(input.excludeSkus || []);

  const localProducts = await input.local.collection('products').find({}).toArray();
  const baseProducts = await input.baseline.collection('products').find({}).toArray();
  const baseBySku = new Map(baseProducts.filter((p) => p.sku).map((p) => [p.sku, p]));
  const localSkus = new Set(localProducts.map((p) => p.sku).filter(Boolean));
  const baseById = new Map(baseProducts.map((p) => [String(p._id), p]));
  /** Production product of a local one: same SKU, or same document with an old SKU. */
  const baseOf = (product) => {
    const sameSku = baseBySku.get(product.sku);
    if (sameSku || !input.renameSkus) return sameSku;
    const sameId = baseById.get(String(product._id));
    return sameId?.sku && !localSkus.has(sameId.sku) ? sameId : undefined;
  };
  const matched = new Set(localProducts.filter((p) => p.sku).map((p) => baseOf(p)?.sku).filter(Boolean));
  report.productsOnlyInProduction = baseProducts.filter((p) => p.sku && !matched.has(p.sku)).map((p) => p.sku);

  const products = [];
  const inventoryProposals = [];
  const skuRenames = [];
  const stockCounts = [];
  const soldOut = [];
  for (const product of localProducts) {
    if (!product.sku) { report.productsWithoutSku.push(String(product._id)); continue; }
    if (exclude.has(product.sku) || isTestProduct(product)) { report.excludedTestProducts.push(product.sku); continue; }
    const base = baseOf(product);
    if (!base) {
      if (product.status === 'archived') { report.excludedTestProducts.push(`${product.sku} (archived locally)`); continue; }
      products.push({ sku: product.sku, mode: 'create', doc: plain(stripPrivate(product)) });
      continue;
    }
    if (String(base._id) !== String(product._id)) report.baselineConflicts.push({ sku: product.sku, reason: 'Local and production use different document ids for this SKU; matched by SKU.' });

    const counted = countSkus.delete(product.sku);
    const count = { sku: base.sku, changes: {}, variants: [] };
    const zero = { sku: base.sku, product: false, variants: [] };
    const renamedVariants = [];
    const entry = { sku: base.sku, mode: 'update', changes: diffFields(product, base, PRODUCT_CONTENT_FIELDS) };
    for (const field of Object.keys({ ...product, ...base })) {
      if (IGNORED_FIELDS.has(field) || PRODUCT_CONTENT_FIELDS.includes(field) || PROTECTED_INVENTORY_FIELDS.includes(field) || field === 'variants') continue;
      if (!sameValue(field, product[field], base[field])) report.ignoredDifferences[field] = (report.ignoredDifferences[field] || 0) + 1;
    }
    const inventory = diffFields(product, base, PROTECTED_INVENTORY_FIELDS);
    if (Object.keys(inventory).length) {
      if (initial) { entry.inventory = inventory; inventoryProposals.push({ sku: product.sku, ...Object.fromEntries(Object.entries(inventory).map(([k, v]) => [k, `${JSON.stringify(v.from)} -> ${JSON.stringify(v.to)}`])) }); }
      else if (counted) { if (isSoldOut(product)) zero.product = true; else count.changes = inventory; }
      else report.protectedInventoryDifferences.push({ sku: product.sku, fields: Object.keys(inventory) });
    }

    const variants = [];
    const baseVariants = base.variants || [];
    for (const variant of product.variants || []) {
      const match = baseVariants.find((item) => (variant.sku && item.sku === variant.sku) || String(item._id) === String(variant._id));
      if (!match) {
        if (!variant.sku) { report.productsWithoutSku.push(`${product.sku} variant ${variant.key}`); continue; }
        variants.push({ sku: variant.sku, mode: 'create', doc: plain(variant) });
        continue;
      }
      const changes = diffFields(variant, match, VARIANT_CONTENT_FIELDS);
      const variantInventory = diffFields(variant, match, PROTECTED_INVENTORY_FIELDS);
      if (match.sku && variant.sku && match.sku !== variant.sku) {
        if (!input.renameSkus) throw new Error(`Variant SKU ${match.sku} was changed to ${variant.sku}. Add --rename-skus.`);
        renamedVariants.push({ from: match.sku, to: variant.sku });
      }
      const variantEntry = { sku: match.sku || variant.sku, mode: 'update', changes };
      if (Object.keys(variantInventory).length) {
        if (initial) { variantEntry.inventory = variantInventory; inventoryProposals.push({ sku: product.sku, variantSku: variantEntry.sku, ...Object.fromEntries(Object.entries(variantInventory).map(([k, v]) => [k, `${JSON.stringify(v.from)} -> ${JSON.stringify(v.to)}`])) }); }
        else if (counted) { if (isSoldOut(variant)) zero.variants.push(variantEntry.sku); else count.variants.push({ sku: variantEntry.sku, changes: variantInventory }); }
        else report.protectedInventoryDifferences.push({ sku: product.sku, variantSku: variantEntry.sku, fields: Object.keys(variantInventory) });
      }
      if (Object.keys(changes).length || variantEntry.inventory) variants.push(variantEntry);
    }
    if (base.sku !== product.sku || renamedVariants.length) skuRenames.push({ sku: base.sku, to: product.sku, variants: renamedVariants });
    if (Object.keys(count.changes).length || count.variants.length) stockCounts.push(count);
    if (zero.product || zero.variants.length) soldOut.push(zero);
    if (variants.length) entry.variants = variants;
    if (Object.keys(entry.changes).length || entry.inventory || entry.variants) products.push(entry);
  }

  if (countSkus.size) throw new Error(`Stock count SKUs not found on both sides: ${[...countSkus].join(', ')}`);

  // Sold-out list: only what is really sold out locally (numeric stock 0).
  for (const sku of soldOutSkus) {
    const product = localProducts.find((item) => item.sku === sku);
    if (product && soldOut.some((entry) => entry.sku === (baseOf(product)?.sku || sku))) throw new Error(`${sku} is in both the stock count and the sold-out list.`);
    if (!product) throw new Error(`Sold-out SKU ${sku} does not exist in the local catalog.`);
    const productSoldOut = isNumeric(product) && (Number(product.stock) || 0) === 0;
    const variants = (product.variants || []).filter((variant) => variant.sku && isNumeric(variant) && (Number(variant.stock) || 0) === 0).map((variant) => variant.sku);
    if (!productSoldOut && !variants.length) throw new Error(`Sold-out SKU ${sku} has no numeric stock at 0 locally. Mark it sold out locally first.`);
    soldOut.push({ sku: baseOf(product)?.sku || sku, product: productSoldOut, variants: variants.map((variantSku) => skuRenames.flatMap((entry) => entry.variants).find((row) => row.to === variantSku)?.from || variantSku) });
  }
  if (input.soldOutOnly && (skuRenames.length || stockCounts.length)) throw new Error('--sold-out-only cannot be combined with a stock count or SKU renames.');
  if (input.soldOutOnly) products.length = 0;

  // Categories.
  const localCategories = await input.local.collection('categories').find({}).toArray();
  const baseCategories = await input.baseline.collection('categories').find({}).toArray();
  const baseByPath = new Map(baseCategories.map((c) => [c.path || c.slug, c]));
  const categories = [];
  for (const category of localCategories) {
    const key = category.path || category.slug;
    const base = baseByPath.get(key);
    if (!base) {
      const doc = Object.fromEntries(CATEGORY_CREATE_FIELDS.filter((field) => category[field] !== undefined).map((field) => [field, category[field]]));
      doc.path = key;
      categories.push({ path: key, mode: 'create', doc: plain(doc) });
      continue;
    }
    const changes = diffFields(category, base, CATEGORY_CONTENT_FIELDS);
    if (Object.keys(changes).length) categories.push({ path: key, mode: 'update', changes });
    if (!sameValue('parentSlug', category.parentSlug, base.parentSlug) || !sameValue('slug', category.slug, base.slug)) report.categoryStructureDifferences.push(key);
  }

  // Storefront settings (homepage configuration).
  const settings = [];
  for (const [collection, fields] of Object.entries(SETTING_FIELDS)) {
    for (const doc of await input.local.collection(collection).find({}).toArray()) {
      const base = await input.baseline.collection(collection).findOne({ key: doc.key });
      if (!base) continue;
      const changes = diffFields(doc, base, fields);
      if (Object.keys(changes).length) settings.push({ collection, key: doc.key, changes });
    }
  }

  // SKU counters are only ever raised.
  const counters = [];
  for (const doc of await input.local.collection('sku_counters').find({}).toArray()) {
    const base = await input.baseline.collection('sku_counters').findOne({ _id: doc._id });
    if (Number(doc.value) > Number(base?.value || 0)) counters.push({ id: doc._id, minValue: Number(doc.value) });
  }

  if (input.soldOutOnly) { categories.length = 0; settings.length = 0; counters.length = 0; }

  // Media.
  const needed = new Set();
  for (const entry of products) {
    if (entry.mode === 'create') mediaRefs(entry.doc).forEach((name) => needed.add(name));
    for (const field of ['image', 'images']) {
      const to = entry.changes?.[field]?.to;
      (Array.isArray(to) ? to : [to]).map(mediaFilename).filter(Boolean).forEach((name) => needed.add(name));
    }
    for (const variant of entry.variants || []) if (variant.mode === 'create') mediaRefs({ images: variant.doc.images }).forEach((name) => needed.add(name));
  }
  for (const entry of categories) { const name = mediaFilename(entry.doc?.image || entry.changes?.image?.to); if (name) needed.add(name); }
  const media = [];
  const packaged = [];
  for (const name of [...needed].sort()) {
    const onServer = input.productionMediaDir && fs.existsSync(path.join(input.productionMediaDir, name));
    const local = path.join(input.localMediaDir, name);
    if (onServer) { media.push({ file: name, sha256: sha256File(path.join(input.productionMediaDir, name)), bytes: fs.statSync(path.join(input.productionMediaDir, name)).size, source: 'server' }); continue; }
    if (!fs.existsSync(local)) { report.missingLocalMedia.push(name); continue; }
    media.push({ file: name, sha256: sha256File(local), bytes: fs.statSync(local).size, source: 'package' });
    packaged.push(local);
  }

  const snapshotAt = await baselineSnapshotAt(input.baseline);
  const newCount = products.filter((p) => p.mode === 'create').length;
  const updates = products.filter((p) => p.mode === 'update');
  const brandsBefore = new Set(baseProducts.map((p) => p.brand).filter(Boolean));
  const newBrands = [...new Set(products.filter((p) => p.mode === 'create').map((p) => p.doc.brand).filter((brand) => brand && !brandsBefore.has(brand)))];
  const summary = {
    totalLocalProducts: localProducts.length,
    totalBaselineProducts: baseProducts.length,
    newProducts: newCount,
    existingProductsToUpdate: updates.filter((p) => Object.keys(p.changes).length || (p.variants || []).some((v) => v.mode === 'create' || Object.keys(v.changes || {}).length)).length,
    newVariants: products.reduce((sum, p) => sum + (p.mode === 'create' ? (p.doc.variants || []).length : (p.variants || []).filter((v) => v.mode === 'create').length), 0),
    requiredMedia: media.length,
    packagedMedia: packaged.length,
    packagedMediaBytes: media.filter((m) => m.source === 'package').reduce((sum, m) => sum + m.bytes, 0),
    newCategories: categories.filter((c) => c.mode === 'create').length,
    categoryUpdates: categories.filter((c) => c.mode === 'update').length,
    newBrands,
    priceChanges: updates.reduce((sum, p) => sum + ['price', 'compareAtPrice', 'sellingPrice'].filter((f) => p.changes[f]).length + (p.variants || []).filter((v) => v.changes?.price).length, 0),
    proposedInventoryAdjustments: initial ? inventoryProposals.length : 0,
    protectedInventoryDifferences: report.protectedInventoryDifferences.length,
    settingChanges: settings.length,
    counterUpdates: counters.length,
    soldOutItems: soldOut.reduce((sum, entry) => sum + (entry.product ? 1 : 0) + entry.variants.length, 0),
    stockCountItems: stockCounts.reduce((sum, entry) => sum + (Object.keys(entry.changes).length ? 1 : 0) + entry.variants.length, 0),
    skuRenames: skuRenames.length,
    baselineConflicts: report.baselineConflicts.length,
    protectedCollections: PROTECTED_COLLECTIONS,
  };

  const release = {
    formatVersion: FORMAT_VERSION,
    releaseId,
    version: input.version,
    sequence: input.sequence,
    type,
    description: input.description,
    createdAt: new Date().toISOString(),
    dependencies: input.dependencies || [],
    baseline: { label: input.baselineLabel, snapshotAt: snapshotAt ? snapshotAt.toISOString() : null, products: baseProducts.length, categories: baseCategories.length },
    validationRules: { requireVerifiedBackup: true, requireMediaForActivation: true, stockPolicy: initial ? 'initial-three-way' : 'protect-existing' },
    media,
    operations: { categories, products, settings, counters, indexes: input.soldOutOnly ? [] : Object.keys(INDEX_MODELS).map((model) => ({ model })), ...(soldOut.length ? { soldOut } : {}), ...(stockCounts.length ? { stockCounts } : {}), ...(skuRenames.length ? { skuRenames } : {}) },
    summary,
  };
  release.checksum = { algorithm: 'sha256', payload: releaseChecksum(release) };
  return { release, packaged, report, inventoryProposals };
}

function summaryMarkdown({ release, report, inventoryProposals }) {
  const s = release.summary;
  const lines = [
    `# Database release ${release.version} (${release.type})`, '',
    release.description, '',
    `- Release ID: \`${release.releaseId}\``,
    `- Created: ${release.createdAt}`,
    `- Baseline: ${release.baseline.label} (snapshot ${release.baseline.snapshotAt || 'unknown'})`,
    `- Checksum (sha256): \`${release.checksum.payload}\``,
    `- Dependencies: ${release.dependencies.length ? release.dependencies.join(', ') : 'none'}`, '',
    '## Contents', '',
    '| Item | Count |', '|---|---|',
    `| Local products | ${s.totalLocalProducts} |`,
    `| Products in production baseline | ${s.totalBaselineProducts} |`,
    `| New products | ${s.newProducts} |`,
    `| Existing products with content updates | ${s.existingProductsToUpdate} |`,
    `| New variants | ${s.newVariants} |`,
    `| Required media / packaged | ${s.requiredMedia} / ${s.packagedMedia} (${(s.packagedMediaBytes / 1048576).toFixed(1)} MB) |`,
    `| New categories / category updates | ${s.newCategories} / ${s.categoryUpdates} |`,
    `| New brands | ${s.newBrands.length ? s.newBrands.join(', ') : 0} |`,
    `| Price changes | ${s.priceChanges} |`,
    `| Proposed initial inventory adjustments | ${s.proposedInventoryAdjustments} |`,
    `| Inventory differences protected (not applied) | ${s.protectedInventoryDifferences} |`,
    `| Storefront setting changes | ${s.settingChanges} |`,
    `| SKU counter raises | ${s.counterUpdates} |`,
    `| Marked sold out (products + variants) | ${s.soldOutItems || 0} |`,
    `| Stock count corrections (products + variants) | ${s.stockCountItems || 0} |`,
    `| SKU renames | ${s.skuRenames || 0} |`, '',
    '## Protected collections (never read or written)', '', s.protectedCollections.map((c) => `\`${c}\``).join(', '), '',
    '## Not included', '',
    `- Products only in production (never deleted): ${report.productsOnlyInProduction.length}`,
    `- Excluded test/demo products: ${report.excludedTestProducts.length}`,
    `- Products without SKU (cannot be matched): ${report.productsWithoutSku.length}`,
    `- Category structure differences (not moved): ${report.categoryStructureDifferences.length}`,
    `- Other field differences ignored (not on the allowlist): ${Object.entries(report.ignoredDifferences).map(([f, n]) => `${f} ×${n}`).join(', ') || 'none'}`,
    `- Missing local media: ${report.missingLocalMedia.length}`, '',
    'Payment configuration, payment methods and account details are never part of a release.', '',
  ];
  const soldOut = release.operations.soldOut || [];
  if (soldOut.length) {
    lines.push('## Marked sold out', '', 'Numeric stock is set to 0 and availability to OUT_OF_STOCK in production. Stock is never raised.', '', '| SKU | Product | Variants |', '|---|---|---|');
    for (const entry of soldOut) lines.push(`| ${entry.sku} | ${entry.product ? 'yes' : 'no'} | ${entry.variants.join(', ') || '-'} |`);
    lines.push('');
  }
  const counts = release.operations.stockCounts || [];
  if (counts.length) {
    const text = (changes) => Object.entries(changes).map(([field, change]) => `${field}: ${JSON.stringify(change.from)} -> ${JSON.stringify(change.to)}`).join('; ');
    lines.push('## Stock count', '', 'Applied where production still has the old value and nothing was sold since; otherwise the item needs approval.', '', '| SKU | Changes |', '|---|---|');
    for (const entry of counts) for (const row of [entry, ...entry.variants]) if (Object.keys(row.changes).length) lines.push(`| ${row.sku} | ${text(row.changes)} |`);
    lines.push('');
  }
  const renames = release.operations.skuRenames || [];
  if (renames.length) {
    lines.push('## SKU renames', '', '| Old SKU | New SKU | Variants |', '|---|---|---|');
    for (const entry of renames) lines.push(`| ${entry.sku} | ${entry.to} | ${entry.variants.length} |`);
    lines.push('');
  }
  if (inventoryProposals.length) {
    lines.push('## Proposed initial inventory adjustments', '', 'Applied only where production still has the snapshot value and no orders were placed since; otherwise shown as a conflict for explicit approval in the dashboard.', '', '| SKU | Variant | Changes |', '|---|---|---|');
    for (const row of inventoryProposals) {
      const { sku, variantSku, ...fields } = row;
      lines.push(`| ${sku} | ${variantSku || ''} | ${Object.entries(fields).map(([k, v]) => `${k}: ${v}`).join('; ')} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

function writeRelease({ release, packaged, report, inventoryProposals }, releasesRoot, manifestsRoot) {
  const folder = path.join(releasesRoot, release.releaseId.replace(/^fxh-db-/, ''));
  if (fs.existsSync(folder)) throw new Error(`${folder} already exists. Releases are immutable; use a new version.`);
  fs.mkdirSync(path.join(folder, 'media'), { recursive: true });
  for (const file of packaged) fs.copyFileSync(file, path.join(folder, 'media', path.basename(file)));
  fs.writeFileSync(path.join(folder, 'release.json'), `${JSON.stringify(sortKeys(release), null, 1)}\n`);
  fs.writeFileSync(path.join(folder, 'SUMMARY.md'), summaryMarkdown({ release, report, inventoryProposals }));
  fs.mkdirSync(manifestsRoot, { recursive: true });
  fs.writeFileSync(path.join(manifestsRoot, `${release.releaseId}.manifest.json`), `${JSON.stringify({ releaseId: release.releaseId, version: release.version, type: release.type, checksum: release.checksum.payload, summary: release.summary, report, inventoryProposals }, null, 1)}\n`);
  const check = validateRelease(JSON.parse(fs.readFileSync(path.join(folder, 'release.json'), 'utf8')), { mediaDir: path.join(folder, 'media') });
  return { folder, validation: check };
}

module.exports = { generateRelease, isTestProduct, summaryMarkdown, writeRelease };
