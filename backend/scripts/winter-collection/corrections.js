'use strict';
/**
 * In-place correction of already-imported New Winter Collection products.
 *
 * Used by import.js --mode=diff (read-only) and --mode=correct (apply).
 *
 * Identity is preserved: _id, sku, slug, createdAt, status and all stock
 * fields stay as they are. Variants are matched by colour, so an existing
 * colour keeps its variant _id, SKU and stock (product requests and orders
 * reference those). New colours get the next free variant SKU. A colour
 * that disappears from the source is never deleted automatically: it is
 * reported as ambiguous and the product is held back.
 *
 * Every applied update stores the previous value of each changed field in
 * the run ledger (catalogimportruns, kind 'correction') so rollback.js can
 * restore it exactly.
 */
const fs = require('fs');
const path = require('path');
const { EJSON } = require('mongoose').mongo.BSON;
const C = require('./curation');

// Fields the importer owns and may correct. Everything else is left alone.
const MANAGED = ['name', 'description', 'shortDescription', 'longDescription', 'price', 'compareAtPrice', 'sellingPrice', 'draftSellingPrice',
  'brand', 'supplierName', 'tags', 'image', 'images', 'variantsEnabled', 'variantAttributes', 'variants', 'specifications', 'seo',
  'category', 'subcategory', 'categoryPath', 'categoryId', 'categoryKeys', 'sourceTitle', 'catalogReview'];

const canon = value => EJSON.stringify(value === undefined ? null : value, { relaxed: false });
const reviewKey = review => canon(review ? { status: review.status, reasons: review.reasons || [] } : null);
const lc = value => String(value || '').toLowerCase();

function correctedFields(existing, planned) {
  const out = {};
  for (const field of MANAGED) out[field] = planned[field];
  const oldVariants = existing.variants || [];
  const byColour = new Map(oldVariants.map(v => [lc(v.options && v.options.color), v]));
  let next = Math.max(0, ...oldVariants.map(v => Number(String(v.sku || '').split('-').pop()) || 0)) + 1;
  out.variants = (planned.variants || []).map(v => {
    const old = byColour.get(lc(v.options.color));
    if (old) {
      return { ...v, _id: old._id, sku: old.sku, stock: old.stock, availabilityStatus: old.availabilityStatus, inventoryMode: old.inventoryMode, enabled: old.enabled, allowArrangeOnRequest: old.allowArrangeOnRequest };
    }
    return { ...v, sku: `${existing.sku}-${String(next++).padStart(2, '0')}` };
  });
  const removedVariants = oldVariants.filter(v => !(planned.variants || []).some(p => lc(p.options.color) === lc(v.options && v.options.color)));
  // Keep the review timestamp unless the reasons change.
  out.catalogReview = reviewKey(existing.catalogReview) === reviewKey(planned.catalogReview) ? existing.catalogReview : planned.catalogReview;
  return { fields: out, removedVariants };
}

function changedFields(existing, fields) {
  return MANAGED.filter(field => canon(existing[field]) !== canon(fields[field]));
}

const variantSummary = (doc, sourceOf) => (doc.variants || []).map(v => ({ colour: v.options && v.options.color, sku: v.sku, price: v.price, compareAtPrice: v.compareAtPrice, image: sourceOf((v.images || [])[0]) }));
const specText = doc => (doc.specifications || []).map(s => `${s.label}: ${s.value}`);
const categoryText = doc => (doc.categoryPath || []).join(' › ');

