'use strict';
/**
 * Release-level rollback. Never restores a whole database.
 *
 * It walks the execution journal of the last applied release in reverse and
 * reverts a change only when the record still holds the value the release
 * wrote. Anything that changed afterwards (an order reduced stock, an admin
 * edited a product) is left alone and reported as a conflict, so orders,
 * customers, payments and later inventory movements are preserved.
 *
 *   field updates, inventory adjustments -> restored to the previous value (compare-and-set)
 *   products created by the release      -> archived (hidden), never deleted
 *   variants created by the release      -> disabled
 *   categories created by the release    -> deactivated
 *   SKU counters, indexes, media files   -> not reverted (harmless; reverting could break later data)
 */
const mongoose = require('mongoose');
const DatabaseJob = require('../models/databaseJob');
const DatabaseJournal = require('../models/databaseJournal');
const DatabaseRelease = require('../models/databaseRelease');
const { ROLLBACK_STEPS } = require('./constants');
const { sameValue } = require('./canonical');
const { createBackup, verifyBackupRecord } = require('./backupManager');
const { acquireLock, releaseLock } = require('./lockManager');
const { JobContext, makeSteps, renameSkus } = require('./migrationRunner');

const NOT_REVERTED = {
  media_copy: 'Image files are kept; unused files are harmless and may be referenced elsewhere.',
  counter_raise: 'SKU counters are never lowered, so future SKUs cannot collide.',
  index_ensure: 'Indexes are kept; they do not change data.',
};

function db() {
  if (mongoose.connection.readyState !== 1) throw new Error('Database is not connected.');
  return mongoose.connection.db;
}

async function lastAppliedRelease() {
  return DatabaseRelease.findOne({ status: 'applied' }).sort({ sequence: -1, completedAt: -1 });
}

/** What a rollback of the last release would do right now. Read-only. */
async function previewRollback() {
  const history = await lastAppliedRelease();
  if (!history) return { available: false, reason: 'No applied release to roll back.' };
  const newer = await DatabaseRelease.findOne({ sequence: { $gt: history.sequence }, status: { $in: ['applied', 'applying', 'interrupted', 'rollback_partial'] } }).lean();
  if (newer) return { available: false, reason: `Release ${newer.version} was applied after ${history.version}; roll back is only possible for the latest release.` };
  const entries = await DatabaseJournal.find({ releaseId: history.releaseId, status: 'applied' }).sort({ appliedAt: -1, _id: -1 }).lean();
  const reversible = [];
  const conflicts = [];
  const notReverted = [];
  for (const entry of entries) {
    if (NOT_REVERTED[entry.kind]) { notReverted.push({ opId: entry.opId, reason: NOT_REVERTED[entry.kind] }); continue; }
    const check = await currentMatches(entry);
    if (check.ok) reversible.push({ opId: entry.opId, kind: entry.kind, action: describeRevert(entry) });
    else conflicts.push({ opId: entry.opId, kind: entry.kind, reason: check.reason });
  }
  return {
    available: reversible.length > 0,
    reason: reversible.length ? '' : 'Nothing can be reverted safely.',
    release: { releaseId: history.releaseId, version: history.version, type: history.type, completedAt: history.completedAt },
    reversible: reversible.length,
    conflicts,
    notReverted,
    sample: reversible.slice(0, 50),
  };
}

function describeRevert(entry) {
  if (entry.kind === 'sku_rename') return `Restore SKU ${entry.before.sku} (now ${entry.after.sku})`;
  if (entry.kind === 'product_create') return `Archive ${entry.target.sku} (not deleted)`;
  if (entry.kind === 'variant_create') return `Disable variant ${entry.target.variantSku}`;
  if (entry.kind === 'category_create') return `Deactivate category ${entry.target.path}`;
  return `Restore ${entry.target.sku || entry.target.path || entry.target.key} ${entry.field}`;
}

