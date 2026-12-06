'use strict';
/**
 * Roll back catalog upgrade v35 using the before-images stored by migrate.js
 * in `catalogmigrationlogs`.
 *
 *   Dry run:  node scripts/catalog-upgrade/rollback.js
 *   Apply:    node scripts/catalog-upgrade/rollback.js --apply
 *
 * - Products: every field the migration set is restored to its original
 *   value; fields that did not exist before are removed. Product documents
 *   are never deleted or inserted.
 * - Categories: updated categories are restored to their original document;
 *   categories created by the migration are deleted ONLY if no product still
 *   references them (after the product restore none should).
 * - Indexes added by the migration are dropped with --drop-indexes (optional;
 *   they are harmless if left in place).
 * - The log entries are kept (marked rolledBackAt) for audit purposes.
 *
 * Full-database alternative: restore.js --from=<backupDir> --collections=products,categories --replace
 */
const { arg, connect } = require('./lib');

const MIGRATION = 'catalog-v35';

async function main() {
  const apply = arg('apply') === true;
  const { client, db, target } = await connect();
  const report = { migration: MIGRATION, mode: apply ? 'APPLY' : 'DRY-RUN', target: target.display, products: 0, categoriesRestored: 0, categoriesDeleted: 0, blocked: [] };
  try {
    const logs = db.collection('catalogmigrationlogs');
    const products = db.collection('products');
    const categories = db.collection('categories');
    const productLogs = await logs.find({ migration: MIGRATION, kind: 'product', rolledBackAt: { $exists: false } }).toArray();
    for (const entry of productLogs) {
      const unset = Object.fromEntries((entry.absentBefore || []).map((key) => [key, '']));
      report.products += 1;
      if (!apply) continue;
      await products.updateOne({ _id: entry.refId }, { $set: entry.before, ...(Object.keys(unset).length ? { $unset: unset } : {}) });
      await logs.updateOne({ _id: entry._id }, { $set: { rolledBackAt: new Date() } });
    }
    const categoryLogs = await logs.find({ migration: MIGRATION, kind: 'category', rolledBackAt: { $exists: false } }).toArray();
    // Restore updated categories first, then delete created ones (deepest first).
    for (const entry of categoryLogs.filter((e) => e.existedBefore)) {
      report.categoriesRestored += 1;
      if (!apply) continue;
      await categories.replaceOne({ _id: entry.refId }, entry.before);
      await logs.updateOne({ _id: entry._id }, { $set: { rolledBackAt: new Date() } });
    }
    const created = categoryLogs.filter((e) => !e.existedBefore);
    const createdDocs = await categories.find({ _id: { $in: created.map((e) => e.refId) } }).toArray();
    createdDocs.sort((a, b) => String(b.path || '').split('/').length - String(a.path || '').split('/').length);
    for (const doc of createdDocs) {
      const referenced = await products.countDocuments({ $or: [{ categoryId: doc._id }, { categoryKeys: doc.path }] });
      if (referenced && apply) { report.blocked.push({ path: doc.path, referencedBy: referenced }); continue; }
      report.categoriesDeleted += 1;
      if (!apply) continue;
      await categories.deleteOne({ _id: doc._id });
      await logs.updateOne({ migration: MIGRATION, kind: 'category', refId: doc._id }, { $set: { rolledBackAt: new Date() } });
    }
    if (apply && arg('drop-indexes') === true) {
      for (const [collection, name] of [[products, 'categoryKeys_1'], [products, 'categoryId_1'], [categories, 'path_1'], [categories, 'parentId_1']]) {
        await collection.dropIndex(name).catch(() => {});
      }
      report.indexesDropped = true;
    }
    report.productCount = await products.countDocuments();
    console.log(JSON.stringify(report, null, 2));
    if (report.blocked.length) process.exitCode = 3;
  } finally {
    await client.close();
  }
}

main().catch((error) => { console.error(error.stack || error.message); process.exitCode = 1; });
