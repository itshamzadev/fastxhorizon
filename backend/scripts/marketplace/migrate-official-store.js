#!/usr/bin/env node
/**
 * Marketplace migration 001: FASTXHORIZON Official Store + product ownership.
 *
 *   node scripts/marketplace/migrate-official-store.js              (dry run, default)
 *   node scripts/marketplace/migrate-official-store.js --apply
 *   node scripts/marketplace/migrate-official-store.js --rollback=<report-dir>
 *
 * What --apply does (additive and idempotent; safe to run again):
 *   1. Takes a "before" snapshot of every product (id, SKU, slug, prices, stock,
 *      images, variants) plus order / payment / customer integrity figures.
 *   2. Creates the protected official merchant if it does not exist.
 *   3. Creates the marketplace settings document (all feature flags OFF).
 *   4. Creates the new indexes (createIndex only; never drops an index).
 *   5. Sets merchantId = official on products that have NO merchant yet.
 *      Products already linked to a merchant are left exactly as they are.
 *      Uses a raw collection update: updatedAt, search sync and every other
 *      field stay untouched.
 *   6. Takes an "after" snapshot and compares it field by field. Any
 *      difference other than the new merchantId fails the run (exit code 2).
 *   7. Writes report.json and rollback.json under
 *      data/private/marketplace-migration/<timestamp>/.
 *
 * It never deletes, recreates or reseeds anything. Refuses non-local
 * databases unless --allow-remote is given (production is run by the owner
 * manually, after a verified backup).
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');

const args = process.argv.slice(2);
const flag = (name) => args.includes(`--${name}`);
const option = (name) => (args.find((arg) => arg.startsWith(`--${name}=`)) || '').split('=').slice(1).join('=');

const APPLY = flag('apply');
const ROLLBACK_DIR = option('rollback');
const MONGO_URI = option('uri') || process.env.MONGO_URI;
const MIGRATION_ID = 'marketplace-001-official-store';

function isLocal(uri) {
  try { return ['127.0.0.1', 'localhost', '::1'].includes(new URL(uri).hostname); } catch { return false; }
}

const sha = (value) => crypto.createHash('sha256').update(JSON.stringify(value)).digest('hex');

function productFingerprint(product) {
  const { merchantId, ...rest } = product; // merchantId is the only field allowed to change
  return sha(rest);
}

async function snapshot(db) {
  const products = await db.collection('products').find({}).toArray();
  const rows = products.map((product) => ({
    id: String(product._id),
    sku: product.sku || null,
    slug: product.slug || null,
    name: product.name,
    price: product.price,
    compareAtPrice: product.compareAtPrice ?? null,
    stock: product.stock ?? null,
    status: product.status || null,
    image: product.image || '',
    images: product.images || [],
    merchantId: product.merchantId ? String(product.merchantId) : null,
    variants: (product.variants || []).map((variant) => ({ id: String(variant._id), sku: variant.sku || '', price: variant.price, stock: variant.stock ?? null, images: variant.images || [] })),
    fingerprint: productFingerprint(product),
  }));
  const orders = await db.collection('orders').find({}, { projection: { orderNumber: 1, total: 1, items: 1, paymentStatus: 1, statusIndex: 1 } }).toArray();
  const count = (name) => db.collection(name).countDocuments().catch(() => 0);
  return {
    takenAt: new Date().toISOString(),
    productCount: rows.length,
    variantCount: rows.reduce((sum, row) => sum + row.variants.length, 0),
    productsWithMerchant: rows.filter((row) => row.merchantId).length,
    totalStockUnits: rows.reduce((sum, row) => sum + (Number(row.stock) || 0), 0),
    totalVariantStockUnits: rows.reduce((sum, row) => sum + row.variants.reduce((s, v) => s + (Number(v.stock) || 0), 0), 0),
    imageReferences: rows.reduce((sum, row) => sum + row.images.length + (row.image ? 1 : 0), 0),
    orders: { count: orders.length, totalsChecksum: sha(orders.map((order) => [String(order._id), order.orderNumber, order.total, order.paymentStatus, order.statusIndex, order.items])) },
    customers: await count('users'),
    paymentSubmissions: await count('paymentsubmissions'),
    refunds: await count('refunds'),
    reviews: await count('reviews'),
    products: rows,
  };
}

function compare(before, after, officialId) {
  const problems = [];
  if (before.productCount !== after.productCount) problems.push(`Product count changed: ${before.productCount} → ${after.productCount}`);
  if (before.variantCount !== after.variantCount) problems.push(`Variant count changed: ${before.variantCount} → ${after.variantCount}`);
  if (before.orders.count !== after.orders.count || before.orders.totalsChecksum !== after.orders.totalsChecksum) problems.push('Orders changed during migration.');
  for (const key of ['customers', 'paymentSubmissions', 'refunds', 'reviews', 'totalStockUnits', 'totalVariantStockUnits', 'imageReferences']) {
    if (before[key] !== after[key]) problems.push(`${key} changed: ${before[key]} → ${after[key]}`);
  }
  const afterById = new Map(after.products.map((row) => [row.id, row]));
  let linked = 0;
  for (const row of before.products) {
    const next = afterById.get(row.id);
    if (!next) { problems.push(`Product ${row.id} missing after migration.`); continue; }
    if (row.fingerprint !== next.fingerprint) problems.push(`Product ${row.id} (${row.sku || row.slug}) changed beyond merchantId.`);
    if (row.merchantId && row.merchantId !== next.merchantId) problems.push(`Product ${row.id} had merchant ${row.merchantId} and it was reassigned.`);
    if (!row.merchantId && next.merchantId !== String(officialId)) problems.push(`Product ${row.id} is not linked to the official store.`);
    if (!row.merchantId && next.merchantId === String(officialId)) linked += 1;
  }
  return { problems, linked };
}

async function ensureIndexes() {
  const models = ['merchant', 'sellerApplication', 'sellerDocument', 'sellerBankAccount', 'marketplaceSetting', 'sellerOrder', 'ledgerEntry', 'withdrawalRequest', 'marketplaceAudit'];
  for (const name of models) {
    // eslint-disable-next-line global-require, import/no-dynamic-require
    const Model = require(`../../models/${name}`);
    // createIndexes() only creates missing indexes; it never drops any.
    // eslint-disable-next-line no-await-in-loop
    await Model.createIndexes();
  }
  const support = require('../../models/sellerSupport');
  await support.SellerTicket.createIndexes();
  await support.SellerNotification.createIndexes();
  await support.ProductApprovalEvent.createIndexes();
  const products = mongoose.connection.db.collection('products');
  await products.createIndex({ merchantId: 1 }, { name: 'merchantId_1' });
  await products.createIndex({ approvalStatus: 1 }, { name: 'approvalStatus_1' });
}

async function rollback(dir) {
  const file = path.resolve(dir, 'rollback.json');
  const plan = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (plan.migrationId !== MIGRATION_ID) throw new Error('Rollback file belongs to another migration.');
  const db = mongoose.connection.db;
  const ids = plan.linkedProductIds.map((id) => new mongoose.Types.ObjectId(id));
  const officialId = new mongoose.Types.ObjectId(plan.officialMerchantId);
  const result = await db.collection('products').updateMany({ _id: { $in: ids }, merchantId: officialId }, { $unset: { merchantId: '' } });
  console.log(`Rollback: merchantId removed from ${result.modifiedCount} of ${ids.length} products.`);
  if (plan.officialMerchantCreated && flag('remove-merchant')) {
    const references = await db.collection('products').countDocuments({ merchantId: officialId })
      + await db.collection('sellerorders').countDocuments({ merchantId: officialId }).catch(() => 0);
    if (references) console.log(`Official merchant kept: still referenced by ${references} records.`);
    else { await db.collection('merchants').deleteOne({ _id: officialId, kind: 'official' }); console.log('Official merchant record removed.'); }
  }
  console.log('New collections and indexes are left in place (they are empty or unused when the marketplace is off).');
}

(async () => {
  if (!MONGO_URI) throw new Error('MONGO_URI is not set.');
  if (!isLocal(MONGO_URI) && !flag('allow-remote')) throw new Error('Refusing a non-local database without --allow-remote. Take and verify a backup first.');
  await mongoose.connect(MONGO_URI);
  const dbName = mongoose.connection.db.databaseName;
  console.log(`Database: ${dbName} | mode: ${ROLLBACK_DIR ? 'ROLLBACK' : APPLY ? 'APPLY' : 'DRY RUN'}`);

  if (ROLLBACK_DIR) { await rollback(ROLLBACK_DIR); await mongoose.disconnect(); return; }

  const db = mongoose.connection.db;
  const before = await snapshot(db);
  const unlinked = before.products.filter((row) => !row.merchantId);
  const existingOfficial = await db.collection('merchants').findOne({ kind: 'official' });
  console.log(`Products: ${before.productCount} | variants: ${before.variantCount} | already linked to a merchant: ${before.productsWithMerchant} | to link to official store: ${unlinked.length}`);
  console.log(`Orders: ${before.orders.count} | customers: ${before.customers} | payment submissions: ${before.paymentSubmissions}`);
  console.log(`Official merchant: ${existingOfficial ? `exists (${existingOfficial._id})` : 'will be created'}`);

  if (!APPLY) { console.log('Dry run only. Re-run with --apply after taking a backup.'); await mongoose.disconnect(); return; }

  const { ensureOfficialMerchant } = require('../../services/marketplace/officialStore');
  const { getSettings } = require('../../services/marketplace/settings');
  await ensureIndexes();
  const { merchant, created } = await ensureOfficialMerchant();
  await getSettings({ fresh: true });

  const ids = unlinked.map((row) => new mongoose.Types.ObjectId(row.id));
  const update = ids.length
    ? await db.collection('products').updateMany({ _id: { $in: ids }, $or: [{ merchantId: { $exists: false } }, { merchantId: null }] }, { $set: { merchantId: merchant._id } })
    : { modifiedCount: 0 };

  const after = await snapshot(db);
  const { problems, linked } = compare(before, after, merchant._id);

  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = path.resolve(__dirname, '../../data/private/marketplace-migration', `${stamp}-${dbName}`);
  fs.mkdirSync(outDir, { recursive: true });
  const summary = (snap) => { const { products, ...rest } = snap; return rest; };
  const report = {
    migrationId: MIGRATION_ID,
    database: dbName,
    officialMerchant: { id: String(merchant._id), slug: merchant.slug, displayName: merchant.displayName, created },
    before: summary(before),
    after: summary(after),
    productsLinkedToOfficialStore: linked,
    productsWithOfficialMerchantAfter: after.products.filter((row) => row.merchantId === String(merchant._id)).length,
    productsKeptWithOtherMerchant: before.products.filter((row) => row.merchantId && row.merchantId !== String(merchant._id)).length,
    updateModified: update.modifiedCount,
    problems,
    passed: problems.length === 0,
  };
  fs.writeFileSync(path.join(outDir, 'report.json'), JSON.stringify(report, null, 2));
  fs.writeFileSync(path.join(outDir, 'before-products.json'), JSON.stringify(before.products, null, 2));
  fs.writeFileSync(path.join(outDir, 'after-products.json'), JSON.stringify(after.products, null, 2));
  fs.writeFileSync(path.join(outDir, 'rollback.json'), JSON.stringify({ migrationId: MIGRATION_ID, officialMerchantId: String(merchant._id), officialMerchantCreated: created, linkedProductIds: unlinked.map((row) => row.id) }, null, 2));

  console.log(JSON.stringify({ ...report, before: undefined, after: undefined }, null, 2));
  console.log(`Report: ${outDir}`);
  await mongoose.disconnect();
  if (problems.length) { console.error('VALIDATION FAILED — investigate before continuing. Rollback with --rollback=<report dir>.'); process.exit(2); }
})().catch(async (error) => {
  console.error('Migration failed:', error.message);
  await mongoose.disconnect().catch(() => {});
  process.exit(1);
});
