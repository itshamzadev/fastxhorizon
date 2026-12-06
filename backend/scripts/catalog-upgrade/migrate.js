'use strict';
/**
 * Apply the catalog upgrade v35 plan.
 *
 *   Dry run (default, no writes):
 *     node scripts/catalog-upgrade/migrate.js --plan=scripts/catalog-upgrade/out/plan-v35.json --baseline=<backupDir>
 *   Apply:
 *     node scripts/catalog-upgrade/migrate.js --plan=... --baseline=<backupDir> --apply
 *
 * Safety properties
 *  - Idempotent: products/categories already in the planned state are skipped.
 *  - Guarded: a product is only changed if its name and description still
 *    match what the plan was built from (otherwise reported as a conflict).
 *  - Never deletes or inserts products; never touches orders, users, admins,
 *    payments or audit records.
 *  - Before any write, the original values are stored once in the
 *    `catalogmigrationlogs` collection; rollback.js restores from there.
 *  - Uses only MongoDB 7.0-compatible operations and index definitions.
 */
const fs = require('fs');
const path = require('path');
const { ObjectId } = require('mongoose').mongo;
const { arg, connect, collectionCounts } = require('./lib');

const MIGRATION = 'catalog-v35';
const isEqual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
const getPath = (doc, key) => key.split('.').reduce((v, k) => (v == null ? undefined : v[k]), doc);

function toDbValue(key, value) {
  if (key === 'categoryId') return value ? new ObjectId(value) : null;
  return value;
}
function comparable(key, value) {
  if (key === 'categoryId') return value ? String(value) : null;
  if (key === 'specifications') return (value || []).map(({ key: k, label, value: v, type, unit, public: p, order }) => ({ k, label, v, type, unit, p, order }));
  if (key === 'catalogReview') return value ? { status: value.status, reasons: value.reasons } : null;
  return value;
}

