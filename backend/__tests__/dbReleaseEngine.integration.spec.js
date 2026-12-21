/**
 * Database Update Manager: end-to-end tests against an isolated local MongoDB.
 *
 *   DB_RELEASE_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_dbrelease_test npx jest dbReleaseEngine
 *
 * The suite refuses to run against any other database name.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

const URI = process.env.DB_RELEASE_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_dbrelease_test';
const run = URI ? describe : describe.skip;

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fxh-dbrelease-'));
const dirs = { releases: path.join(root, 'releases'), media: path.join(root, 'media'), backups: path.join(root, 'backups') };
Object.values(dirs).forEach((dir) => fs.mkdirSync(dir, { recursive: true }));
process.env.DB_RELEASES_DIR = dirs.releases;
process.env.MEDIA_STORAGE_ROOT = dirs.media;
process.env.BACKUP_STORAGE_ROOT = dirs.backups;
process.env.ADMIN_TOTP_ENCRYPTION_KEY = 'test-only-key-for-db-release-suite';

const { ObjectId } = mongoose.mongo;
const Admin = require('../models/admin');
const AdminSession = require('../models/adminSession');
const DatabaseJob = require('../models/databaseJob');
const DatabaseJournal = require('../models/databaseJournal');
const DatabaseRelease = require('../models/databaseRelease');
const DatabaseBackup = require('../models/databaseBackup');
const DatabaseLock = require('../models/databaseLock');
const { hashToken } = require('../middleware/adminAuth');
const { encryptSecret, generateTotpSecret, totpCode } = require('../services/adminSecurity');
const { releaseChecksum, toEjson } = require('../database/canonical');
const { getRelease } = require('../database/releaseStore');
const { buildPlan } = require('../database/planner');
const { loadPlanningState } = require('../database/stateLoader');
const { executeOp, startApply } = require('../database/migrationRunner');
const { recoverInterruptedJobs } = require('../database/recovery');
const { verifyBackupRecord } = require('../database/backupManager');
const { acquireLock, releaseLock } = require('../database/lockManager');
const databaseRouter = require('../routes/databaseAdmin');

const DELIVERED = require('../models/order').STATUS_FLOW.length - 1;
const SNAPSHOT = new Date('2026-12-04T12:00:00.000Z');
const plain = (value) => JSON.parse(JSON.stringify(toEjson(value)));
const db = () => mongoose.connection.db;
const sha = (buffer) => crypto.createHash('sha256').update(buffer).digest('hex');

function writeRelease(folder, release, media = {}) {
  const dir = path.join(dirs.releases, folder);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  release.media = Object.entries(media).map(([file, content]) => {
    fs.writeFileSync(path.join(dir, 'media', file), content);
    return { file, sha256: sha(content), bytes: content.length, source: 'package' };
  });
  release.checksum = { algorithm: 'sha256', payload: releaseChecksum(release) };
  fs.writeFileSync(path.join(dir, 'release.json'), JSON.stringify(release));
  return release;
}

function baseRelease(overrides) {
  return {
    formatVersion: 1, releaseId: 'fxh-db-1.0.0-initial-catalog-sync', version: '1.0.0', sequence: 1, type: 'INITIAL_CATALOG_SYNC',
    description: 'Initial sync (test)', createdAt: new Date().toISOString(), dependencies: [],
    baseline: { label: 'test', snapshotAt: SNAPSHOT.toISOString() },
    operations: { categories: [], products: [], settings: [], counters: [], indexes: [] },
    ...overrides,
  };
}

const ids = {};
async function seedProduction() {
  await db().dropDatabase();
  for (const Model of [DatabaseRelease, DatabaseJournal, DatabaseJob, DatabaseBackup]) await Model.createIndexes();
  fs.rmSync(path.join(dirs.media, 'products'), { recursive: true, force: true });
  fs.mkdirSync(path.join(dirs.media, 'products'), { recursive: true });
  fs.writeFileSync(path.join(dirs.media, 'products', 'existing.webp'), 'existing-image');
  ids.clothing = new ObjectId();
  await db().collection('categories').insertOne({ _id: ids.clothing, name: 'Clothing', slug: 'clothing', parentSlug: null, parentId: null, path: 'clothing', ancestors: [], level: 0, active: true });
  ids.a = new ObjectId(); ids.b = new ObjectId(); ids.j = new ObjectId(); ids.s = new ObjectId();
  const product = (id, sku, extra) => ({ _id: id, sku, name: sku, description: `${sku} description`, price: 1000, category: 'Clothing', categoryKeys: ['clothing'], categoryId: ids.clothing, status: 'active', slug: sku.toLowerCase(), image: '/media/products/existing.webp', images: ['/media/products/existing.webp'], inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', variants: [], createdAt: SNAPSHOT, updatedAt: SNAPSHOT, ...extra });
  await db().collection('products').insertMany([
    product(ids.a, 'FXH-A', { stock: 50 }),
    product(ids.b, 'FXH-B', { stock: 10 }),
    product(ids.j, 'FXH-J', { stock: 0, inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER' }),
    product(ids.s, 'FXH-S', { stock: 0, availabilityStatus: 'OUT_OF_STOCK' }),
  ]);
  await db().collection('users').insertOne({ name: 'Customer', email: 'customer@example.com', phone: '03000000000', status: 'active' });
  await db().collection('orders').insertOne({ orderNumber: `T-${new ObjectId()}`, items: [{ productId: ids.a, quantity: 1 }], statusIndex: DELIVERED, paymentStatus: 'verified', createdAt: new Date('2026-12-01T00:00:00Z') });
  await db().collection('paymentsubmissions').insertOne({ orderId: new ObjectId(), state: 'PENDING', reference: 'TID1' });
  await db().collection('paymentconfigurations').insertOne({ key: 'v1', manualEnabled: true, manualMethods: [{ key: 'ubl-bank', enabled: false, detailsVerified: false, accountNumber: 'PROD-ACCOUNT' }] });
  await db().collection('sku_counters').insertOne({ _id: 'FXH_GLOBAL', value: 10 });
  // Production activity after the snapshot: one order of 2 x FXH-B.
  await db().collection('orders').insertOne({ orderNumber: `T-${new ObjectId()}`, items: [{ productId: ids.b, quantity: 2 }], statusIndex: 0, paymentStatus: 'pending', createdAt: new Date('2026-12-05T00:00:00Z') });
  await db().collection('products').updateOne({ _id: ids.b }, { $inc: { stock: -2 } });
}

async function protectedSnapshot() {
  const out = {};
  for (const name of ['users', 'orders', 'paymentsubmissions', 'paymentconfigurations', 'admins']) out[name] = JSON.stringify(await db().collection(name).find({}).sort({ _id: 1 }).toArray());
  return out;
}

async function createAdmin(role, { mfa = false } = {}) {
  const password = `Pass-${crypto.randomBytes(6).toString('hex')}`;
  const secret = mfa ? generateTotpSecret() : null;
  const admin = await Admin.create({ name: role, email: `${role}-${crypto.randomBytes(3).toString('hex')}@test.local`, passwordHash: await bcrypt.hash(password, 4), role, status: 'active', mfaSecretEncrypted: secret ? encryptSecret(secret) : null });
  const token = crypto.randomBytes(24).toString('base64url');
  await AdminSession.create({ tokenHash: hashToken(token), adminId: admin._id, state: 'authenticated', expiresAt: new Date(Date.now() + 3600_000) });
  return { admin, password, secret, cookie: `fxh_admin_session=${token}` };
}

async function waitForJob(id, timeoutMs = 20000) {
  const started = Date.now();
  for (;;) {
    const job = await DatabaseJob.findById(id).lean();
    if (job && ['completed', 'failed', 'interrupted'].includes(job.status)) return job;
    if (Date.now() - started > timeoutMs) throw new Error(`Job ${id} did not finish: ${job?.status} ${job?.current}`);
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

function initialRelease() {
  const newProduct = { _id: new ObjectId(), sku: 'FXH-N1', name: 'New Serum', description: 'Serum', price: 1450, category: 'Beauty', categoryPath: ['Beauty'], categoryKeys: ['beauty'], stock: 4, status: 'active', slug: 'new-serum', brand: 'KAMS', image: '/media/products/n1.webp', images: ['/media/products/n1.webp'], inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK' };
  return writeRelease('1.0.0-initial-catalog-sync', baseRelease({
    operations: {
      categories: [{ path: 'beauty', mode: 'create', doc: plain({ _id: new ObjectId(), name: 'Beauty', slug: 'beauty', path: 'beauty', active: true, sortOrder: 1 }) }],
      products: [
        { sku: 'FXH-N1', mode: 'create', doc: plain(newProduct) },
        { sku: 'FXH-A', mode: 'update', changes: {}, inventory: { stock: { from: 50, to: 5 } } },
        { sku: 'FXH-B', mode: 'update', changes: {}, inventory: { stock: { from: 10, to: 12 } } },
        { sku: 'FXH-J', mode: 'update', changes: {}, inventory: { inventoryMode: { from: 'SUPPLIER_BASED', to: 'AVAILABILITY_BASED' }, availabilityStatus: { from: 'AVAILABLE_TO_ORDER', to: 'IN_STOCK' } } },
      ],
      settings: [], counters: [{ id: 'FXH_GLOBAL', minValue: 20 }], indexes: [{ model: 'Product' }, { model: 'PaymentSubmission' }],
    },
  }), { 'n1.webp': Buffer.from('new-product-image') });
}

function incrementalRelease() {
  const n2 = { _id: new ObjectId(), sku: 'FXH-N2', name: 'New Watch', description: 'Watch', price: 5000, category: 'Clothing', categoryKeys: ['clothing'], stock: 3, status: 'active', slug: 'new-watch', image: '/media/products/existing.webp', images: ['/media/products/existing.webp'] };
  return writeRelease('1.1.0-catalog-update', baseRelease({
    releaseId: 'fxh-db-1.1.0-catalog-update', version: '1.1.0', sequence: 2, type: 'INCREMENTAL_UPDATE', description: 'Incremental (test)',
    dependencies: ['fxh-db-1.0.0-initial-catalog-sync'],
    operations: {
      categories: [], settings: [], counters: [], indexes: [],
      products: [
        { sku: 'FXH-N2', mode: 'create', doc: plain(n2) },
        { sku: 'FXH-A', mode: 'update', changes: { price: { from: 1000, to: 1200 }, stock: { from: 5, to: 99 } }, inventory: { stock: { from: 5, to: 99 } } },
        { sku: 'FXH-S', mode: 'update', changes: {}, inventory: { stock: { from: 0, to: 25 }, availabilityStatus: { from: 'OUT_OF_STOCK', to: 'IN_STOCK' } } },
      ],
    },
  }));
}

run('Database Update Manager (isolated MongoDB)', () => {
  let app;

  beforeAll(async () => {
    const parsed = new URL(URI);
    if (parsed.pathname.replace(/^\//, '') !== TEST_DB) throw new Error(`Refusing to run outside ${TEST_DB}.`);
    await mongoose.connect(URI, { serverSelectionTimeoutMS: 5000 });
    if (mongoose.connection.name !== TEST_DB) throw new Error('Connected to an unexpected database.');
    app = express();
    app.use(express.json());
    app.use('/api/admin/system/database', databaseRouter);
  });

  afterAll(async () => {
    await db().dropDatabase();
    await mongoose.disconnect();
    fs.rmSync(root, { recursive: true, force: true });
  });

  beforeEach(async () => {
    fs.rmSync(dirs.releases, { recursive: true, force: true });
    fs.mkdirSync(dirs.releases, { recursive: true });
    process.env.BACKUP_STORAGE_ROOT = dirs.backups;
    await seedProduction();
  });

  test('authorization: no session, non-super-admin, CSRF header, foreign origin, password and MFA re-confirmation', async () => {
    initialRelease();
    await request(app).get('/api/admin/system/database/status').expect(401);
    const plainAdmin = await createAdmin('admin');
    await request(app).get('/api/admin/system/database/status').set('Cookie', plainAdmin.cookie).expect(403);

    const sa = await createAdmin('super_admin', { mfa: true });
    await request(app).get('/api/admin/system/database/status').set('Cookie', sa.cookie).expect(200);
    await request(app).post('/api/admin/system/database/backups').set('Cookie', sa.cookie).send({ password: sa.password }).expect(403);
    await request(app).post('/api/admin/system/database/backups').set('Cookie', sa.cookie).set('x-fxh-database-action', '1').set('Origin', 'https://evil.example').send({ password: sa.password }).expect(403);
    await request(app).post('/api/admin/system/database/backups').set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: 'wrong-password', mfaCode: '000000' }).expect(401);
    await request(app).post('/api/admin/system/database/backups').set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password, mfaCode: '000000' }).expect(401);
    const code = totpCode(sa.secret, Math.floor(Date.now() / 30000));
    const started = await request(app).post('/api/admin/system/database/backups').set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password, mfaCode: code }).expect(202);
    const job = await waitForJob(started.body.data.id);
    expect(job.status).toBe('completed');
    const status = await request(app).get('/api/admin/system/database/status').set('Cookie', sa.cookie).expect(200);
    expect(JSON.stringify(status.body)).not.toMatch(/mongodb:\/\//);
    const audit = await db().collection('adminauditlogs').find({ action: /database_/ }).toArray();
    expect(audit.map((entry) => entry.action)).toEqual(expect.arrayContaining(['database_access_denied', 'database_reauth_failed', 'database_backup_started']));
  });

  test('initial sync end to end: backup, media, new products, three-way stock, replay refused, business data untouched', async () => {
    const release = initialRelease();
    const sa = await createAdmin('super_admin');
    const before = await protectedSnapshot();

    const preview = await request(app).post(`/api/admin/system/database/releases/${release.releaseId}/preview`).set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({}).expect(200);
    expect(preview.body.data.ordersSinceSnapshot).toBe(1);
    expect(preview.body.data.plan.summary).toEqual(expect.objectContaining({ newProducts: 1, newCategories: 1, newImages: 1, unresolvedConflicts: 3 }));
    const conflicts = Object.fromEntries(preview.body.data.plan.conflicts.map((entry) => [entry.opId, entry]));
    expect(conflicts['inventory:FXH-B:stock']).toEqual(expect.objectContaining({ current: 8, proposed: 10, rule: 'open_order' }));
    expect(conflicts['inventory:FXH-J:inventoryMode']).toEqual(expect.objectContaining({ rule: 'mode_change', proposed: 'AVAILABILITY_BASED' }));
    expect(conflicts['inventory:FXH-J:availabilityStatus']).toEqual(expect.objectContaining({ rule: 'mode_dependency' }));

    await request(app).post(`/api/admin/system/database/releases/${release.releaseId}/apply`).set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password }).expect(422);
    const started = await request(app).post(`/api/admin/system/database/releases/${release.releaseId}/apply`).set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password, confirmVersion: '1.0.0' }).expect(202);
    const job = await waitForJob(started.body.data.id);
    expect(job.error).toBe('');
    expect(job.status).toBe('completed');
    expect(job.steps.map((step) => step.status)).not.toContain('failed');

    const products = db().collection('products');
    const n1 = await products.findOne({ sku: 'FXH-N1' });
    const beauty = await db().collection('categories').findOne({ path: 'beauty' });
    expect(n1).toEqual(expect.objectContaining({ status: 'active', stock: 4 }));
    expect(String(n1.categoryId)).toBe(String(beauty._id));
    expect(fs.readFileSync(path.join(dirs.media, 'products', 'n1.webp'), 'utf8')).toBe('new-product-image');
    expect((await products.findOne({ sku: 'FXH-A' })).stock).toBe(5);
    expect((await products.findOne({ sku: 'FXH-B' })).stock).toBe(8); // sold units preserved, conflict not approved
    // Mode change not approved: what customers are told stays exactly as in production.
    expect(await products.findOne({ sku: 'FXH-J' })).toEqual(expect.objectContaining({ inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER' }));
    expect((await db().collection('sku_counters').findOne({ _id: 'FXH_GLOBAL' })).value).toBe(20);
    expect(await db().collection('inventorytransactions').findOne({ eventId: /inventory:FXH-A:stock$/ })).toEqual(expect.objectContaining({ stockBefore: 50, stockAfter: 5, quantity: -45 }));
    expect(await protectedSnapshot()).toEqual(before);

    const history = await DatabaseRelease.findOne({ releaseId: release.releaseId }).lean();
    expect(history.status).toBe('applied');
    const backup = await DatabaseBackup.findById(history.backupId);
    expect(backup.status).toBe('verified');
    await expect(verifyBackupRecord(backup)).resolves.toEqual(expect.objectContaining({ sha256: backup.sha256 }));

    const replay = await request(app).post(`/api/admin/system/database/releases/${release.releaseId}/apply`).set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password, confirmVersion: '1.0.0' }).expect(409);
    expect(replay.body.message).toMatch(/never runs twice/);

    // Incremental release: existing stock and sold-out status are protected.
    incrementalRelease();
    const incremental = await startApply({ releaseId: 'fxh-db-1.1.0-catalog-update', actor: { adminId: sa.admin._id, email: sa.admin.email } });
    expect((await waitForJob(incremental._id)).status).toBe('completed');
    const a = await products.findOne({ sku: 'FXH-A' });
    expect(a.price).toBe(1200);
    expect(a.stock).toBe(5);
    expect(await products.findOne({ sku: 'FXH-S' })).toEqual(expect.objectContaining({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' }));
    expect((await products.findOne({ sku: 'FXH-N2' })).stock).toBe(3);
    const incHistory = await DatabaseRelease.findOne({ releaseId: 'fxh-db-1.1.0-catalog-update' }).lean();
    expect(incHistory.protectedStockFields).toBe(4);
    expect(await protectedSnapshot()).toEqual(before);

    // An initial sync can never run again on this database.
    writeRelease('2.0.0-initial-catalog-sync', baseRelease({ releaseId: 'fxh-db-2.0.0-initial-catalog-sync', version: '2.0.0', sequence: 3 }));
    await expect(startApply({ releaseId: 'fxh-db-2.0.0-initial-catalog-sync', actor: {} })).rejects.toThrow(/initial catalog synchronization has already been run/);

    // Rollback of the incremental release: an admin edited FXH-A afterwards, an order reduced FXH-N2.
    await products.updateOne({ sku: 'FXH-A' }, { $set: { price: 1300 } });
    await db().collection('orders').insertOne({ orderNumber: `T-${new ObjectId()}`, items: [{ productId: (await products.findOne({ sku: 'FXH-N2' }))._id, quantity: 1 }], createdAt: new Date() });
    await products.updateOne({ sku: 'FXH-N2' }, { $inc: { stock: -1 } });
    const preRollbackOrders = await db().collection('orders').countDocuments();
    const rollbackPreview = await request(app).get('/api/admin/system/database/rollback/preview').set('Cookie', sa.cookie).expect(200);
    expect(rollbackPreview.body.data).toEqual(expect.objectContaining({ available: true, reversible: 1 }));
    expect(rollbackPreview.body.data.conflicts[0].opId).toBe('product:FXH-A:price');
    const rb = await request(app).post('/api/admin/system/database/rollback').set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password, confirmVersion: '1.1.0' }).expect(202);
    expect((await waitForJob(rb.body.data.id)).status).toBe('completed');
    expect((await products.findOne({ sku: 'FXH-A' })).price).toBe(1300);
    expect(await products.findOne({ sku: 'FXH-N2' })).toEqual(expect.objectContaining({ status: 'archived', stock: 2 }));
    expect(await db().collection('orders').countDocuments()).toBe(preRollbackOrders);
    expect((await DatabaseRelease.findOne({ releaseId: 'fxh-db-1.1.0-catalog-update' })).status).toBe('rollback_partial');
  });

  test('approved stock conflict keeps the sold units: production 8 + local delta 2 = 10', async () => {
    const release = initialRelease();
    const job = await startApply({ releaseId: release.releaseId, actor: {}, approvals: ['inventory:FXH-B:stock'] });
    expect((await waitForJob(job._id)).status).toBe('completed');
    expect((await db().collection('products').findOne({ sku: 'FXH-B' })).stock).toBe(10);
  });

  test('open orders of any age reserve stock; approved inventory mode changes apply together', async () => {
    const release = initialRelease();
    // An order placed BEFORE the snapshot that is still open (pending payment) reserves FXH-A.
    await db().collection('orders').insertOne({ orderNumber: `T-${new ObjectId()}`, items: [{ productId: ids.a, quantity: 1 }], statusIndex: 0, paymentStatus: 'pending', createdAt: new Date('2026-11-20T00:00:00Z') });
    const item = getRelease(release.releaseId);
    const plan = buildPlan(item.release, await loadPlanningState(db(), item.release));
    expect(plan.ops.find((op) => op.opId === 'inventory:FXH-A:stock')).toBeUndefined();
    expect(plan.conflicts.find((entry) => entry.opId === 'inventory:FXH-A:stock')).toEqual(expect.objectContaining({ rule: 'open_order', current: 50, proposed: 5 }));

    // The availability change cannot be approved on its own (it would contradict the mode).
    const partial = buildPlan(item.release, await loadPlanningState(db(), item.release), { approvals: new Set(['inventory:FXH-J:availabilityStatus']) });
    expect(partial.ops.find((op) => op.opId === 'inventory:FXH-J:availabilityStatus')).toBeUndefined();
    expect(partial.conflicts.find((entry) => entry.opId === 'inventory:FXH-J:availabilityStatus')).toEqual(expect.objectContaining({ rule: 'mode_dependency', requiresApproval: false }));

    // Approving the mode change brings the dependent availability change with it.
    const job = await startApply({ releaseId: release.releaseId, actor: {}, approvals: ['inventory:FXH-J:inventoryMode'] });
    expect((await waitForJob(job._id)).status).toBe('completed');
    const products = db().collection('products');
    expect(await products.findOne({ sku: 'FXH-J' })).toEqual(expect.objectContaining({ inventoryMode: 'AVAILABILITY_BASED', availabilityStatus: 'IN_STOCK' }));
    expect((await products.findOne({ sku: 'FXH-A' })).stock).toBe(50);
  });

  test('checkout during an update: compare-and-set never overwrites a concurrent stock change', async () => {
    const release = initialRelease();
    const item = getRelease(release.releaseId);
    const plan = buildPlan(item.release, await loadPlanningState(db(), item.release));
    const op = plan.ops.find((entry) => entry.opId === 'inventory:FXH-A:stock');
    await db().collection('products').updateOne({ sku: 'FXH-A', stock: { $gte: 1 } }, { $inc: { stock: -1 } }); // a customer checks out
    const outcome = await executeOp(op, { release: item.release, item, job: { _id: new ObjectId() }, useTransactions: false });
    expect(outcome).toMatch(/Changed in production/);
    expect((await db().collection('products').findOne({ sku: 'FXH-A' })).stock).toBe(49);
    expect((await DatabaseJournal.findOne({ opId: op.opId })).status).toBe('conflict');
  });

  test('concurrent update prevention: two simultaneous starts, only one runs; lock is exclusive', async () => {
    const release = initialRelease();
    const results = await Promise.allSettled([startApply({ releaseId: release.releaseId, actor: {} }), startApply({ releaseId: release.releaseId, actor: {} })]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(results.find((r) => r.status === 'rejected').reason.status).toBe(409);
    await waitForJob(results.find((r) => r.status === 'fulfilled').value._id);
    const jobA = new ObjectId();
    const jobB = new ObjectId();
    expect(await acquireLock(jobA)).toBe(true);
    expect(await acquireLock(jobB)).toBe(false);
    await DatabaseLock.updateOne({ _id: 'database-updates' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await acquireLock(jobB)).toBe(true); // a crashed holder's lock expires
    await releaseLock(jobB);
  });

  test('recovery: a crash mid-update leaves a resumable release; resume applies each change exactly once', async () => {
    const release = initialRelease();
    const item = getRelease(release.releaseId);
    const crashedJob = await DatabaseJob.create({ type: 'apply', status: 'running', releaseId: release.releaseId, heartbeatAt: new Date(Date.now() - 10 * 60_000) });
    await DatabaseRelease.create({ releaseId: release.releaseId, version: '1.0.0', sequence: 1, type: 'INITIAL_CATALOG_SYNC', checksum: release.checksum.payload, status: 'applying', jobId: crashedJob._id });
    const plan = buildPlan(item.release, await loadPlanningState(db(), item.release));
    for (const op of plan.ops.slice(0, 3)) await executeOp(op, { release: item.release, item, job: crashedJob, useTransactions: false });
    // The process dies here. On restart:
    const recovered = await recoverInterruptedJobs();
    expect(recovered).toEqual(expect.objectContaining({ jobs: 1, releases: 1 }));
    expect((await DatabaseRelease.findOne({ releaseId: release.releaseId })).status).toBe('interrupted');
    await expect(startApply({ releaseId: release.releaseId, actor: {} })).rejects.toThrow(/Use Resume/);
    const resumed = await startApply({ releaseId: release.releaseId, actor: {}, resume: true });
    const job = await waitForJob(resumed._id);
    expect(job.status).toBe('completed');
    expect(job.result.alreadyPresent + job.result.writesApplied).toBeGreaterThanOrEqual(plan.ops.filter((op) => op.step !== 'verify').length - 3);
    expect(await db().collection('products').countDocuments({ sku: 'FXH-N1' })).toBe(1);
    expect(await db().collection('categories').countDocuments({ path: 'beauty' })).toBe(1);
    expect((await DatabaseRelease.findOne({ releaseId: release.releaseId })).attempts).toBe(2);
  });

  test('no backup, no update: a failing backup volume stops the release before any write', async () => {
    const release = initialRelease();
    const blocker = path.join(root, 'not-a-folder');
    fs.writeFileSync(blocker, 'x');
    process.env.BACKUP_STORAGE_ROOT = blocker;
    const before = JSON.stringify(await db().collection('products').find({}).sort({ _id: 1 }).toArray());
    const job = await waitForJob((await startApply({ releaseId: release.releaseId, actor: {} }))._id);
    expect(job.status).toBe('failed');
    expect(job.steps.find((step) => step.key === 'backup').status).toBe('failed');
    expect(JSON.stringify(await db().collection('products').find({}).sort({ _id: 1 }).toArray())).toBe(before);
    expect((await DatabaseRelease.findOne({ releaseId: release.releaseId })).status).toBe('failed');
  });

  test('backup integrity: a corrupted or truncated backup file is detected', async () => {
    const sa = await createAdmin('super_admin');
    const started = await request(app).post('/api/admin/system/database/backups').set('Cookie', sa.cookie).set('x-fxh-database-action', '1').send({ password: sa.password }).expect(202);
    const job = await waitForJob(started.body.data.id);
    const backup = await DatabaseBackup.findById(job.result.backupId);
    await expect(verifyBackupRecord(backup)).resolves.toBeTruthy();
    const file = path.join(dirs.backups, backup.filename);
    fs.truncateSync(file, Math.floor(fs.statSync(file).size / 2));
    await expect(verifyBackupRecord(backup)).rejects.toThrow();
    // Authorized download requires a fresh confirmation and a single-use token.
    await request(app).get(`/api/admin/system/database/backups/${backup._id}/download?token=guess`).set('Cookie', sa.cookie).expect(403);
  });

  test('media: missing images keep a product as draft; an existing different file is never overwritten', async () => {
    fs.writeFileSync(path.join(dirs.media, 'products', 'clash.webp'), 'production-original');
    const docMissing = { _id: new ObjectId(), sku: 'FXH-M1', name: 'Missing', description: 'x', price: 1, category: 'Clothing', categoryKeys: ['clothing'], status: 'active', slug: 'm1', images: ['/media/products/not-there.webp'], image: '/media/products/not-there.webp', stock: 1 };
    const docClash = { _id: new ObjectId(), sku: 'FXH-M2', name: 'Clash', description: 'x', price: 1, category: 'Clothing', categoryKeys: ['clothing'], status: 'active', slug: 'm2', images: ['/media/products/clash.webp'], image: '/media/products/clash.webp', stock: 1 };
    const release = writeRelease('1.0.0-initial-catalog-sync', baseRelease({ operations: { categories: [], settings: [], counters: [], indexes: [], products: [{ sku: 'FXH-M1', mode: 'create', doc: plain(docMissing) }, { sku: 'FXH-M2', mode: 'create', doc: plain(docClash) }] } }), { 'clash.webp': Buffer.from('release-version') });
    const job = await waitForJob((await startApply({ releaseId: release.releaseId, actor: {} }))._id);
    expect(job.status).toBe('completed');
    expect((await db().collection('products').findOne({ sku: 'FXH-M1' })).status).toBe('draft');
    expect((await db().collection('products').findOne({ sku: 'FXH-M2' })).status).toBe('draft');
    expect(fs.readFileSync(path.join(dirs.media, 'products', 'clash.webp'), 'utf8')).toBe('production-original');
  });

  test('sold-out list: sets live stock to 0, records the adjustment, and never touches other items', async () => {
    const variantId = new ObjectId();
    const otherVariantId = new ObjectId();
    await db().collection('products').updateOne({ sku: 'FXH-A' }, { $set: { variants: [
      { _id: variantId, sku: 'FXH-A-RED', stock: 2, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK' },
      { _id: otherVariantId, sku: 'FXH-A-BLUE', stock: 4, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK' },
    ] } });
    const release = writeRelease('1.1.0-sold-out-update', baseRelease({
      releaseId: 'fxh-db-1.1.0-sold-out-update', version: '1.1.0', sequence: 2, type: 'INCREMENTAL_UPDATE', description: 'Sold out (test)',
      operations: { categories: [], products: [], settings: [], counters: [], indexes: [], soldOut: [
        { sku: 'FXH-B', product: true, variants: [] },
        { sku: 'FXH-A', product: false, variants: ['FXH-A-RED'] },
        { sku: 'FXH-J', product: true, variants: [] },
      ] },
    }));
    const item = getRelease(release.releaseId);
    expect(item.validation.valid).toBe(true);
    const plan = buildPlan(item.release, await loadPlanningState(db(), item.release));
    expect(plan.summary.soldOutChanges).toBe(4);
    for (const op of plan.ops.filter((entry) => entry.soldOut)) {
      expect(await executeOp(op, { release: item.release, item, job: { _id: new ObjectId() }, useTransactions: false })).toBe('applied');
    }
    const products = db().collection('products');
    expect(await products.findOne({ sku: 'FXH-B' })).toEqual(expect.objectContaining({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' }));
    const a = await products.findOne({ sku: 'FXH-A' });
    expect(a.stock).toBe(50);
    expect(a.variants.find((v) => v.sku === 'FXH-A-RED')).toEqual(expect.objectContaining({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' }));
    expect(a.variants.find((v) => v.sku === 'FXH-A-BLUE')).toEqual(expect.objectContaining({ stock: 4, availabilityStatus: 'IN_STOCK' }));
    expect(await products.findOne({ sku: 'FXH-J' })).toEqual(expect.objectContaining({ inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER' }));
    const txs = await db().collection('inventorytransactions').find({ referenceId: release.releaseId }).toArray();
    expect(txs.map((tx) => [String(tx.variantId || ''), tx.stockBefore, tx.stockAfter, tx.reason]).sort()).toEqual([
      ['', 8, 0, 'Marked sold out: database release 1.1.0'],
      [String(variantId), 2, 0, 'Marked sold out: database release 1.1.0'],
    ].sort());
    // Re-planning after apply finds nothing left to do: stock is never raised back.
    const again = buildPlan(item.release, await loadPlanningState(db(), item.release));
    expect(again.ops.filter((entry) => entry.soldOut)).toHaveLength(0);
  });

  test('stock count and SKU rename: full job, then rollback restores both', async () => {
    const { generateRelease } = require('../database/releaseGenerator');
    const { startRollback } = require('../database/rollbackManager');
    const variantId = new ObjectId();
    const products = db().collection('products');
    await products.updateOne({ sku: 'FXH-A' }, { $set: { variants: [{ _id: variantId, key: 'red', sku: 'FXH-A-RED', price: 1000, stock: 2, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK' }] } });
    // Local catalog: SKU renamed, stock counted, price changed, FXH-S unchanged.
    const local = mongoose.connection.client.db(`${TEST_DB}_local`);
    await local.dropDatabase();
    try {
      await local.collection('products').insertMany((await products.find({ sku: { $in: ['FXH-A', 'FXH-B'] } }).toArray()).map((doc) => (doc.sku === 'FXH-A'
        ? { ...doc, sku: 'FXH-SH-A', price: 900, stock: 51, variants: [{ ...doc.variants[0], sku: 'FXH-SH-A-RED', stock: 0, availabilityStatus: 'OUT_OF_STOCK' }] } : { ...doc, stock: 9 })));
      const options = { local, baseline: db(), type: 'incremental', version: '1.1.0', sequence: 2, dependencies: [], description: 'Count and rename (test)', localMediaDir: dirs.media, productionMediaDir: path.join(dirs.media, 'products'), baselineLabel: 'test' };
      await expect(generateRelease({ ...options, renameSkus: true, stockCountSkus: ['FXH-NOPE'] })).rejects.toThrow(/FXH-NOPE/);
      const { release } = await generateRelease({ ...options, renameSkus: true, stockCountSkus: ['FXH-SH-A'] });
      expect(release.operations.skuRenames).toEqual([{ sku: 'FXH-A', to: 'FXH-SH-A', variants: [{ from: 'FXH-A-RED', to: 'FXH-SH-A-RED' }] }]);
      expect(release.operations.stockCounts).toEqual([{ sku: 'FXH-A', changes: { stock: { from: 50, to: 51 } }, variants: [] }]);
      expect(release.operations.soldOut).toEqual([{ sku: 'FXH-A', product: false, variants: ['FXH-A-RED'] }]);
      release.operations.indexes = [];
      release.baseline.snapshotAt = new Date().toISOString();
      writeRelease('1.1.0-catalog-update', release);

      const before = await products.findOne({ sku: 'FXH-A' });
      const actor = { id: String(new ObjectId()), email: 'test@test.local' };
      const applied = await waitForJob((await startApply({ releaseId: release.releaseId, actor }))._id);
      expect(applied.error || '').toBe('');
      expect(applied.result.verification.problems).toEqual([]);
      const after = await products.findOne({ _id: before._id });
      expect(after).toMatchObject({ sku: 'FXH-SH-A', price: 900, stock: 51 });
      expect(after.variants[0]).toMatchObject({ sku: 'FXH-SH-A-RED', stock: 0, availabilityStatus: 'OUT_OF_STOCK' });
      expect((await products.findOne({ sku: 'FXH-B' })).stock).toBe(8); // not counted, not touched

      const rolledBack = await waitForJob((await startRollback({ actor }))._id);
      expect(rolledBack.result).toMatchObject({ conflicts: 0 });
      const restored = await products.findOne({ _id: before._id });
      expect({ ...restored, updatedAt: null }).toEqual({ ...before, updatedAt: null });
    } finally {
      await local.dropDatabase();
    }
  }, 60_000);

  test('a tampered release file is refused', async () => {
    const release = initialRelease();
    const file = path.join(dirs.releases, '1.0.0-initial-catalog-sync', 'release.json');
    const data = JSON.parse(fs.readFileSync(file, 'utf8'));
    data.operations.products[1].inventory.stock.to = 500;
    fs.writeFileSync(file, JSON.stringify(data));
    await expect(startApply({ releaseId: release.releaseId, actor: {} })).rejects.toThrow(/checksum/);
  });
});