async function readCurrent(entry) {
  const t = entry.target || {};
  if (['product_update', 'inventory_adjust', 'variant_update', 'variant_create', 'product_create', 'sku_rename'].includes(entry.kind)) {
    // By id where known: the same release may have renamed the SKU.
    const product = await db().collection('products').findOne(t.productId ? { _id: new mongoose.mongo.ObjectId(t.productId) } : { sku: t.sku });
    if (!product) return { missing: true };
    if (entry.kind === 'sku_rename') return { doc: product, value: product.sku };
    if (entry.kind === 'variant_create' || (t.variantId && ['inventory_adjust', 'variant_update'].includes(entry.kind))) {
      const variant = (product.variants || []).find((item) => (t.variantId ? String(item._id) === String(t.variantId) : item.sku === t.variantSku));
      if (!variant) return { missing: true };
      return { doc: product, variant, value: entry.kind === 'variant_create' ? variant.enabled : variant[entry.field] };
    }
    return { doc: product, value: entry.kind === 'product_create' ? product.status : product[entry.field] };
  }
  if (['category_update', 'category_create'].includes(entry.kind)) {
    const category = await db().collection('categories').findOne({ path: t.path });
    if (!category) return { missing: true };
    return { doc: category, value: entry.kind === 'category_create' ? category.active : category[entry.field] };
  }
  if (entry.kind === 'setting_update') {
    const doc = await db().collection(t.collection).findOne({ key: t.key });
    if (!doc) return { missing: true };
    return { doc, value: doc[entry.field] };
  }
  return { missing: true };
}

async function currentMatches(entry) {
  const current = await readCurrent(entry);
  if (current.missing) return { ok: false, reason: 'Record no longer exists.' };
  const field = entry.field || (entry.kind === 'product_create' ? 'status' : 'active');
  const expected = entry.kind === 'sku_rename' ? entry.after.sku : entry.kind === 'variant_create' ? true : entry.after;
  if (entry.kind === 'variant_create' && current.value === false) return { ok: false, reason: 'Variant already disabled.' };
  if (!sameValue(field, current.value, expected)) return { ok: false, reason: `Changed after the release (now ${JSON.stringify(current.value ?? null)}); left as is.` };
  return { ok: true, current };
}

async function revertEntry(entry, release, now) {
  const check = await currentMatches(entry);
  if (!check.ok) return check.reason;
  const { doc, variant, value } = check.current;
  const t = entry.target;
  const products = db().collection('products');

  if (entry.kind === 'sku_rename') {
    const outcome = await renameSkus(products, doc, entry.after, entry.before, {}, now);
    return outcome === 'applied' ? 'reverted' : outcome;
  }
  if (entry.kind === 'product_create') {
    const result = await products.updateOne({ _id: doc._id, status: value }, { $set: { status: 'archived', updatedAt: now } });
    return result.modifiedCount === 1 ? 'reverted' : 'Changed during rollback.';
  }
  if (entry.kind === 'variant_create') {
    const result = await products.updateOne({ _id: doc._id, variants: { $elemMatch: { _id: variant._id, enabled: { $ne: false } } } }, { $set: { 'variants.$.enabled': false, updatedAt: now } });
    return result.modifiedCount === 1 ? 'reverted' : 'Changed during rollback.';
  }
  if (entry.kind === 'category_create') {
    const result = await db().collection('categories').updateOne({ _id: doc._id, active: value }, { $set: { active: false, updatedAt: now } });
    return result.modifiedCount === 1 ? 'reverted' : 'Changed during rollback.';
  }

  const restore = entry.beforeExists ? { $set: { [variant ? `variants.$.${entry.field}` : entry.field]: entry.before, updatedAt: now } } : { $unset: { [variant ? `variants.$.${entry.field}` : entry.field]: '' }, $set: { updatedAt: now } };
  const guard = value === undefined ? { $exists: false } : value;
  let result;
  if (variant) {
    result = await products.updateOne({ _id: doc._id, variants: { $elemMatch: { _id: variant._id, [entry.field]: guard } } }, restore);
  } else {
    const collection = ['category_update'].includes(entry.kind) ? 'categories' : entry.kind === 'setting_update' ? t.collection : 'products';
    result = await db().collection(collection).updateOne({ _id: doc._id, [entry.field]: guard }, restore);
  }
  if (result.modifiedCount !== 1) return 'Changed during rollback.';
  if (entry.kind === 'inventory_adjust' && entry.field === 'stock') {
    const eventId = `dbrelease:${release.releaseId}:revert:${entry.opId}`;
    const before = Math.max(0, Number(value) || 0);
    const after = Math.max(0, Number(entry.before) || 0);
    await db().collection('inventorytransactions').updateOne({ eventId }, { $setOnInsert: { eventId, productId: doc._id, variantId: variant ? variant._id : null, type: 'ADJUSTMENT', quantity: after - before, stockBefore: before, stockAfter: after, referenceId: release.releaseId, reason: `Rollback of database release ${release.version}`, metadata: { releaseId: release.releaseId, opId: entry.opId, rollback: true }, actorId: null, createdAt: now, updatedAt: now } }, { upsert: true });
  }
  return 'reverted';
}