async function main() {
  const apply = arg('apply') === true;
  const planFile = path.resolve(String(arg('plan', path.join(__dirname, 'out', 'plan-v35.json'))));
  const plan = JSON.parse(fs.readFileSync(planFile, 'utf8'));
  if (plan.version !== MIGRATION) throw new Error(`Unexpected plan version ${plan.version}`);
  if (plan.problems?.length) throw new Error(`Plan has unresolved problems: ${plan.problems.join('; ')}`);
  const baselineDir = arg('baseline') ? path.resolve(String(arg('baseline'))) : null;
  const baseline = baselineDir ? JSON.parse(fs.readFileSync(path.join(baselineDir, 'manifest.json'), 'utf8')) : null;
  const baselineIds = baselineDir ? JSON.parse(fs.readFileSync(path.join(baselineDir, 'product-ids.json'), 'utf8')) : null;

  const { client, db, target } = await connect();
  const report = { migration: MIGRATION, mode: apply ? 'APPLY' : 'DRY-RUN', target: target.display, startedAt: new Date().toISOString(), categories: { create: 0, update: 0, unchanged: 0 }, products: { update: 0, unchanged: 0, conflicts: [] }, indexes: [], verification: {} };
  try {
    const products = db.collection('products');
    const categories = db.collection('categories');
    const logs = db.collection('catalogmigrationlogs');

    // ---------- preflight ----------
    const productCount = await products.countDocuments();
    if (productCount !== plan.counts.products) throw new Error(`Product count ${productCount} differs from plan (${plan.counts.products}). Rebuild the plan.`);
    const before = await collectionCounts(db);
    report.verification.countsBefore = before;

    // ---------- categories (parents first) ----------
    const ordered = [...plan.categories].sort((a, b) => a.path.split('/').length - b.path.split('/').length);
    const planned = new Map(ordered.map((c) => [c.path, c]));
    for (const node of ordered) {
      const parts = node.path.split('/');
      const parentPath = parts.length > 1 ? parts.slice(0, -1).join('/') : null;
      const ancestorPaths = parts.slice(0, -1).map((_, i) => parts.slice(0, i + 1).join('/'));
      const ancestors = ancestorPaths.map((p) => ({ _id: new ObjectId(planned.get(p)._id), name: planned.get(p).name, slug: planned.get(p).slug, path: p }));
      const desired = {
        name: node.name,
        slug: node.slug,
        parentSlug: parentPath,
        parentId: parentPath ? new ObjectId(planned.get(parentPath)._id) : null,
        path: node.path,
        ancestors,
        level: ancestors.length,
        sortOrder: node.sortOrder || 0,
        ...(node.filters ? { filters: node.filters } : {}),
        ...(node.description ? { description: node.description } : {}),
      };
      const _id = new ObjectId(node._id);
      const current = await categories.findOne({ _id });
      if (node.op === 'update' && !current) throw new Error(`Category ${node.path} (${node._id}) expected but missing.`);
      const changed = !current || Object.entries(desired).some(([k, v]) => !isEqual(JSON.parse(JSON.stringify(current[k] ?? null)), JSON.parse(JSON.stringify(v))));
      if (!changed) { report.categories.unchanged += 1; continue; }
      report.categories[current ? 'update' : 'create'] += 1;
      if (!apply) continue;
      await logs.updateOne({ migration: MIGRATION, kind: 'category', refId: _id }, { $setOnInsert: { migration: MIGRATION, kind: 'category', refId: _id, existedBefore: Boolean(current), before: current || null, loggedAt: new Date() } }, { upsert: true });
      if (current) await categories.updateOne({ _id }, { $set: { ...desired, updatedAt: new Date() } });
      else await categories.insertOne({ _id, ...desired, image: '', active: true, createdAt: new Date(), updatedAt: new Date() });
    }

    // ---------- products ----------
    for (const item of plan.products) {
      const _id = new ObjectId(item._id);
      const current = await products.findOne({ _id });
      if (!current) { report.products.conflicts.push({ _id: item._id, reason: 'missing' }); continue; }
      let nameOk = current.name === item.guard.name || current.name === item.set.name || current.sourceTitle === item.guard.name;
      let descOk = current.description === item.guard.description || (item.set.description !== undefined && current.description === item.set.description);
      if (!nameOk || !descOk) {
        // Content previously written by THIS migration may be replaced when its
        // logged original matches the plan's guard (e.g. re-applying a corrected plan).
        const previous = await logs.findOne({ migration: MIGRATION, kind: 'product', refId: _id, rolledBackAt: { $exists: false } });
        if (previous && previous.before?.name === item.guard.name && previous.before?.description === item.guard.description) { nameOk = true; descOk = true; }
      }
      if (!nameOk || !descOk) { report.products.conflicts.push({ _id: item._id, reason: !nameOk ? 'name changed since plan was built' : 'description changed since plan was built', current: current.name }); continue; }
      const set = {};
      for (const [key, value] of Object.entries(item.set)) {
        if (key === 'sourceTitle' && current.sourceTitle) continue; // keep the earliest source title
        if (!isEqual(comparable(key, getPath(current, key)), comparable(key, value))) set[key] = toDbValue(key, value);
      }
      if (set.catalogReview) set.catalogReview = { ...set.catalogReview, updatedAt: new Date() };
      if (!Object.keys(set).length) { report.products.unchanged += 1; continue; }
      report.products.update += 1;
      if (!apply) continue;
      const beforeFields = {};
      const absent = [];
      for (const key of Object.keys(item.set)) { const v = getPath(current, key); if (v === undefined) absent.push(key); else beforeFields[key] = v; }
      beforeFields.updatedAt = current.updatedAt;
      await logs.updateOne({ migration: MIGRATION, kind: 'product', refId: _id }, { $setOnInsert: { migration: MIGRATION, kind: 'product', refId: _id, before: beforeFields, absentBefore: absent, loggedAt: new Date() } }, { upsert: true });
      await products.updateOne({ _id }, { $set: { ...set, updatedAt: new Date() } });
    }

    // ---------- indexes (MongoDB 7 compatible) ----------
    const indexSpecs = [
      [products, { categoryKeys: 1 }, { name: 'categoryKeys_1' }],
      [products, { categoryId: 1 }, { name: 'categoryId_1' }],
      [categories, { path: 1 }, { name: 'path_1', unique: true, partialFilterExpression: { path: { $type: 'string' } } }],
      [categories, { parentId: 1 }, { name: 'parentId_1' }],
      [logs, { migration: 1, kind: 1, refId: 1 }, { name: 'migration_kind_ref', unique: true }],
    ];
    for (const [collection, key, options] of indexSpecs) {
      const exists = (await collection.indexes().catch(() => [])).some((ix) => ix.name === options.name);
      report.indexes.push({ collection: collection.collectionName, name: options.name, action: exists ? 'exists' : (apply ? 'created' : 'would create') });
      if (apply && !exists) await collection.createIndex(key, options);
    }

    // ---------- verification ----------
    const after = await collectionCounts(db);
    report.verification.countsAfter = after;
    report.verification.productCount = await products.countDocuments();
    if (baselineIds) {
      const ids = new Set((await products.find({}, { projection: { _id: 1 } }).toArray()).map((d) => String(d._id)));
      report.verification.baselineProductIdsMissing = baselineIds.filter((id) => !ids.has(id));
      report.verification.unexpectedNewProductIds = [...ids].filter((id) => !baselineIds.includes(id));
    }
    if (baseline) {
      const protectedCollections = Object.keys(baseline.collections).filter((c) => !['categories', 'products', 'catalogmigrationlogs', 'adminauditlogs', 'adminsessions', 'metaevents', 'tiktokevents'].includes(c));
      report.verification.protectedCollectionCountChanges = protectedCollections.filter((c) => (after[c] ?? 0) !== baseline.collections[c].count).map((c) => ({ collection: c, baseline: baseline.collections[c].count, now: after[c] ?? 0 }));
    }
    if (apply) {
      const cats = await categories.find({}).toArray();
      const byIdCat = new Map(cats.map((c) => [String(c._id), c]));
      const all = await products.find({}, { projection: { categoryId: 1, categoryKeys: 1, categoryPath: 1, category: 1, subcategory: 1 } }).toArray();
      report.verification.productsWithoutCategory = all.filter((p) => !p.categoryId || !byIdCat.has(String(p.categoryId))).map((p) => String(p._id));
      report.verification.productsWithInconsistentCategory = all.filter((p) => {
        const leaf = byIdCat.get(String(p.categoryId));
        return !leaf || leaf.path !== p.categoryKeys?.[p.categoryKeys.length - 1] || p.categoryPath?.[0] !== p.category || (p.categoryPath?.[1] || '') !== (p.subcategory || '');
      }).map((p) => String(p._id));
      const { integrityReport } = require('../../services/categoryTree');
      report.verification.categoryIntegrityProblems = integrityReport(cats);
    }
    report.finishedAt = new Date().toISOString();
    const outDir = path.join(__dirname, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    const outFile = path.join(outDir, `migrate-${apply ? 'apply' : 'dryrun'}-${report.finishedAt.replace(/[:.]/g, '-')}.json`);
    fs.writeFileSync(outFile, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ report: outFile, mode: report.mode, categories: report.categories, products: { update: report.products.update, unchanged: report.products.unchanged, conflicts: report.products.conflicts.length }, indexes: report.indexes.map((i) => `${i.collection}.${i.name}:${i.action}`), verification: { productCount: report.verification.productCount, baselineProductIdsMissing: report.verification.baselineProductIdsMissing?.length, unexpectedNewProductIds: report.verification.unexpectedNewProductIds?.length, protectedCollectionCountChanges: report.verification.protectedCollectionCountChanges, productsWithoutCategory: report.verification.productsWithoutCategory?.length, productsWithInconsistentCategory: report.verification.productsWithInconsistentCategory?.length, categoryIntegrityProblems: report.verification.categoryIntegrityProblems } }, null, 2));
    if (report.products.conflicts.length) process.exitCode = 3;
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
