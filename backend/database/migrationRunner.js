'use strict';
/**
 * Database Update Manager: release execution.
 *
 * A release is applied by a persistent background job (DatabaseJob), so it
 * does not depend on the browser. Order of work:
 *   1 authorization (route)            8  production backup
 *   2 release checksum                 9  backup integrity verification
 *   3 database connection              10 execution lock (taken first, held throughout)
 *   4 release compatibility            11 production state re-read and re-planned
 *   5 media validation                 12 approved changes applied (compare-and-set)
 *   6 final dry run                    13 inventory protection enforced by the planner
 *   7 conflict detection               14-18 verification, version record, lock release, report
 *
 * Every write goes through the execution journal: an entry is stored as
 * pending with the value found in production, the write is a
 * compare-and-set against that value, then the entry is marked applied.
 * When MongoDB supports transactions (replica set), the write and its
 * journal update are committed together.
 */
const mongoose = require('mongoose');
const { ObjectId } = mongoose.mongo;
const DatabaseJob = require('../models/databaseJob');
const DatabaseJournal = require('../models/databaseJournal');
const DatabaseRelease = require('../models/databaseRelease');
const Product = require('../models/product');
const Category = require('../models/category');
const { APPLY_STEPS, HEARTBEAT_MS, INDEX_MODELS, RELEASE_TYPES } = require('./constants');
const { fromEjson, sameValue } = require('./canonical');
const { buildPlan } = require('./planner');
const { getRelease } = require('./releaseStore');
const { loadPlanningState } = require('./stateLoader');
const { createBackup, verifyBackupRecord } = require('./backupManager');
const { copyPackagedMedia, missingImages } = require('./mediaValidationService');
const { acquireLock, heartbeatLock, releaseLock } = require('./lockManager');

const COLLECTION_BY_KIND = {
  product_update: 'products', inventory_adjust: 'products', variant_update: 'products', variant_create: 'products',
  sku_rename: 'products', product_create: 'products', category_create: 'categories', category_update: 'categories',
};

function db() {
  if (mongoose.connection.readyState !== 1) throw new Error('Database is not connected.');
  return mongoose.connection.db;
}