async function startRollback({ actor }) {
  const preview = await previewRollback();
  if (!preview.available) { const error = new Error(preview.reason); error.status = 409; throw error; }
  const running = await DatabaseJob.findOne({ status: { $in: ['queued', 'running'] } }).lean();
  if (running) { const error = new Error('Another database operation is running.'); error.status = 409; throw error; }
  const job = await DatabaseJob.create({ type: 'rollback', status: 'queued', releaseId: preview.release.releaseId, startedBy: actor, steps: makeSteps(ROLLBACK_STEPS) });
  setImmediate(() => runRollbackJob(job._id).catch((error) => console.error('Rollback job crashed:', error)));
  return job;
}

async function runRollbackJob(jobId) {
  const job = await DatabaseJob.findById(jobId);
  if (!job) return;
  const ctx = new JobContext(job);
  let lockHeld = false;
  try {
    job.status = 'running';
    job.startedAt = new Date();
    await job.save();
    ctx.startHeartbeat();
    await ctx.step('prepare', 'running');
    lockHeld = await acquireLock(job._id);
    if (!lockHeld) throw new Error('Another database operation holds the execution lock.');
    const history = await DatabaseRelease.findOne({ releaseId: job.releaseId, status: 'applied' });
    if (!history) throw new Error('The release is no longer in the applied state.');
    await ctx.step('prepare', 'done');

    await ctx.step('backup', 'running');
    const backup = await createBackup(db(), { reason: 'pre_rollback', releaseId: job.releaseId, actor: job.startedBy, onProgress: (message) => ctx.note(message) });
    job.backupId = backup._id;
    await ctx.step('backup', 'done', backup.filename);
    await ctx.step('verify_backup', 'running');
    await verifyBackupRecord(backup);
    await ctx.step('verify_backup', 'done');

    await ctx.step('rollback', 'running');
    const entries = await DatabaseJournal.find({ releaseId: job.releaseId, status: 'applied' }).sort({ appliedAt: -1, _id: -1 });
    const now = new Date();
    let reverted = 0;
    const notReverted = [];
    for (const entry of entries) {
      if (NOT_REVERTED[entry.kind]) { notReverted.push({ opId: entry.opId, reason: NOT_REVERTED[entry.kind] }); continue; }
      const outcome = await revertEntry(entry, { releaseId: history.releaseId, version: history.version }, now);
      if (outcome === 'reverted') {
        reverted += 1;
        entry.status = 'reverted';
        entry.revertedAt = new Date();
      } else {
        entry.status = 'revert_conflict';
        entry.message = outcome;
        notReverted.push({ opId: entry.opId, reason: outcome });
      }
      await entry.save();
    }
    await ctx.step('rollback', 'done', `${reverted} change(s) reverted, ${notReverted.length} kept`);
    await ctx.step('verify', 'running');
    const conflicts = notReverted.filter((item) => !Object.values(NOT_REVERTED).includes(item.reason));
    history.status = conflicts.length ? 'rollback_partial' : 'rolled_back';
    history.rollback = { status: conflicts.length ? 'partial' : 'rolled_back', at: new Date(), by: job.startedBy, jobId: job._id, reverted, notReverted: notReverted.slice(0, 500) };
    await history.save();
    await ctx.step('verify', 'done');
    job.result = { reverted, notReverted: notReverted.slice(0, 200), conflicts: conflicts.length, backup: backup.filename };
    await ctx.step('complete', 'done', conflicts.length ? 'Rolled back where safe; some changes were kept.' : 'Release rolled back.');
    job.status = 'completed';
    job.progress = 100;
    job.finishedAt = new Date();
    await job.save();
  } catch (error) {
    const running = job.steps.find((step) => step.status === 'running');
    if (running) await ctx.step(running.key, 'failed', error.message).catch(() => {});
    job.status = 'failed';
    job.error = error.message;
    job.finishedAt = new Date();
    await job.save().catch(() => {});
  } finally {
    // Internal alert (notifications@) when email is active; never throws.
    void require('../services/email/events').databaseJobFinished(job);
    ctx.stopHeartbeat();
    if (lockHeld) await releaseLock(job._id).catch(() => {});
  }
}

module.exports = { previewRollback, runRollbackJob, startRollback };