async function runCorrections({ db, target, docs, dbResults, media, report, blocking, filterChangeNeeded, productCount, mode, arg, writeReport, writeMedia, readBackupProductIds, issue }) {
  const products = db.collection('products');
  const sourceByUrl = new Map([...media.values()].map(m => [m.url, m.source.replace(`${C.SOURCE_ROOT}/`, '')]));
  const sourceOf = url => (url ? sourceByUrl.get(url) || url : null);
  const existingWinter = await products.find({ supplierKey: { $regex: `^${C.SUPPLIER_KEY_PREFIX}` } }).toArray();
  const plannedKeys = new Set(docs.map(e => e.doc.supplierKey));

  const entries = [];
  for (const entry of docs) {
    const planned = entry.doc;
    const result = dbResults.find(r => r.supplierKey === planned.supplierKey);
    const existing = existingWinter.find(p => p.supplierKey === planned.supplierKey);
    const base = { supplierKey: planned.supplierKey, details: entry.detailsFile, sourceImages: entry.sourceImages };
    if (!existing) {
      entries.push({ ...base, classification: result && result.action === 'conflict' ? 'duplicate' : 'missing', id: null, sku: planned.sku, slug: planned.slug,
        corrected: { name: planned.name, brand: planned.brand, price: planned.price, compareAtPrice: planned.compareAtPrice, category: categoryText(planned), variants: variantSummary(planned, sourceOf), image: sourceOf(planned.image), specifications: specText(planned), shortDescription: planned.shortDescription, longDescription: planned.longDescription },
        conflicts: result ? result.conflicts : [], planned });
      continue;
    }
    const { fields, removedVariants } = correctedFields(existing, planned);
    const changed = changedFields(existing, fields);
    const refs = removedVariants.length ? {
      orders: await db.collection('orders').countDocuments({ 'items.variantId': { $in: removedVariants.map(v => v._id) } }),
      requests: await db.collection('arrangementrequests').countDocuments({ variantId: { $in: removedVariants.map(v => v._id) } }),
    } : null;
    const classification = removedVariants.length ? 'ambiguous' : (changed.length ? 'incorrect' : 'correct');
    entries.push({
      ...base, classification, id: String(existing._id), sku: existing.sku, slug: existing.slug, changedFields: changed,
      removedVariants: removedVariants.map(v => ({ colour: v.options && v.options.color, sku: v.sku, id: String(v._id) })), removedVariantReferences: refs,
      existing: { name: existing.name, brand: existing.brand, price: existing.price, compareAtPrice: existing.compareAtPrice, category: categoryText(existing), variants: variantSummary(existing, sourceOf), image: sourceOf(existing.image), images: (existing.images || []).map(sourceOf), specifications: specText(existing), shortDescription: existing.shortDescription, longDescription: existing.longDescription, tags: existing.tags, catalogReview: existing.catalogReview && existing.catalogReview.reasons },
      corrected: { name: fields.name, brand: fields.brand, price: fields.price, compareAtPrice: fields.compareAtPrice, category: categoryText(fields), variants: variantSummary(fields, sourceOf), image: sourceOf(fields.image), images: (fields.images || []).map(sourceOf), specifications: specText(fields), shortDescription: fields.shortDescription, longDescription: fields.longDescription, tags: fields.tags, catalogReview: fields.catalogReview && fields.catalogReview.reasons },
      update: changed.length ? Object.fromEntries(changed.map(f => [f, fields[f]])) : null,
      before: changed.length ? Object.fromEntries(changed.map(f => [f, existing[f] === undefined ? { $absent: true } : existing[f]])) : null,
      updatedAtBefore: existing.updatedAt,
    });
  }
  for (const orphan of existingWinter.filter(p => !plannedKeys.has(p.supplierKey))) {
    entries.push({ classification: 'ambiguous', reason: 'Imported product no longer described by any corrected Details.txt', id: String(orphan._id), sku: orphan.sku, name: orphan.name, supplierKey: orphan.supplierKey });
  }

  const counts = entries.reduce((acc, e) => { acc[e.classification] = (acc[e.classification] || 0) + 1; return acc; }, {});
  const toUpdate = entries.filter(e => e.classification === 'incorrect');
  const toInsert = entries.filter(e => e.classification === 'missing');
  const summary = {
    target: target.display, mode, productCountBefore: productCount,
    existingWinterProducts: existingWinter.length, plannedProducts: docs.length,
    counts, toUpdate: toUpdate.length, toInsert: toInsert.length,
    proposedProductCount: productCount + toInsert.length,
    proposedWinterProducts: existingWinter.length + toInsert.length,
    proposedWinterVariants: docs.reduce((n, e) => n + e.doc.variants.length, 0),
    categoryFilterChange: filterChangeNeeded,
    blockingIssues: blocking.length,
  };
  const out = { ...summary, audit: report.audit, issues: report.issues, nearDuplicateImages: report.nearDuplicateImages, entries: entries.map(e => ({ ...e, planned: undefined })) };

  if (mode === 'diff') {
    const file = writeReport('correction-diff', out);
    console.log(JSON.stringify({ report: file, ...summary, issues: report.issues.reduce((a, i) => { a[i.severity] = (a[i.severity] || 0) + 1; return a; }, {}) }, null, 2));
    return out;
  }

  // ------------------------------------------------------------ apply
  if (blocking.length) throw new Error(`Refusing to correct: ${blocking.length} blocking issue(s).`);
  const ambiguous = entries.filter(e => e.classification === 'ambiguous' || e.classification === 'duplicate');
  if (ambiguous.length && arg('allow-ambiguous') !== true) throw new Error(`Refusing to correct: ${ambiguous.length} ambiguous/duplicate item(s) need review first.`);
  if (!toUpdate.length && !toInsert.length) {
    console.log(JSON.stringify({ ...summary, message: 'Nothing to correct: every product matches the source files. No run recorded.' }, null, 2));
    return out;
  }
  if (!arg('backup')) throw new Error('--backup=<backupDir> is required for --mode=correct.');
  const backupDir = path.resolve(String(arg('backup')));
  const backupIds = await readBackupProductIds(backupDir);
  const liveIds = (await products.find({}, { projection: { _id: 1 } }).sort({ _id: 1 }).toArray()).map(d => String(d._id));
  const winterIds = new Set(existingWinter.map(p => String(p._id)));
  if (JSON.stringify(liveIds.filter(id => !winterIds.has(id))) !== JSON.stringify(backupIds.filter(id => !winterIds.has(id)))) throw new Error('Backup product ids do not match the live database. Take a fresh backup first.');

  const newMedia = new Map([...media.entries()].filter(([, m]) => toInsert.some(e => e.sourceImages.some(s => `${C.SOURCE_ROOT}/${s}` === m.source))));
  const mediaWritten = await writeMedia(newMedia);
  const ledger = db.collection('catalogimportruns');
  const runId = new (require('mongoose').mongo.ObjectId)();
  await ledger.insertOne({ _id: runId, source: 'new-winter-collection-2026', kind: 'correction', status: 'started', startedAt: new Date(), backupDir, productCountBefore: productCount, corrections: [], insertedProductIds: [], categoryFilterChange: null, mediaFiles: mediaWritten.map(m => ({ source: m.source, sha256: m.sha256, original: m.original, public: m.public, createdOriginal: m.createdOriginal, createdPublic: m.createdPublic })) });
  const applied = [];
  const failed = [];
  for (const e of toUpdate) {
    const now = new Date();
    const res = await products.updateOne({ _id: require('mongoose').mongo.ObjectId.createFromHexString(e.id), updatedAt: e.updatedAtBefore }, { $set: { ...e.update, updatedAt: now } });
    if (res.modifiedCount !== 1) { failed.push({ sku: e.sku, error: 'Product changed since the diff (updatedAt mismatch) or not found.' }); continue; }
    const change = { _id: require('mongoose').mongo.ObjectId.createFromHexString(e.id), sku: e.sku, fields: e.changedFields, before: { ...e.before, updatedAt: e.updatedAtBefore }, updatedAtAfter: now };
    await ledger.updateOne({ _id: runId }, { $push: { corrections: change } });
    applied.push(e.sku);
  }
  const inserted = [];
  for (const e of toInsert) {
    const planned = docs.find(d => d.doc.supplierKey === e.supplierKey).doc;
    try {
      await products.insertOne(planned);
      inserted.push(planned._id);
      await ledger.updateOne({ _id: runId }, { $push: { insertedProductIds: planned._id } });
    } catch (error) { failed.push({ sku: planned.sku, error: error.message }); }
  }
  const productCountAfter = await products.countDocuments();
  await ledger.updateOne({ _id: runId }, { $set: { status: failed.length ? 'partial' : 'completed', finishedAt: new Date(), failed, productCountAfter } });
  const file = writeReport('correction-apply', { ...out, runId: String(runId), applied, inserted: inserted.map(String), failed, productCountAfter });
  console.log(JSON.stringify({ report: file, runId: String(runId), updated: applied.length, inserted: inserted.length, failed, productCountBefore: productCount, productCountAfter }, null, 2));
  if (failed.length) process.exitCode = 1;
  return out;
}

module.exports = { runCorrections, MANAGED, correctedFields, changedFields };