async function transactionsSupported() {
  try {
    const hello = await db().admin().command({ hello: 1 });
    return Boolean(hello.setName || hello.msg === 'isdbgrid');
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------- job context

function makeSteps(definition) {
  return definition.map(([key, label]) => ({ key, label, status: 'pending' }));
}

class JobContext {
  constructor(job) {
    this.job = job;
    this.timer = null;
  }

  startHeartbeat() {
    this.timer = setInterval(() => {
      const now = new Date();
      DatabaseJob.updateOne({ _id: this.job._id }, { $set: { heartbeatAt: now } }).catch(() => {});
      heartbeatLock(this.job._id).catch(() => {});
    }, HEARTBEAT_MS);
    this.timer.unref?.();
  }

  stopHeartbeat() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async step(key, status, detail = '') {
    const steps = this.job.steps;
    const index = steps.findIndex((step) => step.key === key);
    if (index < 0) return;
    const step = steps[index];
    step.status = status;
    if (detail) step.detail = detail;
    if (status === 'running') step.startedAt = new Date();
    if (['done', 'failed', 'skipped'].includes(status)) step.finishedAt = new Date();
    const finished = steps.filter((item) => ['done', 'skipped'].includes(item.status)).length;
    this.job.progress = Math.min(100, Math.round((finished / steps.length) * 100));
    this.job.current = status === 'running' ? step.label : this.job.current;
    this.job.heartbeatAt = new Date();
    this.job.markModified('steps');
    await this.job.save();
  }

  async note(message) {
    this.job.current = message;
    this.job.heartbeatAt = new Date();
    await DatabaseJob.updateOne({ _id: this.job._id }, { $set: { current: message, heartbeatAt: this.job.heartbeatAt } });
  }
}

// ------------------------------------------------------------- pre-checks

/**
 * Checks done before a job is created. Returns { ok, problems, release }.
 */
async function checkApplyAllowed(releaseId, { resume = false } = {}) {
  const problems = [];
  const item = getRelease(releaseId);
  if (!item) return { ok: false, problems: ['Release not found in this deployment.'] };
  if (!item.validation.valid) problems.push(...item.validation.errors);
  const { release } = item;
  const history = await DatabaseRelease.findOne({ releaseId }).lean();
  if (history) {
    if (['applied', 'rolled_back', 'rollback_partial'].includes(history.status)) problems.push(`Release ${release.version} was already applied (${history.status}). A release never runs twice.`);
    else if (history.status === 'applying') problems.push('This release is being applied right now.');
    else if (!resume && history.status === 'interrupted') problems.push('This release was interrupted. Use Resume to continue it.');
  } else if (resume) problems.push('There is no interrupted run of this release to resume.');
  if (history && history.checksum && history.checksum !== release.checksum.payload) problems.push('The release file changed since it was first started. Refusing to continue.');

  const applied = await DatabaseRelease.find({ status: { $in: ['applied', 'rollback_partial'] } }).lean();
  const appliedIds = new Set(applied.map((entry) => entry.releaseId));
  for (const dependency of release.dependencies || []) {
    if (!appliedIds.has(dependency)) problems.push(`Release ${dependency} must be applied first.`);
  }
  if (release.type === RELEASE_TYPES.INITIAL_CATALOG_SYNC) {
    const otherInitial = await DatabaseRelease.findOne({ type: RELEASE_TYPES.INITIAL_CATALOG_SYNC, releaseId: { $ne: releaseId }, status: { $in: ['applied', 'applying', 'interrupted', 'rollback_partial', 'rolled_back'] } }).lean();
    if (otherInitial) problems.push('An initial catalog synchronization has already been run on this database. Only incremental releases are allowed now.');
  }
  const newer = applied.find((entry) => entry.sequence >= release.sequence && entry.releaseId !== releaseId);
  if (newer) problems.push(`A newer release (${newer.version}) is already applied.`);
  const running = await DatabaseJob.findOne({ status: { $in: ['queued', 'running'] } }).lean();
  if (running) problems.push('Another database operation is running.');
  return { ok: problems.length === 0, problems, release, item, history };
}

// ------------------------------------------------------------------ apply

async function startApply({ releaseId, actor, approvals = [], resume = false }) {
  const check = await checkApplyAllowed(releaseId, { resume });
  if (!check.ok) { const error = new Error(check.problems.join(' ')); error.status = 409; error.problems = check.problems; throw error; }
  const job = await DatabaseJob.create({ type: 'apply', status: 'queued', releaseId, startedBy: actor, approvals, steps: makeSteps(APPLY_STEPS), resumeOf: resume ? check.history?.jobId : null });
  const { release } = check;
  if (check.history) {
    const claimed = await DatabaseRelease.findOneAndUpdate(
      { releaseId, status: { $in: ['failed', 'interrupted'] } },
      { $set: { status: 'applying', jobId: job._id, executedBy: actor, startedAt: new Date(), completedAt: null }, $inc: { attempts: 1 } },
      { new: true },
    );
    if (!claimed) { await DatabaseJob.deleteOne({ _id: job._id }); const error = new Error('Release state changed; refresh and try again.'); error.status = 409; throw error; }
  } else {
    try {
      await DatabaseRelease.create({ releaseId, version: release.version, sequence: release.sequence, type: release.type, checksum: release.checksum.payload, status: 'applying', executedBy: actor, jobId: job._id });
    } catch (error) {
      await DatabaseJob.deleteOne({ _id: job._id });
      if (error.code === 11000) { const conflict = new Error('This release was started by another request.'); conflict.status = 409; throw conflict; }
      throw error;
    }
  }
  setImmediate(() => runApplyJob(job._id).catch((error) => console.error('Database release job crashed:', error)));
  return job;
}

async function runApplyJob(jobId) {
  const job = await DatabaseJob.findById(jobId);
  if (!job) return;
  const ctx = new JobContext(job);
  const history = await DatabaseRelease.findOne({ releaseId: job.releaseId });
  let writes = 0;
  let lockHeld = false;
  try {
    job.status = 'running';
    job.startedAt = new Date();
    await job.save();
    ctx.startHeartbeat();

    // 1. Prepare: lock + connection.
    await ctx.step('prepare', 'running');
    lockHeld = await acquireLock(job._id);
    if (!lockHeld) throw new Error('Another database operation holds the execution lock.');
    db();
    await ctx.step('prepare', 'done', 'Execution lock acquired; database connected.');

    // 2. Validate release: checksum, compatibility, media, dry run.
    await ctx.step('validate', 'running');
    const item = getRelease(job.releaseId);
    if (!item) throw new Error('Release is no longer available in this deployment.');
    if (!item.validation.valid) throw new Error(`Release failed validation: ${item.validation.errors.join(' ')}`);
    const { release } = item;
    if (history.checksum !== release.checksum.payload) throw new Error('Release checksum changed since the update was started.');
    const dryRun = buildPlan(release, await loadPlanningState(db(), release), { approvals: job.approvals });
    await ctx.step('validate', 'done', `Checksum verified. Dry run: ${dryRun.summary.estimatedWrites} write(s), ${dryRun.summary.unresolvedConflicts} unresolved conflict(s) will be skipped.`);

    // 3-4. Backup + verification. No backup, no update.
    await ctx.step('backup', 'running');
    const backup = await createBackup(db(), { reason: 'pre_update', releaseId: release.releaseId, actor: job.startedBy, onProgress: (message) => ctx.note(message) });
    job.backupId = backup._id;
    history.backupId = backup._id;
    await history.save();
    await ctx.step('backup', 'done', `${backup.filename} (${backup.totalDocuments} documents)`);
    await ctx.step('verify_backup', 'running');
    await verifyBackupRecord(backup);
    await ctx.step('verify_backup', 'done', `sha256 ${backup.sha256.slice(0, 16)}…`);

    // Re-read production after the backup and plan again: this plan is applied.
    const plan = buildPlan(release, await loadPlanningState(db(), release), { approvals: job.approvals });
    const useTransactions = await transactionsSupported();
    const results = { applied: 0, already: 0, conflicts: [], failed: [] };

    const stepOrder = ['media', 'categories', 'brands', 'products', 'variants', 'settings', 'inventory'];
    for (const stepKey of stepOrder) {
      const ops = plan.ops.filter((op) => op.step === stepKey);
      await ctx.step(stepKey, 'running', ops.length ? `${ops.length} change(s)` : '');
      let index = 0;
      for (const op of ops) {
        index += 1;
        if (index % 10 === 0) await ctx.note(`${APPLY_STEPS.find(([key]) => key === stepKey)[1]}: ${index}/${ops.length}`);
        const outcome = await executeOp(op, { release, item, job, useTransactions });
        if (outcome === 'applied') { results.applied += 1; writes += 1; }
        else if (outcome === 'already') results.already += 1;
        else results.conflicts.push({ opId: op.opId, label: op.label || op.opId, reason: outcome });
      }
      await ctx.step(stepKey, ops.length ? 'done' : 'skipped', ops.length ? `${ops.length} processed` : 'Nothing to change');
    }

    // Verification + indexes.
    await ctx.step('verify', 'running');
    for (const op of plan.ops.filter((entry) => entry.step === 'verify')) {
      const outcome = await executeOp(op, { release, item, job, useTransactions });
      if (outcome !== 'applied' && outcome !== 'already') results.failed.push({ opId: op.opId, reason: outcome });
    }
    const verification = await verifyRelease(plan);
    await ctx.step('verify', 'done', verification.problems.length ? `${verification.problems.length} item(s) need attention` : 'All changes verified');

    history.status = 'applied';
    history.completedAt = new Date();
    history.appliedChanges = { ...plan.summary, writesApplied: results.applied, alreadyPresent: results.already, verification };
    history.protectedStockFields = plan.protected.length;
    history.protectedSample = plan.protected.slice(0, 200);
    history.skipped = plan.skipped.concat(plan.duplicates).slice(0, 500);
    history.conflicts = plan.conflicts.filter((entry) => !entry.approved).concat(results.conflicts).slice(0, 500);
    history.errorMessages = results.failed.map((entry) => `${entry.opId}: ${entry.reason}`).concat(verification.problems);
    await history.save();

    job.result = { summary: plan.summary, writesApplied: results.applied, alreadyPresent: results.already, runtimeConflicts: results.conflicts, failed: results.failed, verification, protectedStockFields: plan.protected.length, backup: backup.filename };
    await ctx.step('complete', 'done', `Release ${release.version} applied.`);
    job.status = 'completed';
    job.progress = 100;
    job.current = 'Completed';
    job.finishedAt = new Date();
    await job.save();
  } catch (error) {
    console.error(`Database release ${job.releaseId} failed:`, error.message);
    const running = job.steps.find((step) => step.status === 'running');
    if (running) await ctx.step(running.key, 'failed', error.message).catch(() => {});
    job.status = 'failed';
    job.error = error.message;
    job.finishedAt = new Date();
    await job.save().catch(() => {});
    if (history) {
      const journalCount = await DatabaseJournal.countDocuments({ releaseId: job.releaseId, status: 'applied' }).catch(() => 0);
      history.status = writes > 0 || journalCount > 0 ? 'interrupted' : 'failed';
      history.errorMessages = [...(history.errorMessages || []), error.message];
      await history.save().catch(() => {});
    }
  } finally {
    // Internal alert (notifications@) when email is active; never throws.
    void require('../services/email/events').databaseJobFinished(job);
    ctx.stopHeartbeat();
    if (lockHeld) await releaseLock(job._id).catch(() => {});
  }
}

// --------------------------------------------------------------- operations

/**
 * Apply one planned operation through the journal. Returns 'applied',
 * 'already' or a conflict reason string.
 */
async function executeOp(op, { release, item, job, useTransactions }) {
  const existing = await DatabaseJournal.findOne({ releaseId: release.releaseId, opId: op.opId }).lean();
  if (existing?.status === 'applied') return 'already';
  const entry = {
    releaseId: release.releaseId, jobId: job._id, opId: op.opId, kind: op.kind, step: op.step,
    target: targetOf(op), field: op.field || '', before: op.before ?? null, beforeExists: op.before !== undefined && op.before !== null,
    after: afterOf(op), status: 'pending', message: '',
  };
  await DatabaseJournal.updateOne({ releaseId: release.releaseId, opId: op.opId }, { $set: entry }, { upsert: true });

  const run = async (session) => {
    const outcome = await performOp(op, { release, item, session });
    const status = outcome === 'applied' || outcome === 'already' ? 'applied' : 'conflict';
    await DatabaseJournal.updateOne(
      { releaseId: release.releaseId, opId: op.opId },
      { $set: { status, message: status === 'conflict' ? outcome : (outcome === 'already' ? 'Already present' : ''), appliedAt: status === 'applied' ? new Date() : null } },
      session ? { session } : {},
    );
    return outcome;
  };

  try {
    if (useTransactions && COLLECTION_BY_KIND[op.kind]) {
      const session = await mongoose.connection.client.startSession();
      try {
        let outcome;
        await session.withTransaction(async () => { outcome = await run(session); });
        return outcome;
      } finally {
        await session.endSession();
      }
    }
    return await run(null);
  } catch (error) {
    await DatabaseJournal.updateOne({ releaseId: release.releaseId, opId: op.opId }, { $set: { status: 'failed', message: error.message } }).catch(() => {});
    if (op.kind === 'index_ensure' || op.kind === 'media_copy') return error.message;
    throw new Error(`${op.label || op.opId}: ${error.message}`);
  }
}

function targetOf(op) {
  return {
    sku: op.sku, productId: op.productId, variantId: op.variantId, variantSku: op.variantSku,
    path: op.path, categoryId: op.categoryId, collection: op.collection, key: op.key, id: op.id, file: op.file, model: op.model,
  };
}

function afterOf(op) {
  if (op.kind === 'product_create') return op.status;
  if (op.kind === 'category_create') return true;
  return op.after ?? null;
}

/** Compare-and-set of one field on one document. */
async function casField(collection, filter, field, expected, next, session, extraSet = {}) {
  const coll = db().collection(collection);
  const doc = await coll.findOne(filter, session ? { session } : {});
  if (!doc) return 'Target record no longer exists.';
  const current = doc[field];
  if (sameValue(field, current, next)) return 'already';
  if (!sameValue(field, current, expected)) return `Changed in production since the preview (now ${JSON.stringify(current ?? null)}).`;
  const guard = current === undefined ? { [field]: { $exists: false } } : { [field]: current };
  const result = await coll.updateOne({ _id: doc._id, ...guard }, { $set: { [field]: next, ...extraSet } }, session ? { session } : {});
  return result.modifiedCount === 1 ? { applied: true, before: current } : 'Changed in production during the update.';
}

async function performOp(op, { release, item, session }) {
  const now = new Date();
  const options = session ? { session } : {};
  const products = db().collection('products');
  const categories = db().collection('categories');

  switch (op.kind) {
    case 'media_copy': {
      const result = await copyPackagedMedia({ file: op.file, sha256: op.sha256 }, item.mediaDir);
      return result.status === 'copied' ? 'applied' : 'already';
    }

    case 'category_create': {
      const doc = fromEjson(op.doc);
      const existing = await categories.findOne({ path: doc.path }, options);
      if (existing) return String(existing._id) === String(doc._id) ? 'already' : 'A category with this path now exists.';
      const parentPath = doc.path.includes('/') ? doc.path.slice(0, doc.path.lastIndexOf('/')) : null;
      const parent = parentPath ? await categories.findOne({ path: parentPath }, options) : null;
      if (parentPath && !parent) return `Parent category ${parentPath} is missing.`;
      doc.parentId = parent ? parent._id : null;
      doc.parentSlug = parent ? parent.path : null;
      doc.ancestors = parent ? [...(parent.ancestors || []), { _id: parent._id, name: parent.name, slug: parent.slug, path: parent.path }] : [];
      doc.level = parent ? (Number(parent.level) || 0) + 1 : 0;
      doc.createdAt = now;
      doc.updatedAt = now;
      const model = new Category(doc);
      const invalid = model.validateSync();
      if (invalid) throw new Error(`Category ${doc.path} is invalid: ${invalid.message}`);
      await categories.insertOne(model.toObject({ depopulate: true }), options);
      return 'applied';
    }

    case 'category_update': {
      const result = await casField('categories', { path: op.path }, op.field, op.before, op.after, session, { updatedAt: now });
      return typeof result === 'object' ? 'applied' : result;
    }

    case 'product_create': {
      const doc = fromEjson(op.doc);
      const existing = await products.findOne({ sku: doc.sku }, options);
      if (existing) return String(existing._id) === String(doc._id) ? 'already' : 'SKU now exists in production.';
      const leafPath = (doc.categoryKeys || [])[(doc.categoryKeys || []).length - 1];
      const leaf = leafPath ? await categories.findOne({ path: leafPath }, options) : null;
      doc.categoryId = leaf ? leaf._id : null;
      doc.status = op.status;
      doc.rating = 0;
      doc.numReviews = 0;
      doc.createdAt = now;
      doc.updatedAt = now;
      const model = new Product(doc);
      const invalid = model.validateSync();
      if (invalid) throw new Error(`Product ${doc.sku} is invalid: ${invalid.message}`);
      await products.insertOne(model.toObject({ depopulate: true }), options);
      if (Number(doc.stock) > 0) {
        await db().collection('inventorytransactions').updateOne(
          { eventId: `dbrelease:${release.releaseId}:opening:${doc.sku}` },
          { $setOnInsert: { eventId: `dbrelease:${release.releaseId}:opening:${doc.sku}`, productId: model._id, variantId: null, type: 'ADJUSTMENT', quantity: Number(doc.stock), stockBefore: 0, stockAfter: Number(doc.stock), referenceId: release.releaseId, reason: `Opening stock: database release ${release.version}`, metadata: { releaseId: release.releaseId, opId: op.opId }, actorId: null, createdAt: now, updatedAt: now } },
          { upsert: true, ...options },
        );
      }
      return 'applied';
    }

    case 'product_update': {
      const result = await casField('products', { sku: op.sku }, op.field, op.before, op.after, session, { updatedAt: now });
      return typeof result === 'object' ? 'applied' : result;
    }

    case 'inventory_adjust': {
      if (op.variantId) return adjustVariantInventory(op, { release, session, now });
      const result = await casField('products', { sku: op.sku }, op.field, op.before, op.after, session, { updatedAt: now });
      if (typeof result !== 'object') return result;
      if (op.field === 'stock') await recordStockAdjustment(op, release, result.before, op.after, null, session, now);
      return 'applied';
    }

    case 'sku_rename': {
      const doc = await products.findOne({ _id: new ObjectId(op.productId) }, options);
      if (!doc) return 'Product no longer exists.';
      return renameSkus(products, doc, op.before, op.after, options, now);
    }

    case 'variant_create': {
      const variant = fromEjson(op.doc);
      const result = await products.updateOne({ sku: op.sku, 'variants.sku': { $ne: op.variantSku } }, { $push: { variants: variant }, $set: { updatedAt: now } }, options);
      if (result.modifiedCount === 1) return 'applied';
      const existing = await products.findOne({ sku: op.sku, 'variants.sku': op.variantSku }, options);
      return existing ? 'already' : 'Product no longer exists.';
    }

    case 'variant_update': {
      const product = await products.findOne({ sku: op.sku }, options);
      const variant = product?.variants?.find((entry) => String(entry._id) === String(op.variantId));
      if (!variant) return 'Variant no longer exists.';
      const current = variant[op.field];
      if (sameValue(op.field, current, op.after)) return 'already';
      if (!sameValue(op.field, current, op.before)) return 'Variant changed in production since the preview.';
      const guard = current === undefined ? { [op.field]: { $exists: false } } : { [op.field]: current };
      const result = await products.updateOne({ _id: product._id, variants: { $elemMatch: { _id: variant._id, ...guard } } }, { $set: { [`variants.$.${op.field}`]: op.after, updatedAt: now } }, options);
      return result.modifiedCount === 1 ? 'applied' : 'Variant changed in production during the update.';
    }

    case 'setting_update': {
      const result = await casField(op.collection, { key: op.key }, op.field, op.before, op.after, session, { updatedAt: now });
      return typeof result === 'object' ? 'applied' : result;
    }

    case 'counter_raise': {
      const result = await db().collection('sku_counters').updateOne({ _id: op.id }, { $max: { value: op.after } }, { upsert: true, ...options });
      return result.modifiedCount || result.upsertedCount ? 'applied' : 'already';
    }

    case 'index_ensure': {
      const modulePath = INDEX_MODELS[op.model];
      if (!modulePath) return `Model ${op.model} is not on the index allowlist.`;
      await require(modulePath).createIndexes();
      return op.missing?.length ? 'applied' : 'already';
    }

    default:
      throw new Error(`Unknown operation ${op.kind}.`);
  }
}

/**
 * Change the SKU of a product and its variants in one atomic write, only
 * while they still hold the expected SKUs. Used by apply and by rollback.
 */
async function renameSkus(products, doc, before, after, options, now) {
  const variants = doc.variants || [];
  const targets = Object.keys(after.variants || {}).map((id) => ({ id, index: variants.findIndex((variant) => String(variant._id) === id) }));
  if (targets.some((target) => target.index < 0)) return 'Variant no longer exists.';
  const holds = (side) => doc.sku === side.sku && targets.every((target) => variants[target.index].sku === side.variants[target.id]);
  if (holds(after)) return 'already';
  if (!holds(before)) return 'SKU changed in production since the preview.';
  if (await products.findOne({ _id: { $ne: doc._id }, $or: [{ sku: after.sku }, { 'variants.sku': { $in: Object.values(after.variants || {}) } }] }, options)) return `SKU ${after.sku} is already used by another product.`;
  const guard = { _id: doc._id, sku: before.sku };
  const set = { sku: after.sku, updatedAt: now };
  for (const { id, index } of targets) {
    guard[`variants.${index}._id`] = variants[index]._id;
    guard[`variants.${index}.sku`] = before.variants[id];
    set[`variants.${index}.sku`] = after.variants[id];
  }
  const result = await products.updateOne(guard, { $set: set }, options);
  return result.modifiedCount === 1 ? 'applied' : 'Changed in production during the update.';
}

async function adjustVariantInventory(op, { release, session, now }) {
  const options = session ? { session } : {};
  const products = db().collection('products');
  const product = await products.findOne({ sku: op.sku }, options);
  const variant = product?.variants?.find((entry) => String(entry._id) === String(op.variantId));
  if (!variant) return 'Variant no longer exists.';
  const current = variant[op.field];
  if (sameValue(op.field, current, op.after)) return 'already';
  if (!sameValue(op.field, current, op.before)) return `Changed in production since the preview (now ${JSON.stringify(current ?? null)}).`;
  const guard = current === undefined ? { [op.field]: { $exists: false } } : { [op.field]: current };
  const result = await products.updateOne({ _id: product._id, variants: { $elemMatch: { _id: variant._id, ...guard } } }, { $set: { [`variants.$.${op.field}`]: op.after, updatedAt: now } }, options);
  if (result.modifiedCount !== 1) return 'Changed in production during the update.';
  if (op.field === 'stock') await recordStockAdjustment(op, release, current, op.after, variant._id, session, now, product._id);
  return 'applied';
}

async function recordStockAdjustment(op, release, before, after, variantId, session, now, productId = null) {
  const id = productId || (await db().collection('products').findOne({ sku: op.sku }, { projection: { _id: 1 }, ...(session ? { session } : {}) }))?._id;
  const eventId = `dbrelease:${release.releaseId}:${op.opId}`;
  const stockBefore = Math.max(0, Number(before) || 0);
  const stockAfter = Math.max(0, Number(after) || 0);
  await db().collection('inventorytransactions').updateOne(
    { eventId },
    { $setOnInsert: { eventId, productId: id, variantId, type: 'ADJUSTMENT', quantity: stockAfter - stockBefore, stockBefore, stockAfter, referenceId: release.releaseId, reason: op.soldOut ? `Marked sold out: database release ${release.version}` : op.stockCount ? `Stock count: database release ${release.version}` : `Initial catalog synchronization ${release.version}`, metadata: { releaseId: release.releaseId, opId: op.opId }, actorId: null, createdAt: now, updatedAt: now } },
    { upsert: true, ...(session ? { session } : {}) },
  );
}

// ------------------------------------------------------------- verification

async function verifyRelease(plan) {
  const problems = [];
  const products = db().collection('products');
  const created = plan.ops.filter((op) => op.kind === 'product_create');
  const createdDocs = await products.find({ sku: { $in: created.map((op) => op.sku) } }).toArray();
  if (createdDocs.length !== created.length) problems.push(`${created.length - createdDocs.length} new product(s) were not found after the update.`);
  const missing = missingImages(createdDocs);
  if (missing.length) problems.push(`Missing product images: ${missing.slice(0, 10).join(', ')}`);
  for (const op of plan.ops.filter((entry) => entry.kind === 'product_update')) {
    const doc = await products.findOne({ _id: new ObjectId(op.productId) }, { projection: { [op.field]: 1 } });
    if (!doc || !sameValue(op.field, doc[op.field], op.after)) problems.push(`${op.sku} ${op.field} does not have the expected value.`);
  }
  for (const op of plan.ops.filter((entry) => entry.kind === 'sku_rename')) {
    if (!(await products.findOne({ _id: new ObjectId(op.productId), sku: op.after.sku }, { projection: { _id: 1 } }))) problems.push(`${op.sku} was not renamed to ${op.after.sku}.`);
  }
  for (const op of plan.ops.filter((entry) => entry.kind === 'category_create')) {
    if (!(await db().collection('categories').findOne({ path: op.path }))) problems.push(`Category ${op.path} not found.`);
  }
  return { checkedProducts: createdDocs.length, problems };
}

module.exports = { JobContext, checkApplyAllowed, executeOp, makeSteps, renameSkus, runApplyJob, startApply, transactionsSupported, verifyRelease };
