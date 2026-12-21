'use strict';
/**
 * Structural validation of a release package. Used by the local generator
 * before packaging, by `npm run db:validate`, and by the production engine
 * before every preview and apply.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const {
  CATEGORY_CONTENT_FIELDS, FORMAT_VERSION, MEDIA_FILENAME, MEDIA_URL_PREFIX,
  PRODUCT_CONTENT_FIELDS, PRODUCT_PRIVATE_FIELDS, RELEASE_TYPES, SETTING_FIELDS,
  VARIANT_CONTENT_FIELDS,
} = require('./constants');
const { isInventoryField } = require('./inventoryProtectionService');
const { releaseChecksum } = require('./canonical');

const RELEASE_ID = /^[a-z0-9][a-z0-9.-]{2,80}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/;

function mediaFilename(url) {
  if (typeof url !== 'string' || !url.startsWith(MEDIA_URL_PREFIX)) return null;
  return url.slice(MEDIA_URL_PREFIX.length);
}

/** All product-media filenames referenced by a product/category document. */
function mediaRefs(doc = {}) {
  const out = new Set();
  const add = (url) => { const name = mediaFilename(url); if (name) out.add(name); };
  add(doc.image);
  (doc.images || []).forEach(add);
  (doc.variants || []).forEach((variant) => (variant.images || []).forEach(add));
  return [...out];
}

function changeTargets(changes = {}) {
  const out = [];
  for (const [field, change] of Object.entries(changes)) {
    if (field === 'image' || field === 'images') {
      const value = change?.to;
      (Array.isArray(value) ? value : [value]).forEach((url) => { const name = mediaFilename(url); if (name) out.push(name); });
    }
  }
  return out;
}

