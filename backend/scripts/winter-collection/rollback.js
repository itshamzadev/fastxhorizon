'use strict';
/**
 * Roll back a New Winter Collection import run.
 *
 *   node scripts/winter-collection/rollback.js                 # dry run (default): shows what would happen
 *   node scripts/winter-collection/rollback.js --apply         # delete the run's products, revert the category filter
 *   node scripts/winter-collection/rollback.js --apply --remove-media   # also delete media files this run created
 *   --run=<runId>   pick a specific run (default: latest completed/partial run)
 *
 * Only documents recorded in the run ledger (catalogimportruns) AND carrying
 * the winter-collection supplierKey prefix are touched. If any order, product
 * request, review, offline sale, inventory transaction or wishlist references
 * an imported product the rollback stops (customer activity must be reviewed
 * first). `--force` skips that guard and is not meant for production.
 *
 * Full-database alternative: restore products + categories from the backup
 * taken before the import (scripts/catalog-upgrade/restore.js --collections=products,categories --replace).
 */
const fs = require('fs');
const path = require('path');
const { ObjectId } = require('mongoose').mongo;
const { arg, connect } = require('../catalog-upgrade/lib');
const C = require('./curation');

const MEDIA_ROOT = path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(__dirname, '..', '..', 'data', 'media'));

async function main() {
  const apply = arg('apply') === true;
  const { client, db, target } = await connect();
  try {
    const ledger = db.collection('catalogimportruns');
    const runArg = arg('run');
    const run = runArg
      ? await ledger.findOne({ _id: new ObjectId(String(runArg)) })
      : await ledger.find({ source: 'new-winter-collection-2026', status: { $in: ['completed', 'partial'] }, $or: [{ 'insertedProductIds.0': { $exists: true } }, { 'categoryFilterChange.applied': true }, { 'corrections.0': { $exists: true } }] }).sort({ startedAt: -1 }).limit(1).next();
    if (!run) throw new Error('No import run found to roll back.');
    const ids = (run.insertedProductIds || []).map(id => new ObjectId(String(id)));
    const products = await db.collection('products').find({ _id: { $in: ids } }, { projection: { sku: 1, name: 1, supplierKey: 1 } }).toArray();
    const foreign = products.filter(p => !String(p.supplierKey || '').startsWith(C.SUPPLIER_KEY_PREFIX));
    if (foreign.length) throw new Error(`Ledger lists products without the winter-collection supplierKey: ${foreign.map(p => p._id).join(', ')}`);

    const references = {
      orders: await db.collection('orders').countDocuments({ 'items.productId': { $in: ids } }),
      arrangementrequests: await db.collection('arrangementrequests').countDocuments({ productId: { $in: ids } }),
      reviews: await db.collection('reviews').countDocuments({ productId: { $in: ids } }),
      offlinesales: await db.collection('offlinesales').countDocuments({ productId: { $in: ids } }),
      inventorytransactions: await db.collection('inventorytransactions').countDocuments({ productId: { $in: ids } }),
      wishlists: await db.collection('users').countDocuments({ wishlist: { $in: ids } }),
    };
    const referenced = Object.values(references).some(n => n > 0);
    const corrections = run.corrections || [];
    const plan = { target: target.display, runId: String(run._id), runKind: run.kind || 'import', runStatus: run.status, correctionsToRevert: corrections.map(c => `${c.sku}: ${c.fields.join(', ')}`), productsToDelete: products.map(p => `${p.sku} ${p.name}`), references, categoryFilterChange: run.categoryFilterChange, mediaFilesCreated: (run.mediaFiles || []).filter(m => m.createdOriginal || m.createdPublic).length, apply };
    if (!apply) { console.log(JSON.stringify({ dryRun: true, ...plan }, null, 2)); return; }
    if (referenced && arg('force') !== true) throw new Error(`Imported products are referenced by customer activity ${JSON.stringify(references)}. Review before rolling back (or pass --force locally).`);

    // Correction runs: restore each changed field to its recorded value,
    // only if the product was not edited again after the correction.
    const reverted = [];
    const revertSkipped = [];
    for (const c of corrections) {
      const set = {};
      const unset = {};
      for (const [field, value] of Object.entries(c.before)) {
        if (value && typeof value === 'object' && value.$absent === true) unset[field] = '';
        else set[field] = value;
      }
      const res = await db.collection('products').updateOne({ _id: c._id, updatedAt: c.updatedAtAfter }, { $set: set, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
      (res.modifiedCount === 1 ? reverted : revertSkipped).push(c.sku);
    }
    if (revertSkipped.length) console.error(`Not reverted (edited after the correction, review manually): ${revertSkipped.join(', ')}`);

    const deleted = await db.collection('products').deleteMany({ _id: { $in: ids }, supplierKey: { $regex: `^${C.SUPPLIER_KEY_PREFIX}` } });
    let filterReverted = false;
    const change = run.categoryFilterChange;
    if (change && change.applied) {
      const res = await db.collection('categories').updateOne(
        { _id: change.categoryId, filters: change.after },
        change.before === null ? { $unset: { filters: '' }, $set: { updatedAt: change.updatedAtBefore || new Date() } } : { $set: { filters: change.before, updatedAt: change.updatedAtBefore || new Date() } },
      );
      filterReverted = res.modifiedCount === 1;
    }
    const removedMedia = [];
    if (arg('remove-media') === true) {
      const stillUsed = async url => (await db.collection('products').countDocuments({ $or: [{ image: url }, { images: url }, { 'variants.images': url }] })) > 0;
      for (const m of run.mediaFiles || []) {
        if (await stillUsed(`/media/products/${path.basename(m.public)}`)) continue;
        for (const [created, rel] of [[m.createdPublic, m.public], [m.createdOriginal, m.original]]) {
          const file = path.join(MEDIA_ROOT, rel);
          if (created && fs.existsSync(file)) { fs.unlinkSync(file); removedMedia.push(rel); }
        }
      }
    }
    await ledger.updateOne({ _id: run._id }, { $set: { status: 'rolled_back', rolledBackAt: new Date(), rollback: { deleted: deleted.deletedCount, reverted, revertSkipped, filterReverted, removedMedia: removedMedia.length } } });
    console.log(JSON.stringify({ ...plan, deleted: deleted.deletedCount, reverted: reverted.length, revertSkipped, filterReverted, removedMedia: removedMedia.length, productCountAfter: await db.collection('products').countDocuments() }, null, 2));
  } finally {
    await client.close();
  }
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