function validateRelease(release, { mediaDir = null } = {}) {
  const errors = [];
  const warnings = [];
  const err = (message) => errors.push(message);
  const warn = (message) => warnings.push(message);

  if (!release || typeof release !== 'object') return { valid: false, errors: ['Release file is not a JSON object.'], warnings };
  if (release.formatVersion !== FORMAT_VERSION) err(`Unsupported formatVersion ${release.formatVersion}; expected ${FORMAT_VERSION}.`);
  if (!RELEASE_ID.test(String(release.releaseId || ''))) err('releaseId is missing or invalid.');
  if (!VERSION.test(String(release.version || ''))) err('version must look like 1.2.3.');
  if (!Object.values(RELEASE_TYPES).includes(release.type)) err(`Unknown release type ${release.type}.`);
  if (!release.createdAt || Number.isNaN(Date.parse(release.createdAt))) err('createdAt is missing.');
  if (!release.description || String(release.description).length < 5) err('description is missing.');
  if (!Array.isArray(release.dependencies)) err('dependencies must be an array.');
  if (!Number.isInteger(release.sequence) || release.sequence < 1) err('sequence must be a positive integer.');
  if (!release.checksum || release.checksum.algorithm !== 'sha256' || !SHA256.test(String(release.checksum.payload || ''))) {
    err('checksum block is missing.');
  } else if (releaseChecksum(release) !== release.checksum.payload) {
    err('Release checksum does not match its contents. The file was modified after it was generated.');
  }

  const ops = release.operations || {};
  const media = Array.isArray(release.media) ? release.media : [];
  const mediaNames = new Set();
  for (const item of media) {
    if (!MEDIA_FILENAME.test(String(item.file || ''))) err(`Invalid media filename ${item.file}.`);
    if (!SHA256.test(String(item.sha256 || ''))) err(`Media ${item.file} has no sha256.`);
    if (!['package', 'server'].includes(item.source)) err(`Media ${item.file} has unknown source ${item.source}.`);
    if (mediaNames.has(item.file)) err(`Media ${item.file} is listed twice.`);
    mediaNames.add(item.file);
    if (mediaDir && item.source === 'package') {
      const file = path.join(mediaDir, item.file);
      if (!fs.existsSync(file)) err(`Packaged media ${item.file} is missing from the release folder.`);
      else {
        const hash = crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
        if (hash !== item.sha256) err(`Packaged media ${item.file} does not match its sha256.`);
      }
    }
  }

  const skus = new Set();
  const slugs = new Set();
  const variantSkus = new Set();
  const referenced = new Set();
  for (const entry of ops.products || []) {
    const sku = String(entry.sku || '');
    if (!sku) { err('A product entry has no SKU.'); continue; }
    if (skus.has(sku)) err(`Duplicate product SKU ${sku} in release.`);
    skus.add(sku);
    if (entry.mode === 'create') {
      const doc = entry.doc || {};
      if (String(doc.sku || '') !== sku) err(`${sku}: document SKU does not match entry SKU.`);
      for (const field of ['name', 'description', 'category']) if (!doc[field]) err(`${sku}: ${field} is required.`);
      if (!(Number(doc.price) >= 0)) err(`${sku}: price must be zero or more.`);
      if (!(Number(doc.stock ?? 0) >= 0)) err(`${sku}: initial stock cannot be negative.`);
      for (const field of PRODUCT_PRIVATE_FIELDS) if (doc[field] !== undefined) err(`${sku}: private field ${field} must not be packaged.`);
      if (doc.slug) { if (slugs.has(doc.slug)) err(`Duplicate slug ${doc.slug} in release.`); slugs.add(doc.slug); }
      for (const variant of doc.variants || []) {
        if (!variant.sku) err(`${sku}: every variant needs a SKU.`);
        else if (variantSkus.has(variant.sku)) err(`Duplicate variant SKU ${variant.sku}.`);
        else variantSkus.add(variant.sku);
      }
      mediaRefs(doc).forEach((name) => referenced.add(name));
    } else if (entry.mode === 'update') {
      for (const field of Object.keys(entry.changes || {})) {
        if (isInventoryField(field)) warn(`${sku}: ${field} listed under changes; inventory is handled separately and protected.`);
        else if (!PRODUCT_CONTENT_FIELDS.includes(field)) warn(`${sku}: field ${field} is not on the update allowlist and will be ignored.`);
      }
      changeTargets(entry.changes).forEach((name) => referenced.add(name));
      for (const variant of entry.variants || []) {
        if (!variant.sku) { err(`${sku}: variant entry without SKU.`); continue; }
        if (variantSkus.has(variant.sku)) err(`Duplicate variant SKU ${variant.sku}.`);
        variantSkus.add(variant.sku);
        if (variant.mode === 'update') {
          for (const field of Object.keys(variant.changes || {})) {
            if (!VARIANT_CONTENT_FIELDS.includes(field) && !isInventoryField(field)) warn(`${variant.sku}: field ${field} is not on the variant allowlist and will be ignored.`);
          }
        } else if (variant.mode === 'create') {
          if (!(Number(variant.doc?.price) >= 0)) err(`${variant.sku}: variant price is required.`);
          mediaRefs({ images: variant.doc?.images }).forEach((name) => referenced.add(name));
        } else err(`${variant.sku}: unknown variant mode ${variant.mode}.`);
      }
      if (entry.inventory && release.type === RELEASE_TYPES.INCREMENTAL_UPDATE) {
        warn(`${sku}: incremental release contains inventory values; they will be ignored and recorded as protected.`);
      }
    } else err(`${sku}: unknown mode ${entry.mode}.`);
  }

  const soldOut = ops.soldOut || [];
  if (!Array.isArray(soldOut)) err('operations.soldOut must be an array.');
  else {
    if (soldOut.length && release.type !== RELEASE_TYPES.INCREMENTAL_UPDATE) err('A sold-out list is only allowed in an incremental release.');
    const soldOutSkus = new Set();
    for (const entry of soldOut) {
      const sku = String(entry?.sku || '');
      if (!sku) { err('A sold-out entry has no SKU.'); continue; }
      if (soldOutSkus.has(sku)) err(`Duplicate sold-out SKU ${sku}.`);
      soldOutSkus.add(sku);
      if (typeof entry.product !== 'boolean') err(`${sku}: sold-out entry needs product true or false.`);
      if (!Array.isArray(entry.variants) || entry.variants.some((item) => typeof item !== 'string' || !item)) err(`${sku}: sold-out variants must be a list of variant SKUs.`);
      else if (!entry.product && !entry.variants.length) err(`${sku}: sold-out entry marks nothing.`);
    }
  }

  // Stock count: explicit result of a physical count (see planner.js).
  const counts = ops.stockCounts || [];
  if (!Array.isArray(counts)) err('operations.stockCounts must be an array.');
  else {
    if (counts.length && release.type !== RELEASE_TYPES.INCREMENTAL_UPDATE) err('A stock count is only allowed in an incremental release.');
    const seen = new Set();
    for (const entry of counts) {
      const sku = String(entry?.sku || '');
      if (!sku) { err('A stock count entry has no SKU.'); continue; }
      if (seen.has(sku)) err(`Duplicate stock count SKU ${sku}.`);
      seen.add(sku);
      for (const row of [entry, ...(entry.variants || [])]) {
        if (!row.sku) err(`${sku}: stock count variant without SKU.`);
        for (const [field, change] of Object.entries(row.changes || {})) {
          if (!isInventoryField(field)) err(`${row.sku}: ${field} is not a stock field.`);
          if (field === 'stock' && !(Number.isInteger(change?.to) && change.to >= 0)) err(`${row.sku}: counted stock must be a whole number of zero or more.`);
        }
      }
    }
  }

  const renames = ops.skuRenames || [];
  if (!Array.isArray(renames)) err('operations.skuRenames must be an array.');
  else {
    if (renames.length && release.type !== RELEASE_TYPES.INCREMENTAL_UPDATE) err('SKU renames are only allowed in an incremental release.');
    const from = new Set();
    const to = new Set();
    const variantTo = new Set();
    for (const entry of renames) {
      if (typeof entry?.sku !== 'string' || !entry.sku || typeof entry.to !== 'string' || !entry.to) { err('A SKU rename needs the old and the new SKU.'); continue; }
      if (from.has(entry.sku)) err(`${entry.sku} is renamed twice.`);
      if (to.has(entry.to) || (ops.products || []).some((product) => product.mode === 'create' && product.sku === entry.to)) err(`New SKU ${entry.to} is used twice.`);
      from.add(entry.sku);
      to.add(entry.to);
      for (const row of entry.variants || []) {
        if (!row?.from || !row?.to) err(`${entry.sku}: variant rename needs the old and the new SKU.`);
        else if (variantTo.has(row.to)) err(`New variant SKU ${row.to} is used twice.`);
        else variantTo.add(row.to);
      }
    }
    for (const sku of to) if (from.has(sku) && renames.find((entry) => entry.sku === sku).to !== sku) err(`${sku} is both an old and a new SKU; rename in two releases.`);
  }

  const paths = new Set();
  for (const entry of ops.categories || []) {
    const categoryPath = String(entry.path || '');
    if (!categoryPath) { err('A category entry has no path.'); continue; }
    if (paths.has(categoryPath)) err(`Duplicate category ${categoryPath}.`);
    paths.add(categoryPath);
    if (entry.mode === 'create') {
      if (!entry.doc?.name || !entry.doc?.slug) err(`${categoryPath}: name and slug are required.`);
      if (entry.doc?.path !== categoryPath) err(`${categoryPath}: document path mismatch.`);
    } else if (entry.mode === 'update') {
      for (const field of Object.keys(entry.changes || {})) if (!CATEGORY_CONTENT_FIELDS.includes(field)) warn(`${categoryPath}: field ${field} will be ignored.`);
    } else err(`${categoryPath}: unknown mode ${entry.mode}.`);
  }

  for (const entry of ops.settings || []) {
    if (!SETTING_FIELDS[entry.collection]) err(`Settings collection ${entry.collection} is not allowed.`);
  }
  for (const counter of ops.counters || []) {
    if (!counter.id || !Number.isInteger(counter.minValue) || counter.minValue < 0) err('Counter entries need id and a non-negative integer minValue.');
  }

  for (const name of referenced) {
    if (!mediaNames.has(name)) warn(`Media ${name} is not packaged; it must already exist on the production media volume.`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

module.exports = { mediaFilename, mediaRefs, validateRelease };
