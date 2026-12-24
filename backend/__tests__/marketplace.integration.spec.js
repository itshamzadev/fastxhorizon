/**
 * Marketplace end-to-end tests against an isolated local MongoDB.
 *
 *   MARKETPLACE_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_marketplace_test npx jest marketplace.integration
 *
 * The suite refuses to run against any other database name. It drops only
 * that test database. No production data is touched.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const URI = process.env.MARKETPLACE_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_marketplace_test';
const run = URI ? describe : describe.skip;

// Environment before any module reads it (dotenv never overrides set keys).
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'fxh-marketplace-'));
Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'marketplace-test-secret', ADMIN_TOTP_ENCRYPTION_KEY: 'marketplace-test-totp', MARKETPLACE_DATA_ENCRYPTION_KEY: 'marketplace-test-data-key',
  SELLER_DOCUMENT_STORAGE_ROOT: path.join(root, 'private'), MEDIA_STORAGE_ROOT: path.join(root, 'media'),
  PINECONE_API_KEY: '', PINECONE_HOST: '', TIKTOK_EVENTS_API_ACCESS_TOKEN: '', TIKTOK_PIXEL_ID: '', META_CAPI_ENABLED: 'false', META_CAPI_ACCESS_TOKEN: '', FIREBASE_NOTIFICATIONS_ENABLED: 'false', MARKETPLACE_FORCE_DISABLED: '',
});

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const sharp = require('sharp');
const mongoose = require('mongoose');

const Admin = require('../models/admin');
const AdminSession = require('../models/adminSession');
const User = require('../models/user');
const Product = require('../models/product');
const Order = require('../models/order');
const Merchant = require('../models/merchant');
const SellerOrder = require('../models/sellerOrder');
const SellerApplication = require('../models/sellerApplication');
const LedgerEntry = require('../models/ledgerEntry');
const SellerDocument = require('../models/sellerDocument');
const PaymentConfiguration = require('../models/paymentConfiguration');
const MarketplaceSetting = require('../models/marketplaceSetting');
const { hashToken } = require('../middleware/adminAuth');
const settings = require('../services/marketplace/settings');
const officialStore = require('../services/marketplace/officialStore');
const publicSellers = require('../services/marketplace/publicSellers');
const money = require('../services/marketplace/money');

const db = () => mongoose.connection.db;
const ok = (res, status = 200) => { if (res.status !== status) throw new Error(`Expected ${status}, got ${res.status}: ${JSON.stringify(res.body).slice(0, 600)}`); return res; };

let app;
let adminCookie;
let limitedAdminCookie;
let categoryId;
let png;
let productImage;

function buildApp() {
  const a = express();
  a.use(express.json({ limit: '20mb' }));
  a.use('/api/products', require('../routes/products'));
  a.use('/api/checkout', require('../routes/checkout'));
  a.use('/api/chat', require('../routes/chat'));
  a.use('/api/marketplace', require('../routes/marketplace'));
  a.use('/api/seller', require('../routes/seller'));
  a.use('/api/admin/marketplace', require('../routes/marketplaceAdmin'));
  a.use('/api/admin', require('../routes/admin'));
  a.use('/api/payments', require('../routes/payments').publicRouter);
  a.use('/api/admin/payments', require('../routes/payments').adminRouter);
  a.use((error, req, res, next) => { console.error(error); res.status(500).json({ error: error.message }); }); // eslint-disable-line no-unused-vars
  return a;
}

async function adminSession(role, permissions = []) {
  const admin = await Admin.create({ name: `${role} admin`, email: `${role}-${crypto.randomUUID()}@fxh.test`, passwordHash: 'x', role, permissions });
  const token = crypto.randomBytes(24).toString('hex');
  await AdminSession.create({ tokenHash: hashToken(token), adminId: admin._id, state: 'authenticated', expiresAt: new Date(Date.now() + 3600_000) });
  return `fxh_admin_session=${token}`;
}

async function customer(email, { verified = true } = {}) {
  const user = await User.create({ name: email.split('@')[0], email, password: 'hashed', status: 'active', emailVerifiedAt: verified ? new Date() : null });
  return { user, token: jwt.sign({ user: { id: String(user._id) } }, process.env.JWT_SECRET) };
}

async function setFlags(flags) {
  await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: Object.fromEntries(Object.entries(flags).map(([k, v]) => [`flags.${k}`, v])) });
  settings.invalidate();
}

const ALL_ON = { marketplaceEnabled: true, sellerRegistrationEnabled: true, sellerProductPublishingEnabled: true, marketplaceCheckoutEnabled: true, sellerWithdrawalsEnabled: true, settlementProcessingEnabled: true, thirdPartyPaymentCollectionEnabled: true };
const address = { line1: '12 Mall Road', city: 'Lahore', district: 'Lahore', province: 'Punjab', postalCode: '54000' };

/** Runs the whole seller onboarding through the public API, then approves it as admin. */
async function onboardSeller({ email, sellerType = 'individual', storeName, salesTaxNumber = '', ntn = '1234567-8', approve = true }) {
  const { user, token } = await customer(email);
  const api = (method, url) => request(app)[method](url).set('x-auth-token', token);
  ok(await api('post', '/api/seller/application'), 201);
  ok(await api('put', '/api/seller/application/sections/seller-type').send({ sellerType }));
  const cnic = `35202${String(crypto.randomInt(1000000, 9999999))}1`;
  ok(await api('put', '/api/seller/application/sections/personal').send({ legalName: `${storeName} Owner`, cnic, mobile: '0300 1234567', dateOfBirth: '1990-01-01', address, eligibilityConfirmed: true }));
  const business = { category: 'Clothing', description: 'We sell quality unstitched fabric and garments.', ntn, unregisteredDeclared: !ntn, salesTaxNumber, address };
  if (['private_limited', 'single_member_company'].includes(sellerType)) Object.assign(business, { legalBusinessName: `${storeName} (Private) Limited`, registrationNumber: '0123456', incorporationDate: '2020-05-01' });
  else if (sellerType !== 'individual') business.legalBusinessName = `${storeName} Traders`;
  ok(await api('put', '/api/seller/application/sections/business').send(business));
  ok(await api('put', '/api/seller/application/sections/store').send({ name: storeName, description: 'A trusted local store on the marketplace.', contactEmail: email, contactPhone: '03001234567', operatingAddress: address }));
  const meta = ok(await api('get', '/api/seller/application')).body.data;
  for (const item of meta.documents.filter((d) => d.required)) {
    ok(await api('post', '/api/seller/application/documents').field('docType', item.key).attach('file', png, `${item.key}.png`), 201);
  }
  ok(await api('post', '/api/seller/application/bank').send({ bankName: 'Test Bank', accountHolderName: `${storeName} Owner`, accountNumber: '0123456789012', iban: 'PK36SCBL0000001123456702' }), 201);
  const policies = ok(await request(app).get('/api/marketplace/onboarding-meta')).body.data.policies.map((p) => p.key);
  ok(await api('post', '/api/seller/application/agreements').send({ accepted: policies }));
  const submitted = ok(await api('post', '/api/seller/application/submit')).body.data;
  if (!approve) return { user, token, api, applicationId: submitted.id };
  const adminApi = (method, url) => request(app)[method](url).set('Cookie', adminCookie);
  const full = ok(await adminApi('get', `/api/admin/marketplace/applications/${submitted.id}`)).body.data;
  for (const doc of full.documents) ok(await adminApi('post', `/api/admin/marketplace/documents/${doc.id}/review`).send({ decision: 'approve' }));
  ok(await adminApi('post', `/api/admin/marketplace/bank-accounts/${full.bankAccount.id}/decision`).send({ decision: 'verify' }));
  ok(await adminApi('post', `/api/admin/marketplace/applications/${submitted.id}/decision`).send({ action: 'approve' }));
  const merchant = await Merchant.findOne({ ownerUserId: user._id });
  return { user, token, api, merchant, applicationId: submitted.id };
}

async function sellerPublishedProduct(seller, { name, price, stock = 5 }) {
  const created = ok(await seller.api('post', '/api/seller/products').send({ name, description: 'A well made product with full details for buyers.', price, stock, images: [productImage], categoryId: String(categoryId) }), 201).body.data;
  ok(await seller.api('post', `/api/seller/products/${created.id}/submit`));
  ok(await request(app).post(`/api/admin/marketplace/products/${created.id}/decision`).set('Cookie', adminCookie).send({ action: 'approve' }));
  return Product.findById(created.id).lean();
}

async function checkout(token, items, extra = {}) {
  return request(app).post('/api/checkout/create-order').set('x-auth-token', token).send({ items, name: 'Buyer', email: 'buyer@fxh.test', phone: '03001112233', shippingAddress: '1 Test Street, Lahore', paymentMethod: 'cod', ...extra });
}

run('Marketplace (isolated database)', () => {
  beforeAll(async () => {
    if (new URL(URI).pathname.replace(/^\//, '') !== TEST_DB) throw new Error(`Refusing to run outside ${TEST_DB}.`);
    await mongoose.connect(URI);
    await db().dropDatabase();
    officialStore.resetCache();
    settings.invalidate();
    png = await sharp({ create: { width: 600, height: 600, channels: 3, background: '#cc3333' } }).png().toBuffer();
    categoryId = new mongoose.Types.ObjectId();
    await db().collection('categories').insertOne({ _id: categoryId, name: 'Clothing', slug: 'clothing', parentSlug: null, parentId: null, path: 'clothing', ancestors: [], level: 0, active: true });
    await PaymentConfiguration.create({ key: 'v1', ordersEnabled: true, codEnabled: true, manualEnabled: false, automaticEnabled: false, manualMethods: [] });
    app = buildApp();
    adminCookie = await adminSession('super_admin');
    limitedAdminCookie = await adminSession('admin', ['marketplace.read']);
  }, 60_000);

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) { await db().dropDatabase(); await mongoose.disconnect(); }
    fs.rmSync(root, { recursive: true, force: true });
  });

  // ------------------------------------------------------------ migration
  test('1-3 migration links existing products to the official store without changing them', async () => {
    const other = await db().collection('merchants').insertOne({ kind: 'third_party', slug: 'legacy-partner', name: 'Legacy', displayName: 'Legacy', status: 'active' });
    const docs = [
      { name: 'Lawn Suit', description: 'd', price: 4500, stock: 3, sku: 'FXH-T-1', slug: 'lawn-suit', image: '/media/products/a.webp', images: ['/media/products/a.webp'], status: 'active', category: 'Clothing', variants: [{ _id: new mongoose.Types.ObjectId(), key: 'red', sku: 'FXH-T-1-R', price: 4500, stock: 2, images: [] }] },
      { name: 'Ring', description: 'd', price: 1200, stock: 0, sku: 'FXH-T-2', slug: 'ring', image: '/media/products/b.webp', status: 'archived', category: 'Clothing' },
      { name: 'Partner item', description: 'd', price: 900, stock: 1, sku: 'FXH-T-3', slug: 'partner-item', image: '/media/products/c.webp', status: 'active', category: 'Clothing', merchantId: other.insertedId },
    ];
    await db().collection('products').insertMany(docs);
    const before = await db().collection('products').find({}).sort({ sku: 1 }).toArray();
    const script = path.join(__dirname, '..', 'scripts', 'marketplace', 'migrate-official-store.js');
    execFileSync(process.execPath, [script, `--uri=${URI}`, '--apply'], { env: { ...process.env }, stdio: 'pipe' });
    execFileSync(process.execPath, [script, `--uri=${URI}`, '--apply'], { env: { ...process.env }, stdio: 'pipe' }); // idempotent
    const official = await Merchant.findOne({ kind: 'official' }).lean();
    expect(official).toMatchObject({ slug: 'fastxhorizon', displayName: 'FASTXHORIZON Official Store', badge: 'official', status: 'active', protected: true, commissionBpsOverride: 0, ownerUserId: null });
    expect(await Merchant.countDocuments({ kind: 'official' })).toBe(1);
    const after = await db().collection('products').find({}).sort({ sku: 1 }).toArray();
    expect(after).toHaveLength(before.length);
    after.forEach((product, index) => {
      const { merchantId, ...rest } = product;
      const { merchantId: oldMerchant, ...restBefore } = before[index];
      expect(rest).toEqual(restBefore); // ids, SKU, slug, price, stock, images, variants untouched
      expect(String(merchantId)).toBe(String(oldMerchant || official._id)); // third-party link preserved
    });
    officialStore.resetCache();
    publicSellers.invalidate();
    await db().collection('products').deleteMany({});
    await db().collection('merchants').deleteOne({ _id: other.insertedId });
    settings.invalidate();
  }, 60_000);

  test('35 feature flags default to off: registration closed and the official store keeps selling', async () => {
    const flags = await settings.getFlags();
    expect(Object.values(flags).every((v) => v === false)).toBe(true);
    const { token } = await customer('closed@fxh.test');
    expect((await request(app).post('/api/seller/application').set('x-auth-token', token)).status).toBe(403);
    const product = await Product.create({ name: 'Official shawl', description: 'Official store product', price: 2500, stock: 4, image: '/media/products/x.webp', category: 'Clothing', status: 'active' });
    const official = await Merchant.findOne({ kind: 'official' }).lean();
    expect(String(product.merchantId)).toBe(String(official._id)); // 15: automatic official ownership
    const res = ok(await checkout(token, [{ productId: String(product._id), quantity: 1 }]), 201);
    const order = await Order.findOne({ orderNumber: res.body.orderNumber }).lean();
    expect(order.marketplace).toBeUndefined();
    expect(order.items[0]).toMatchObject({ merchantKind: 'official', commissionBps: 0, commissionMinor: 0, grossMinor: 250000 });
    expect(await SellerOrder.countDocuments({})).toBe(0);
  }, 30_000);

  test('15 admin-created products belong to the official store by default', async () => {
    const res = ok(await request(app).post('/api/admin/products').set('Cookie', adminCookie).send({ name: 'Admin dupatta', description: 'Admin created', category: 'Clothing', categoryId: String(categoryId), price: 1500, inventory: 2, status: 'active', image: '/media/products/y.webp' }), 201);
    const official = await Merchant.findOne({ kind: 'official' }).lean();
    expect((await Product.findById(res.body.data.id).lean()).merchantId.toString()).toBe(String(official._id));
  });

  // ------------------------------------------------------------ onboarding & verification
  describe('with marketplace features switched on', () => {
    let sellerA; let sellerB; let productA; let productB; let officialProduct;

    beforeAll(async () => {
      await setFlags(ALL_ON);
      await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: { settlementHoldDays: 0 } });
      settings.invalidate();
      const { token } = await customer('imgowner@fxh.test');
      void token;
    });

    test('8, 10 individual seller: no corporate documents, conditional sales-tax document', async () => {
      const meta = ok(await request(app).get('/api/marketplace/onboarding-meta')).body.data;
      const individual = meta.sellerTypes.find((t) => t.key === 'individual').documents.map((d) => d.key);
      expect(individual).not.toContain('incorporation_certificate');
      expect(individual).not.toContain('company_ntn_certificate');
      const pending = await onboardSeller({ email: 'gst@fxh.test', storeName: 'Sales Tax Shop', salesTaxNumber: '3277876111111', approve: false });
      const app1 = ok(await pending.api('get', '/api/seller/application')).body.data;
      expect(app1.documents.find((d) => d.key === 'sales_tax_registration')).toMatchObject({ required: true, satisfied: true });
      expect(app1.status).toBe('submitted');
      expect(app1.personal.cnicEncrypted).toBeUndefined();
    }, 60_000);

    test('unregistered shopkeeper sells without an NTN but must declare it and send photos', async () => {
      const seller = await onboardSeller({ email: 'dukaan@fxh.test', sellerType: 'local_shopkeeper', storeName: 'Mingora Cloth House', ntn: '' });
      expect(seller.merchant).toMatchObject({ status: 'active', badge: 'verified_seller' });
      const saved = ok(await seller.api('get', '/api/seller/application')).body.data;
      expect(saved.business).toMatchObject({ ntn: '', unregisteredDeclared: true });
      expect(saved.documents.filter((d) => d.required).map((d) => d.key).sort()).toEqual(['address_evidence', 'applicant_photo', 'cnic_back', 'cnic_front', 'shop_photo']);
    }, 60_000);

    test('NTN: declaration for unregistered sellers, always required for registered ones', async () => {
      const { token } = await customer('ntn-rules@fxh.test');
      const api = (m, u) => request(app)[m](u).set('x-auth-token', token);
      const type = (sellerType) => api('put', '/api/seller/application/sections/seller-type').send({ sellerType });
      const save = (extra) => api('put', '/api/seller/application/sections/business').send({ category: 'Clothing', description: 'We sell quality unstitched fabric and garments.', legalBusinessName: 'Swat Traders', address, ...extra });
      const fbrRequired = (response) => ok(response).body.data.documents.find((d) => d.key === 'fbr_registration').required;
      ok(await api('post', '/api/seller/application'), 201);
      ok(await type('local_shopkeeper'));
      expect((await save({})).body.fields).toHaveProperty('unregisteredDeclared');
      expect((await save({ unregisteredDeclared: true, salesTaxNumber: '3277876111111' })).body.fields).toHaveProperty('ntn');
      expect(fbrRequired(await save({ unregisteredDeclared: true }))).toBe(false);
      expect(fbrRequired(await save({ ntn: '1234567-8', unregisteredDeclared: true }))).toBe(true);
      ok(await save({ unregisteredDeclared: true }));
      // The declaration does not carry over to a registered business.
      ok(await type('sole_proprietorship'));
      expect((await save({ unregisteredDeclared: true })).body.fields).toHaveProperty('ntn');
      const submit = await api('post', '/api/seller/application/submit');
      expect(submit.status).toBe(400);
      // Business details can be added later; they are not needed to create the account.
      expect(JSON.stringify(submit.body)).not.toContain('Complete your business information.');
      const stillNeeded = ok(await api('get', '/api/seller/application')).body.data.stillNeeded.join(' ');
      expect(stillNeeded).toContain('Complete your business information.');
      expect(stillNeeded).not.toMatch(/bank/i);
    }, 30_000);

    test('9 registered company requires incorporation documents', async () => {
      const meta = ok(await request(app).get('/api/marketplace/onboarding-meta')).body.data;
      const company = meta.sellerTypes.find((t) => t.key === 'private_limited').documents.filter((d) => d.required).map((d) => d.key);
      expect(company).toEqual(expect.arrayContaining(['incorporation_certificate', 'company_ntn_certificate', 'representative_cnic_front', 'authorization_letter']));
      expect(company).not.toContain('bank_ownership'); // only goes with the bank account
      sellerB = await onboardSeller({ email: 'company@fxh.test', sellerType: 'private_limited', storeName: 'Corporate Textiles' });
      expect(sellerB.merchant).toMatchObject({ status: 'active', badge: 'verified_business', kind: 'third_party' });
    }, 60_000);

    test('validation: invalid CNIC, under-age applicant and impersonating store names are refused', async () => {
      const { token } = await customer('bad@fxh.test');
      const api = (m, u) => request(app)[m](u).set('x-auth-token', token);
      ok(await api('post', '/api/seller/application'), 201);
      ok(await api('put', '/api/seller/application/sections/seller-type').send({ sellerType: 'home_business' }));
      const personal = await api('put', '/api/seller/application/sections/personal').send({ legalName: 'Young Person', cnic: '123', mobile: '12345', dateOfBirth: '2015-01-01', address, eligibilityConfirmed: true });
      expect(personal.status).toBe(400);
      expect(Object.keys(personal.body.fields)).toEqual(expect.arrayContaining(['cnic', 'mobile', 'dateOfBirth']));
      const store = await api('put', '/api/seller/application/sections/store').send({ name: 'FastX Horizon Official', slug: 'fastxhorizon', description: 'Trying to impersonate the platform.', contactEmail: 'bad@fxh.test', contactPhone: '03001234567', operatingAddress: address });
      expect(store.status).toBe(400);
      expect(store.body.fields).toHaveProperty('name');
      expect(await api('post', '/api/seller/application/submit').then((r) => r.status)).toBe(400);
    }, 30_000);

    test('the account comes first: details are added later, and nothing can be listed before everything is verified', async () => {
      const { user, token } = await customer('later@fxh.test');
      const api = (m, u) => request(app)[m](u).set('x-auth-token', token);
      const adminApi = (m, u) => request(app)[m](u).set('Cookie', adminCookie);
      ok(await api('post', '/api/seller/application'), 201);
      ok(await api('put', '/api/seller/application/sections/seller-type').send({ sellerType: 'individual' }));
      ok(await api('put', '/api/seller/application/sections/personal').send({ legalName: 'Later Owner', cnic: '3520211111111', mobile: '03001234567', dateOfBirth: '1990-01-01', address, eligibilityConfirmed: true }));
      expect((await api('post', '/api/seller/application/submit')).status).toBe(400); // agreements first
      const policies = ok(await request(app).get('/api/marketplace/onboarding-meta')).body.data.policies;
      expect(policies).toHaveLength(9);
      policies.forEach((policy) => { expect(policy.version).toBe('1.0'); expect(policy.body).not.toMatch(/DRAFT|court|lawyer/i); });
      ok(await api('post', '/api/seller/application/agreements').send({ accepted: policies.map((p) => p.key) }));
      const sent = ok(await api('post', '/api/seller/application/submit')).body.data;
      expect(sent).toMatchObject({ status: 'submitted', editable: false, canAdd: true });
      expect(sent.stillNeeded.length).toBeGreaterThan(1);
      expect((await api('post', '/api/seller/products').send({ name: 'Too early', description: 'Should not be possible yet.', price: 100, stock: 1, images: [productImage] })).status).toBe(403);
      const approve = () => adminApi('post', `/api/admin/marketplace/applications/${sent.id}/decision`).send({ action: 'approve' });
      expect([(await approve()).status, (await approve()).body.code]).toEqual([409, 'incomplete']);
      // Identity cannot change any more, the missing parts can still be added.
      expect((await api('put', '/api/seller/application/sections/personal').send({ legalName: 'Someone Else' })).status).toBe(409);
      ok(await api('put', '/api/seller/application/sections/business').send({ category: 'Clothing', description: 'We sell quality unstitched fabric and garments.', ntn: '', unregisteredDeclared: true, address }));
      const shown = ok(await api('put', '/api/seller/application/sections/store').send({ name: 'Later Store', description: 'A trusted local store on the marketplace.', contactEmail: 'later@fxh.test', contactPhone: '03001234567', operatingAddress: address })).body.data;
      for (const item of shown.documents.filter((d) => d.required)) ok(await api('post', '/api/seller/application/documents').field('docType', item.key).attach('file', png, `${item.key}.png`), 201);
      const full = ok(await adminApi('get', `/api/admin/marketplace/applications/${sent.id}`)).body.data;
      expect(full.stillNeeded).toEqual([]);
      for (const doc of full.documents) ok(await adminApi('post', `/api/admin/marketplace/documents/${doc.id}/review`).send({ decision: 'approve' }));
      expect((await api('post', '/api/seller/application/documents').field('docType', full.documents[0].docType).attach('file', png, 'swap.png')).status).toBe(409);
      ok(await approve()); // no bank account yet
      expect(await Merchant.findOne({ ownerUserId: user._id }).lean()).toMatchObject({ status: 'active' });
      // Listing is open now: only the missing photo is refused.
      expect((await api('post', '/api/seller/products').send({ name: 'Now allowed', description: 'A well made product with full details for buyers.', price: 100, stock: 1, images: [], categoryId: String(categoryId) })).body.fields).toEqual({ images: 'Add at least one product photo.' });
      expect((await api('post', '/api/seller/withdrawals').send({ amount: 1000, idempotencyKey: 'wd-no-bank-1' })).status).toBeGreaterThanOrEqual(400);
    }, 60_000);

    test('11 rejecting one document does not change other approved documents; 12 approval needs all documents', async () => {
      const pending = await onboardSeller({ email: 'docs@fxh.test', storeName: 'Docs Store', approve: false });
      const adminApi = (m, u) => request(app)[m](u).set('Cookie', adminCookie);
      const full = ok(await adminApi('get', `/api/admin/marketplace/applications/${pending.applicationId}`)).body.data;
      const [first, second] = full.documents;
      ok(await adminApi('post', `/api/admin/marketplace/documents/${first.id}/review`).send({ decision: 'approve' }));
      ok(await adminApi('post', `/api/admin/marketplace/documents/${second.id}/review`).send({ decision: 'reject', note: 'The photo is blurred.' }));
      expect((await SellerDocument.findById(first.id).lean()).status).toBe('approved');
      expect((await SellerDocument.findById(second.id).lean()).status).toBe('rejected');
      const approve = await adminApi('post', `/api/admin/marketplace/applications/${pending.applicationId}/decision`).send({ action: 'approve' });
      expect(approve.status).toBe(409);
      ok(await adminApi('post', `/api/admin/marketplace/applications/${pending.applicationId}/decision`).send({ action: 'request_documents', publicNote: 'Please upload a clear CNIC back photo.' }));
      // Re-upload: only the rejected document is replaced.
      ok(await pending.api('post', '/api/seller/application/documents').field('docType', second.docType).attach('file', png, 'again.png'), 201);
      expect((await SellerDocument.findById(first.id).lean()).status).toBe('approved');
      expect((await SellerDocument.findById(second.id).lean()).status).toBe('superseded');
      ok(await pending.api('post', '/api/seller/application/submit'));
      expect(ok(await pending.api('get', '/api/seller/application')).body.data.status).toBe('resubmitted');
    }, 60_000);

    test('12 individual seller activation gives the Verified Seller badge', async () => {
      sellerA = await onboardSeller({ email: 'seller-a@fxh.test', storeName: 'Lahore Fabrics' });
      expect(sellerA.merchant).toMatchObject({ status: 'active', badge: 'verified_seller', slug: 'lahore-fabrics' });
      const store = ok(await request(app).get('/api/marketplace/stores/lahore-fabrics')).body.data;
      expect(store).not.toHaveProperty('contactEmail');
      expect(JSON.stringify(store)).not.toMatch(/35202|PK36|0123456789012/);
    }, 60_000);

    test('Super Admin opens a store directly for an existing customer', async () => {
      const create = (body, cookie = adminCookie) => request(app).post('/api/admin/marketplace/merchants').set('Cookie', cookie).send(body);
      const { user, token } = await customer('home-seller@fxh.test');
      const body = { email: ' Home-Seller@fxh.test ', storeName: 'AM Test Clothes', sellerType: 'home_business', verified: true };
      expect((await create(body, limitedAdminCookie)).status).toBe(403);
      expect((await create({ ...body, email: 'nobody@fxh.test' })).status).toBe(404);
      expect((await create({ ...body, storeName: 'FASTXHORIZON Official' })).status).toBe(400);
      expect((await create({ ...body, storeName: 'Lahore Fabrics' })).status).toBe(409);
      expect((await create({ ...body, sellerType: 'private_limited' })).status).toBe(400);
      expect(await Merchant.countDocuments({ ownerUserId: user._id })).toBe(0);
      const made = ok(await create(body), 201).body.data;
      expect(made).toMatchObject({ slug: 'am-test-clothes', status: 'active', badge: 'verified_seller', sellerType: 'home_business' });
      expect((await create(body)).status).toBe(409);
      const me = ok(await request(app).get('/api/seller/me').set('x-auth-token', token)).body.data;
      expect(me.merchant).toMatchObject({ slug: 'am-test-clothes' });
      ok(await request(app).get('/api/marketplace/stores/am-test-clothes'));
      // The settings form submits every field; a new store has no phone or addresses yet.
      const blank = { line1: '', line2: '', city: '', district: '', province: '', postalCode: '' };
      const settingsForm = { description: 'Hand-stitched clothes made at home.', logo: '', banner: '', contactEmail: 'home-seller@fxh.test', contactPhone: '', returnAddress: blank, pickupAddress: blank, policies: { returns: '', shipping: '' } };
      const saveStore = (body) => request(app).patch('/api/seller/store').set('x-auth-token', token).send(body);
      expect(ok(await saveStore(settingsForm)).body.data.description).toBe(settingsForm.description);
      expect((await saveStore({ ...settingsForm, returnAddress: { ...blank, line1: 'House 1' } })).body.fields).toHaveProperty('returnAddress');
      expect((await saveStore({ ...settingsForm, contactPhone: '123' })).body.fields).toHaveProperty('contactPhone');
      expect((await saveStore({ ...settingsForm, description: '' })).body.fields).toHaveProperty('description');
      ok(await request(app).get(`/api/admin/marketplace/applications/${made.applicationId}`).set('Cookie', adminCookie));
      const listed = ok(await request(app).get('/api/admin/customers?search=home-seller').set('Cookie', adminCookie)).body.data;
      expect(listed[0]).toMatchObject({ email: 'home-seller@fxh.test', storeId: made.id });
      for (const badge of [null, 'verified_seller']) {
        expect(ok(await request(app).patch(`/api/admin/marketplace/merchants/${made.id}`).set('Cookie', adminCookie).send({ badge })).body.data.badge).toBe(badge);
      }
      // Renaming must not create two stores with the same name.
      const rename = (displayName) => request(app).patch(`/api/admin/marketplace/merchants/${made.id}`).set('Cookie', adminCookie).send({ displayName });
      expect((await rename('lahore  FABRICS')).status).toBe(409);
      expect((await rename('--')).status).toBe(400);
      expect(ok(await rename('AM Test Clothes')).body.data.displayName).toBe('AM Test Clothes');
      // A customer who already started an application keeps what they entered.
      const drafted = await customer('drafted-seller@fxh.test');
      await SellerApplication.create({ userId: drafted.user._id, status: 'draft', store: { description: 'Handmade shawls from Swat valley.', contactPhone: '+923001234567' } });
      const fromDraft = ok(await create({ email: 'drafted-seller@fxh.test', storeName: 'Swat Shawls', sellerType: 'individual' }), 201).body.data;
      expect(fromDraft).toMatchObject({ description: 'Handmade shawls from Swat valley.', contactPhone: '+923001234567' });
      // Payout account can still be added later; it stays unverified until reviewed.
      ok(await request(app).post('/api/seller/bank-accounts').set('x-auth-token', token).field('bankName', 'Test Bank').field('accountHolderName', 'Home Seller').field('accountNumber', '0123456789012').field('iban', 'PK36SCBL0000001123456702').attach('file', png, 'proof.png'), 201);
    }, 30_000);

    test('13, 14 seller product goes through review before it is public', async () => {
      const created = ok(await sellerA.api('post', '/api/seller/products').send({ name: 'Embroidered Lawn', description: 'Three piece embroidered lawn suit with chiffon dupatta.', price: 1000, stock: 5, images: [productImage = ok(await sellerA.api('post', '/api/seller/images').attach('file', png, 'p.png'), 201).body.data.url], categoryId: String(categoryId), status: 'active', merchantId: String(sellerB.merchant._id), featured: true }), 201).body.data;
      const stored = await Product.findById(created.id).lean();
      expect(String(stored.merchantId)).toBe(String(sellerA.merchant._id)); // mass assignment ignored
      expect(stored).toMatchObject({ status: 'draft', approvalStatus: 'draft', featured: false });
      expect(stored.sku).toMatch(/^FXH-MP-\d{6}$/);
      expect((await request(app).get(`/api/products/${created.id}`)).status).toBe(404);
      ok(await sellerA.api('post', `/api/seller/products/${created.id}/submit`));
      expect((await request(app).get(`/api/products/${created.id}`)).status).toBe(404);
      ok(await request(app).post(`/api/admin/marketplace/products/${created.id}/decision`).set('Cookie', adminCookie).send({ action: 'approve' }));
      publicSellers.invalidate();
      const pub = ok(await request(app).get(`/api/products/${created.id}`)).body;
      expect(pub.seller).toMatchObject({ slug: 'lahore-fabrics', badge: 'verified_seller', official: false });
      productA = await Product.findById(created.id).lean();
    }, 30_000);

    test('11 approved product edits wait for review and the live content stays', async () => {
      ok(await sellerA.api('patch', `/api/seller/products/${productA._id}`).send({ name: 'Embroidered Lawn — New Name', stock: 6 }));
      const live = await Product.findById(productA._id).select('+pendingRevision').lean();
      expect(live.name).toBe('Embroidered Lawn');
      expect(live.stock).toBe(6);
      expect(live.pendingRevision.fields.name).toBe('Embroidered Lawn — New Name');
      ok(await request(app).post(`/api/admin/marketplace/products/${productA._id}/decision`).set('Cookie', adminCookie).send({ action: 'approve_revision' }));
      expect((await Product.findById(productA._id).lean()).name).toBe('Embroidered Lawn — New Name');
      ok(await sellerA.api('patch', `/api/seller/products/${productA._id}/inventory`).send({ stock: 5 }));
      // The seller UI edits `stock`; the API must return it so a later save does not reset it to 0.
      const shown = ok(await sellerA.api('get', `/api/seller/products/${productA._id}`)).body.data;
      expect(shown.stock).toBe(5);
      const listed = ok(await sellerA.api('get', '/api/seller/products')).body.data.find((row) => String(row.id || row._id) === String(productA._id));
      expect(listed.stock).toBe(5);
    });

    test('only real changes to a live product wait for review; blank numbers are refused', async () => {
      // Created with the same fields as the seller product form, then published.
      const physicalConfiguration = { weight: null, weightUnit: 'g', condition: 'new', warranty: '', shippingInfo: '', returnEligible: true };
      const made = ok(await sellerA.api('post', '/api/seller/products').send({ name: 'Form Kurta', description: 'A plain cotton kurta in three sizes.', shortDescription: '', brand: '', sellerSku: '', categoryId: String(categoryId), price: 1500, compareAtPrice: null, stock: 3, images: [productImage], tags: ['kurta'], productType: 'PHYSICAL', physicalConfiguration }), 201).body.data;
      ok(await sellerA.api('post', `/api/seller/products/${made.id}/submit`));
      ok(await request(app).post(`/api/admin/marketplace/products/${made.id}/decision`).set('Cookie', adminCookie).send({ action: 'approve' }));
      const url = `/api/seller/products/${made.id}`;
      const save = (body) => sellerA.api('patch', url).send(body);
      const read = async () => ok(await sellerA.api('get', url)).body.data;
      const before = await read();
      expect(before.hasPendingRevision).toBe(false);
      // What the editor submits: the whole form, with only the stock changed.
      const form = (p) => ({ name: p.name, description: p.description, shortDescription: p.shortDescription || '', brand: p.brand || '', sellerSku: p.sellerSku, categoryId: p.categoryId, price: p.price, compareAtPrice: p.compareAtPrice, stock: p.stock, images: p.images, tags: p.tags, productType: 'PHYSICAL', physicalConfiguration: { ...physicalConfiguration, ...p.physicalConfiguration } });
      const stockOnly = ok(await save({ ...form(before), stock: before.stock + 1 })).body;
      expect(stockOnly.revisionPending).toBe(false);
      expect(stockOnly.data).toMatchObject({ stock: before.stock + 1, hasPendingRevision: false });
      expect(ok(await save({ name: 'Changed name' })).body.data.pendingRevision.fields).toEqual(['name']);
      expect(ok(await sellerA.api('get', '/api/seller/products?status=in_review')).body.data.map((p) => p.id)).toContain(made.id);
      expect(ok(await save({ name: before.name })).body.data.hasPendingRevision).toBe(false);
      for (const stock of [null, '', 'abc']) {
        expect((await save({ stock })).status).toBe(400);
        expect((await sellerA.api('patch', `${url}/inventory`).send({ stock })).status).toBe(400);
      }
      expect((await save({ physicalConfiguration: { ...physicalConfiguration, weight: '500g' } })).body.fields).toHaveProperty('weight');
      expect((await save({ compareAtPrice: 'abc' })).body.fields).toHaveProperty('compareAtPrice');
      ok(await save({ price: '19.99', stock: '3' }));
      expect((await save({ price: 19.999 })).status).toBe(400);
      ok(await save({ price: before.price, stock: before.stock }));
      expect(await read()).toMatchObject({ name: before.name, price: before.price, stock: before.stock, hasPendingRevision: false });
      ok(await sellerA.api('post', `${url}/archive`));
    });

    test('29 seller data isolation (products, orders, documents)', async () => {
      expect((await sellerB.api('get', `/api/seller/products/${productA._id}`)).status).toBe(404);
      expect((await sellerB.api('patch', `/api/seller/products/${productA._id}`).send({ price: 1 })).status).toBe(404);
      const docA = await SellerDocument.findOne({ userId: sellerA.user._id }).lean();
      expect((await sellerB.api('get', `/api/seller/documents/${docA._id}/file`)).status).toBe(404);
      expect((await sellerA.api('get', `/api/seller/documents/${docA._id}/file`)).status).toBe(200);
    });

    test('30 documents need an authorised admin; access is audited', async () => {
      const docA = await SellerDocument.findOne({ userId: sellerA.user._id }).lean();
      expect((await request(app).get(`/api/admin/marketplace/documents/${docA._id}/file`).set('Cookie', limitedAdminCookie)).status).toBe(403);
      expect((await request(app).get(`/api/admin/marketplace/documents/${docA._id}/file`)).status).toBe(401);
      ok(await request(app).get(`/api/admin/marketplace/documents/${docA._id}/file`).set('Cookie', adminCookie));
      expect(await db().collection('marketplaceaudits').countDocuments({ action: 'seller_document_viewed', targetId: String(docA._id) })).toBe(1);
    });

    test('16-19 multi-vendor cart: one order, split per seller, 0 % official and 10 % third-party commission', async () => {
      productB = await sellerPublishedProduct(sellerB, { name: 'Corporate Cotton Shirt', price: 2500, stock: 4 });
      // Approval is enough: the old checkout switches no longer block an order.
      await setFlags({ ...ALL_ON, marketplaceCheckoutEnabled: false, thirdPartyPaymentCollectionEnabled: false });
      officialProduct = await Product.create({ name: 'Official Chiffon', description: 'Official', price: 3000, stock: 10, image: '/media/products/z.webp', category: 'Clothing', status: 'active' });
      const { token } = await customer('buyer1@fxh.test');
      const quote = ok(await request(app).post('/api/checkout/quote').send({ items: [{ productId: String(productA._id), quantity: 2 }, { productId: String(productB._id), quantity: 1 }, { productId: String(officialProduct._id), quantity: 1 }] })).body.data;
      expect(quote).toMatchObject({ subtotal: 2000 + 2500 + 3000, shipping: null, tax: 150, total: 7650 }); // delivery is added once a payment method is chosen
      expect(quote.sellers.map((s) => s.slug).sort()).toEqual(['corporate-textiles', 'lahore-fabrics']);
      const res = ok(await checkout(token, [{ productId: String(productA._id), quantity: 2, price: 1 }, { productId: String(productB._id), quantity: 1 }, { productId: String(officialProduct._id), quantity: 1 }]), 201);
      const order = await Order.findOne({ orderNumber: res.body.orderNumber }).lean();
      expect(order.marketplace).toBe(true);
      expect(order).toMatchObject({ subtotal: 7500, shippingFee: 500, taxAmount: 150, total: 8150 }); // COD delivery + 2 % tax; server prices, client "price" ignored
      const subs = await SellerOrder.find({ parentOrderId: order._id }).sort({ subOrderNumber: 1 }).lean();
      expect(subs.map((s) => s.subOrderNumber)).toEqual([`${order.orderNumber}-1`, `${order.orderNumber}-2`, `${order.orderNumber}-3`]);
      expect(subs[0]).toMatchObject({ merchantKind: 'official', commissionMinor: 0, itemsGrossMinor: 300000 });
      const a = subs.find((s) => String(s.merchantId) === String(sellerA.merchant._id));
      const b = subs.find((s) => String(s.merchantId) === String(sellerB.merchant._id));
      expect(a).toMatchObject({ itemsGrossMinor: 200000, commissionMinor: 20000, sellerNetMinor: 180000, status: 'confirmed' });
      expect(b).toMatchObject({ itemsGrossMinor: 250000, commissionMinor: 25000, sellerNetMinor: 225000 });
      expect(a.lines[0]).toMatchObject({ commissionBps: 1000, stockReserved: true });
      expect(a.shipTo.address).toContain('Lahore');
      await setFlags(ALL_ON);
    }, 60_000);

    test('COD checkout needs an account; a PKR 1,000 seller sale gives PKR 100 commission and PKR 900 to the seller', async () => {
      const thousand = await sellerPublishedProduct(sellerA, { name: 'Account Test Kurta', price: 1000, stock: 3 });
      const { user, token } = await customer('buyer-account@fxh.test');
      const key = `account-${crypto.randomUUID()}`;
      const body = { items: [{ productId: String(thousand._id), quantity: 1 }], name: 'Account Buyer', email: 'buyer-account@fxh.test', phone: '03004445566', shippingAddress: '9 Test Road, Karachi', paymentMethod: 'cod', idempotencyKey: key };
      const refused = await request(app).post('/api/checkout/create-order').send(body);
      expect([refused.status, refused.body.code]).toEqual([401, 'sign_in_required']);
      expect((await Product.findById(thousand._id).lean()).stock).toBe(3);
      const res = ok(await request(app).post('/api/checkout/create-order').set('x-auth-token', token).send(body), 201);
      expect(res.body).toMatchObject({ subtotal: 1000, shipping: 500, tax: 20, total: 1520 });
      const order = await Order.findOne({ orderNumber: res.body.orderNumber }).lean();
      expect(order).toMatchObject({ userId: user._id, paymentMethod: 'cod', paymentStatus: 'pending' });
      const sub = await SellerOrder.findOne({ parentOrderId: order._id }).lean();
      expect(sub).toMatchObject({ merchantKind: 'third_party', itemsGrossMinor: 100000, commissionMinor: 10000, sellerNetMinor: 90000, paymentVerified: false });
      expect((await Product.findById(thousand._id).lean()).stock).toBe(2);
      // A retry with the same key returns the same order and reserves nothing more.
      const again = ok(await request(app).post('/api/checkout/create-order').set('x-auth-token', token).send(body), 200);
      expect(again.body.orderNumber).toBe(res.body.orderNumber);
      expect((await Product.findById(thousand._id).lean()).stock).toBe(2);
      expect(await SellerOrder.countDocuments({ parentOrderId: order._id })).toBe(1);
      // An expired sign-in is refused.
      expect((await request(app).post('/api/checkout/create-order').set('x-auth-token', 'expired').send({ ...body, idempotencyKey: `x-${key}` })).status).toBe(401);
    }, 60_000);

    test('manual payment: transaction ID and sender name required, receipt optional, pending until an admin verifies, 10% commission', async () => {
      const PaymentSubmission = require('../models/paymentSubmission');
      await PaymentSubmission.createIndexes(); // unique transaction reference
      const adminApi = (m, u) => request(app)[m](u).set('Cookie', adminCookie);
      const mp = require('../services/manualPayments');
      // Stored the OLD way (receipt required, sender optional), as on live
      // methods saved before this change: the server rule must still apply.
      const oldFields = [
        { id: 'transactionId', label: 'Transaction ID / reference', type: 'text', required: true, order: 0, enabled: true },
        { id: 'paymentScreenshot', label: 'Payment receipt', type: 'file', required: true, order: 1, enabled: true, acceptedMimeTypes: [...mp.EVIDENCE_MIMES], maxFileSizeBytes: 5242880 },
        { id: 'senderName', label: 'Sender account name', type: 'text', required: false, order: 2, enabled: true },
      ];
      const account = { accountTitle: 'FASTXHORIZON', channel: 'MANUAL_TRANSFER', enabled: true, detailsVerified: true, version: 1 };
      const methods = [
        { ...account, key: 'jazzcash', name: 'JazzCash', provider: 'jazzcash', mobileNumber: '03001234567', accountType: 'BUSINESS_WALLET', order: 0, fields: oldFields },
        { ...account, key: 'easypaisa', name: 'Easypaisa', provider: 'easypaisa', mobileNumber: '03001234568', accountType: 'BUSINESS_WALLET', order: 1, fields: oldFields.filter((field) => field.id !== 'senderName') },
        { ...account, key: 'ubl-bank', name: 'UBL Bank Transfer', provider: 'ubl', accountNumber: '0123456789012', accountType: 'CORPORATE_BANK', order: 2, fields: mp.defaultProofFields() },
      ];
      await PaymentConfiguration.updateOne({ key: 'v1' }, { $set: { manualEnabled: true, codEnabled: true, manualMethods: methods } });
      const product = await sellerPublishedProduct(sellerA, { name: 'Manual Pay Kurta', price: 1000, stock: 10 });
      const { token } = await customer('buyer-manual@fxh.test');
      const receipt = [{ fieldId: 'paymentScreenshot', name: 'r.png', mimeType: 'image/png', data: `data:image/png;base64,${png.toString('base64')}` }];
      const place = (methodKey, paymentValues, paymentEvidence) => request(app).post('/api/checkout/create-order').set('x-auth-token', token).send({
        items: [{ productId: String(product._id), quantity: 1 }], name: 'Manual Buyer', email: 'buyer-manual@fxh.test', phone: '03004445577', shippingAddress: '9 Test Road, Karachi',
        paymentMethod: 'manual', methodKey, paymentValues, ...(paymentEvidence === undefined ? {} : { paymentEvidence }), idempotencyKey: `manual-${crypto.randomUUID()}`,
      });
      try {
        // Checkout shows every method with the same rule.
        const shown = ok(await request(app).get('/api/payments/config')).body.data.manual.methods;
        expect(shown.map((m) => m.key)).toEqual(['jazzcash', 'easypaisa', 'ubl-bank']);
        for (const m of shown) expect(Object.fromEntries(m.fields.map((field) => [field.id, field.required]))).toEqual({ transactionId: true, paymentScreenshot: false, senderName: true });

        // 1. Without a receipt (no paymentEvidence at all): accepted, pending.
        const stockBefore = (await Product.findById(product._id).lean()).stock;
        const noReceipt = ok(await place('jazzcash', { transactionId: 'TIDMAN0001', senderName: 'Ali Khan' }), 201).body;
        expect(noReceipt).toMatchObject({ paymentStatus: 'pending', paymentLifecycle: 'PENDING_PAYMENT_VERIFICATION', subtotal: 1000, shipping: 300, tax: 20, total: 1320 });
        const order = await Order.findOne({ orderNumber: noReceipt.orderNumber }).lean();
        expect(order).toMatchObject({ paymentMethod: 'manual', paymentStatus: 'pending' });
        const submission = await PaymentSubmission.findById(order.paymentSubmissionId).lean();
        expect(submission).toMatchObject({ state: 'PENDING_VERIFICATION', values: { transactionId: 'TIDMAN0001', senderName: 'Ali Khan' }, evidence: [] });
        expect((await Product.findById(product._id).lean()).stock).toBe(stockBefore - 1);
        // 10% commission on the seller line: Rs 1,000 -> Rs 100 commission, Rs 900 to the seller.
        const sub = await SellerOrder.findOne({ parentOrderId: order._id }).lean();
        expect(sub).toMatchObject({ merchantKind: 'third_party', itemsGrossMinor: 100000, commissionMinor: 10000, sellerNetMinor: 90000, paymentVerified: false });
        expect(sub.lines[0]).toMatchObject({ commissionBps: 1000 });
        // An empty receipt list works the same, on a method saved without a sender field and on a bank method.
        ok(await place('easypaisa', { transactionId: 'TIDMAN0002', senderName: 'Sara Ahmed' }, []), 201);

        // 2. With a receipt: accepted, receipt stored.
        const withReceipt = ok(await place('ubl-bank', { transactionId: 'TIDMAN0003', senderName: 'Bilal Raza' }, receipt), 201).body;
        const withReceiptOrder = await Order.findOne({ orderNumber: withReceipt.orderNumber }).lean();
        expect((await PaymentSubmission.findById(withReceiptOrder.paymentSubmissionId).lean()).evidence).toHaveLength(1);

        // 3. Missing transaction ID or sender name: clear errors, nothing reserved.
        const stockMid = (await Product.findById(product._id).lean()).stock;
        const noTid = await place('jazzcash', { senderName: 'Ali Khan' });
        expect([noTid.status, noTid.body.error]).toEqual([400, 'Transaction ID / reference is required.']);
        const noSender = await place('jazzcash', { transactionId: 'TIDMAN0004' });
        expect([noSender.status, noSender.body.error]).toEqual([400, 'Sender account name is required.']);
        const noSenderOther = await place('easypaisa', { transactionId: 'TIDMAN0004' }, []);
        expect([noSenderOther.status, noSenderOther.body.error]).toEqual([400, 'Sender account name is required.']);
        const noValues = await place('jazzcash', undefined);
        expect(noValues.status).toBe(400);
        expect(noValues.body.error).toMatch(/transaction ID and the sender account name/);

        // 4. Duplicate transaction ID (any spacing or case, any method): refused.
        const dup = await place('easypaisa', { transactionId: 'tidman 0001', senderName: 'Someone Else' });
        expect([dup.status, dup.body.code]).toEqual([409, 'duplicate_reference']);

        // 5. Invalid receipt files: refused.
        const svg = await place('jazzcash', { transactionId: 'TIDMAN0005', senderName: 'Ali Khan' }, [{ ...receipt[0], mimeType: 'image/svg+xml', data: `data:image/svg+xml;base64,${Buffer.from('<svg/>').toString('base64')}` }]);
        expect(svg.status).toBe(400);
        const fakePng = await place('jazzcash', { transactionId: 'TIDMAN0005', senderName: 'Ali Khan' }, [{ ...receipt[0], data: `data:image/png;base64,${Buffer.from('%PDF-1.4 not a png').toString('base64')}` }]);
        expect([fakePng.status, fakePng.body.error]).toEqual([400, 'The payment receipt file type does not match its contents.']);
        expect((await Product.findById(product._id).lean()).stock).toBe(stockMid);

        // 6. The admin review shows the transaction ID, the sender name and the receipt state.
        const reviews = ok(await adminApi('get', '/api/admin/payments/reviews?state=PENDING_VERIFICATION')).body.data;
        const listed = reviews.find((item) => item.orderNumber === noReceipt.orderNumber);
        expect(listed).toMatchObject({ values: { transactionId: 'TIDMAN0001', senderName: 'Ali Khan' }, evidence: [] });
        const detail = ok(await adminApi('get', `/api/admin/payments/reviews/${submission._id}`)).body.data;
        expect(detail.submission).toMatchObject({ state: 'PENDING_VERIFICATION', values: { senderName: 'Ali Khan' }, evidence: [] });
        expect((await adminApi('get', `/api/admin/payments/reviews/${submission._id}/evidence/0`)).status).toBe(404);
        const withDetail = ok(await adminApi('get', `/api/admin/orders/${withReceiptOrder._id}/payment-details`)).body.data;
        expect(withDetail.evidence).toHaveLength(1);
        expect(withDetail.values).toMatchObject({ transactionId: 'TIDMAN0003', senderName: 'Bilal Raza' });
        const withId = String(withReceiptOrder.paymentSubmissionId);
        expect((await adminApi('get', `/api/admin/payments/reviews/${withId}/evidence/0`)).status).toBe(200);
        expect(ok(await adminApi('get', `/api/admin/orders/${order._id}/payment-details`)).body.data.evidence).toEqual([]);

        // Nothing was approved automatically; an admin approves the order without a receipt.
        expect(await PaymentSubmission.countDocuments({ orderNumber: { $in: [noReceipt.orderNumber, withReceipt.orderNumber] }, state: 'VERIFIED' })).toBe(0);
        ok(await adminApi('post', `/api/admin/payments/reviews/${submission._id}/decision`).send({ state: 'VERIFIED', fundsConfirmed: true, receivedAmount: 1320 }));
        expect(await Order.findById(order._id).lean()).toMatchObject({ paymentStatus: 'verified' });
        expect(await SellerOrder.findOne({ parentOrderId: order._id }).lean()).toMatchObject({ paymentVerified: true, commissionMinor: 10000, sellerNetMinor: 90000 });
      } finally {
        await PaymentConfiguration.updateOne({ key: 'v1' }, { $set: { manualEnabled: false, manualMethods: [] } });
      }
    }, 60_000);

    test('22 checkout idempotency: the same key never creates a second order or sub-orders', async () => {
      const { token } = await customer('buyer-idem@fxh.test');
      const key = `idem-${crypto.randomUUID()}`;
      const first = ok(await checkout(token, [{ productId: String(productA._id), quantity: 1 }], { idempotencyKey: key }), 201);
      const second = ok(await checkout(token, [{ productId: String(productA._id), quantity: 1 }], { idempotencyKey: key }), 200);
      expect(second.body.orderNumber).toBe(first.body.orderNumber);
      const order = await Order.findOne({ orderNumber: first.body.orderNumber }).lean();
      expect(await SellerOrder.countDocuments({ parentOrderId: order._id })).toBe(1);
      expect((await Product.findById(productA._id).lean()).stock).toBe(2); // 5 - 2 - 1, not reserved twice
    }, 30_000);

    test('20, 21, 23 independent shipments, COD reconciliation and the seller ledger', async () => {
      const sub = await SellerOrder.findOne({ merchantId: sellerA.merchant._id, 'lines.quantity': 2 }).lean();
      const subB = await SellerOrder.findOne({ parentOrderId: sub.parentOrderId, merchantId: sellerB.merchant._id }).lean();
      // Seller B cannot touch seller A's sub-order.
      expect((await sellerB.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'processing' })).status).toBe(409);
      expect((await sellerB.api('get', `/api/seller/orders/${sub._id}`)).status).toBe(404);
      expect((await sellerA.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'shipped', shipment: {} })).status).toBe(400);
      ok(await sellerA.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'shipped', shipment: { courierName: 'TCS', trackingNumber: 'TCS123' } }));
      ok(await sellerA.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'delivered' }));
      expect((await SellerOrder.findById(subB._id).lean()).status).toBe('confirmed'); // independent
      const entries = await LedgerEntry.find({ sellerOrderId: sub._id }).lean();
      expect(entries.filter((e) => e.type === 'sale')[0].amountMinor).toBe(200000);
      expect(entries.filter((e) => e.type === 'commission')[0].amountMinor).toBe(-20000);
      // Not released before COD cash is reconciled.
      ok(await request(app).post('/api/admin/marketplace/finance/release-due').set('Cookie', adminCookie));
      expect(ok(await sellerA.api('get', '/api/seller/finance/summary')).body.data.balances).toMatchObject({ pending: 180000, available: 0 });
      const parent = await Order.findById(sub.parentOrderId).lean();
      expect((await request(app).post(`/api/admin/marketplace/parent-orders/${parent.orderNumber}/cod-received`).set('Cookie', adminCookie).send({ reference: 'MP-REM-1', receivedAmount: 1 })).status).toBe(400);
      ok(await request(app).post(`/api/admin/marketplace/parent-orders/${parent.orderNumber}/cod-received`).set('Cookie', adminCookie).send({ reference: 'MP-REM-1', receivedAmount: parent.total }));
      ok(await request(app).post('/api/admin/marketplace/finance/release-due').set('Cookie', adminCookie));
      ok(await request(app).post('/api/admin/marketplace/finance/release-due').set('Cookie', adminCookie)); // second run: no double release
      expect(ok(await sellerA.api('get', '/api/seller/finance/summary')).body.data.balances).toMatchObject({ pending: 0, available: 180000 });
      // Replaying the delivery event does not credit twice.
      await require('../services/marketplace/ledger').recordDeliveredEarnings(sub._id);
      expect(ok(await sellerA.api('get', '/api/seller/finance/summary')).body.data.balances.available).toBe(180000);
    }, 60_000);

    test('24-26 partial and full refunds reverse commission proportionally, restock once and are idempotent', async () => {
      const sub = await SellerOrder.findOne({ merchantId: sellerA.merchant._id, status: 'delivered' }).lean();
      const line = sub.lines[0];
      const stockBefore = (await Product.findById(line.productId).lean()).stock;
      const refund = (body) => request(app).post(`/api/admin/marketplace/orders/${sub._id}/refund`).set('Cookie', adminCookie).send({ lineId: String(line._id), ...body });
      const partial = ok(await refund({ quantity: 1, amount: 500, restock: true, reference: 'RF-1' })).body.data;
      expect(partial).toMatchObject({ commissionReversedMinor: 5000, restocked: 1 });
      const replay = ok(await refund({ quantity: 1, amount: 500, restock: true, reference: 'RF-1' })).body.data;
      expect(replay.replay).toBe(true);
      expect((await Product.findById(line.productId).lean()).stock).toBe(stockBefore + 1);
      expect((await refund({ quantity: 1, amount: 2000, reference: 'RF-2' })).status).toBe(409); // more than remains
      ok(await refund({ quantity: 1, amount: 1500, restock: true, reference: 'RF-3' }));
      const balances = ok(await sellerA.api('get', '/api/seller/finance/summary')).body.data.balances;
      expect(balances.available).toBe(0); // 1800 - 2000 refunded + 200 commission returned
      expect((await Product.findById(line.productId).lean()).stock).toBe(stockBefore + 2);
      expect((await refund({ quantity: 0, amount: 1, reference: 'RF-4' })).status).toBe(409);
    }, 30_000);

    test('27, 28 withdrawals reserve the balance and cannot be duplicated', async () => {
      // Give seller B a released balance: deliver + COD + release.
      const subB = await SellerOrder.findOne({ merchantId: sellerB.merchant._id }).lean();
      ok(await sellerB.api('post', `/api/seller/orders/${subB._id}/status`).send({ status: 'shipped', shipment: { courierName: 'Leopards', trackingNumber: 'LP1' } }));
      ok(await sellerB.api('post', `/api/seller/orders/${subB._id}/status`).send({ status: 'delivered' }));
      ok(await request(app).post('/api/admin/marketplace/finance/release-due').set('Cookie', adminCookie));
      expect(ok(await sellerB.api('get', '/api/seller/finance/summary')).body.data.balances.available).toBe(225000);
      expect((await sellerB.api('post', '/api/seller/withdrawals').send({ amount: 3000, idempotencyKey: 'wd-too-much-1' })).status).toBe(409);
      const [w1, w2] = await Promise.all([
        sellerB.api('post', '/api/seller/withdrawals').send({ amount: 1000, idempotencyKey: 'wd-key-0001' }),
        sellerB.api('post', '/api/seller/withdrawals').send({ amount: 1000, idempotencyKey: 'wd-key-0002' }),
      ]);
      expect([w1.status, w2.status].sort()).toEqual([201, 409]);
      const created = w1.status === 201 ? w1 : w2;
      const replay = ok(await sellerB.api('post', '/api/seller/withdrawals').send({ amount: 1000, idempotencyKey: created.status === w1.status ? 'wd-key-0001' : 'wd-key-0002' }));
      expect(replay.body.replay).toBe(true);
      expect(ok(await sellerB.api('get', '/api/seller/finance/summary')).body.data.balances).toMatchObject({ available: 125000, reserved: 100000 });
      const id = created.body.data.id;
      expect((await request(app).post(`/api/admin/marketplace/withdrawals/${id}/paid`).set('Cookie', adminCookie).send({})).status).toBe(400);
      ok(await request(app).post(`/api/admin/marketplace/withdrawals/${id}/approve`).set('Cookie', adminCookie));
      ok(await request(app).post(`/api/admin/marketplace/withdrawals/${id}/paid`).set('Cookie', adminCookie).send({ transactionReference: 'IBFT-778899' }));
      expect((await request(app).post(`/api/admin/marketplace/withdrawals/${id}/paid`).set('Cookie', adminCookie).send({ transactionReference: 'IBFT-778899' })).status).toBe(409);
      expect(ok(await sellerB.api('get', '/api/seller/finance/summary')).body.data.balances).toMatchObject({ available: 125000, reserved: 0, paid_out: 100000 });
      expect((await LedgerEntry.updateOne({ merchantId: sellerB.merchant._id }, { $set: { amountMinor: 1 } }).catch((e) => e)).message).toBe('LEDGER_IMMUTABLE');
    }, 60_000);

    test('26 cancelling an unshipped sub-order restores stock exactly once', async () => {
      const { token } = await customer('buyer-cancel@fxh.test');
      const before = (await Product.findById(productB._id).lean()).stock;
      const res = ok(await checkout(token, [{ productId: String(productB._id), quantity: 2 }]), 201);
      const order = await Order.findOne({ orderNumber: res.body.orderNumber }).lean();
      const sub = await SellerOrder.findOne({ parentOrderId: order._id }).lean();
      expect((await Product.findById(productB._id).lean()).stock).toBe(before - 2);
      ok(await sellerB.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'cancelled', note: 'Customer asked to cancel' }));
      expect((await sellerB.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'cancelled', note: 'again' })).status).toBe(409);
      expect((await Product.findById(productB._id).lean()).stock).toBe(before);
    }, 30_000);

    test('33 concurrent checkouts cannot oversell the last unit', async () => {
      const last = await sellerPublishedProduct(sellerA, { name: 'Last Unit Shawl', price: 800, stock: 1 });
      const buyers = await Promise.all([customer('race1@fxh.test'), customer('race2@fxh.test'), customer('race3@fxh.test')]);
      const results = await Promise.all(buyers.map((b) => checkout(b.token, [{ productId: String(last._id), quantity: 1 }])));
      expect(results.filter((r) => r.status === 201)).toHaveLength(1);
      expect((await Product.findById(last._id).lean()).stock).toBe(0);
    }, 60_000);

    test('31 a suspended seller disappears from the store front, cannot sell or publish', async () => {
      ok(await request(app).post(`/api/admin/marketplace/merchants/${sellerB.merchant._id}/status`).set('Cookie', adminCookie).send({ status: 'suspended', reason: 'Policy review in progress.' }));
      expect((await request(app).get(`/api/products/${productB._id}`)).status).toBe(404);
      expect((await request(app).get('/api/marketplace/stores/corporate-textiles')).status).toBe(404);
      const list = ok(await request(app).get('/api/products?page=1&limit=24')).body.products.map((p) => String(p.id));
      expect(list).not.toContain(String(productB._id));
      const { token } = await customer('buyer-susp@fxh.test');
      expect((await checkout(token, [{ productId: String(productB._id), quantity: 1 }])).status).toBe(400);
      expect((await sellerB.api('post', '/api/seller/products').send({ name: 'x' })).status).toBe(403);
      expect(ok(await sellerB.api('get', '/api/seller/dashboard')).body.data.alerts[0].message).toMatch(/suspended/);
      ok(await request(app).post(`/api/admin/marketplace/merchants/${sellerB.merchant._id}/status`).set('Cookie', adminCookie).send({ status: 'active' }));
      ok(await request(app).get(`/api/products/${productB._id}`));
    }, 30_000);

    test('32 the official store is protected', async () => {
      const official = await Merchant.findOne({ kind: 'official' });
      expect((await request(app).post(`/api/admin/marketplace/merchants/${official._id}/status`).set('Cookie', adminCookie).send({ status: 'suspended', reason: 'This must never work.' })).status).toBe(403);
      await Merchant.updateOne({ _id: official._id }, { $set: { status: 'suspended', badge: null } });
      await Merchant.deleteOne({ _id: official._id });
      official.status = 'terminated';
      await expect(official.save()).rejects.toThrow('OFFICIAL_STORE_PROTECTED');
      expect(await Merchant.findOne({ kind: 'official' }).lean()).toMatchObject({ status: 'active', badge: 'official' });
      expect((await request(app).patch(`/api/admin/marketplace/merchants/${sellerA.merchant._id}`).set('Cookie', adminCookie).send({ badge: 'official' })).status).toBe(400);
      expect((await request(app).patch(`/api/admin/marketplace/merchants/${sellerA.merchant._id}`).set('Cookie', adminCookie).send({ badge: 'verified_business' })).status).toBe(400); // individual seller
      expect((await request(app).patch('/api/admin/marketplace/settings').set('Cookie', limitedAdminCookie).send({ commissionBps: 0 })).status).toBe(403);
    });

    // ---------------------------------------------------------------- rules of December 2026
    describe('returns, wallet, dispatch time and fake products', () => {
      const adminApi = (m, u) => request(app)[m](u).set('Cookie', adminCookie);
      const as = (token) => (m, u) => request(app)[m](u).set('x-auth-token', token);
      const walletOf = async (token) => ok(await as(token)('get', '/api/marketplace/wallet')).body.data;
      const creditWallet = (user, amount, eventId, cookie = adminCookie) => request(app).post(`/api/admin/marketplace/wallets/${user._id}/credit`).set('Cookie', cookie).send({ amount, note: 'Refund for a returned suit', eventId });

      test('draft agreements are replaced once with version 1.0; own wording is kept', async () => {
        const row = await MarketplaceSetting.findOne({ key: 'v1' }).lean();
        const policies = row.policies.map((policy, index) => (index === 0 ? { ...policy, version: '3.0', body: 'Our own text.' } : { ...policy, version: '0.1', body: 'DRAFT text' }));
        await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: { policies, settlementHoldDays: 14 }, $unset: { policyRelease: 1 } });
        settings.invalidate();
        const after = await settings.getSettings();
        expect(after.settlementHoldDays).toBe(7);
        expect(after.policies[0]).toMatchObject({ version: '3.0', body: 'Our own text.' });
        after.policies.slice(1).forEach((policy) => { expect(policy.version).toBe('1.0'); expect(policy.body).not.toContain('DRAFT'); });
        // An admin's later change is not touched again.
        await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: { settlementHoldDays: 14 } });
        settings.invalidate();
        expect((await settings.getSettings()).settlementHoldDays).toBe(14);
        await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: { settlementHoldDays: 0, 'policies.0': { ...after.policies[1], key: policies[0].key, title: policies[0].title } } });
        settings.invalidate();
      }, 30_000);

      test('wallet: staff credit once, customer pays with it, a cancelled order gives it back', async () => {
        const { user, token } = await customer('wallet@fxh.test');
        const product = await Product.create({ name: 'Wallet shawl', description: 'Official', price: 1000, stock: 5, image: '/media/products/w.webp', category: 'Clothing', status: 'active' });
        const line = [{ productId: String(product._id), quantity: 1 }];
        expect(await walletOf(token)).toMatchObject({ balance: 0, entries: [] });
        expect((await request(app).get('/api/marketplace/wallet')).status).toBe(401);
        expect((await creditWallet(user, 500, 'event-0001', limitedAdminCookie)).status).toBe(403);
        expect((await creditWallet(user, 10.5, 'event-0001')).status).toBe(400);
        ok(await creditWallet(user, 1600, 'event-0001'));
        ok(await creditWallet(user, 1600, 'event-0001')); // the same click twice
        expect((await walletOf(token)).balance).toBe(1600);
        // Not enough for a wallet-only order of 2 (2000 + 300 + 40).
        expect((await checkout(token, [{ ...line[0], quantity: 2 }], { paymentMethod: 'wallet' })).body.code).toBe('wallet_changed');
        // 1000 + 300 delivery + 20 tax, fully paid from the wallet.
        const full = ok(await checkout(token, line, { paymentMethod: 'wallet' }), 201).body;
        expect(full).toMatchObject({ shipping: 300, wallet: 1320, total: 0 });
        const order = await Order.findOne({ orderNumber: full.orderNumber }).lean();
        expect(order).toMatchObject({ paymentMethod: 'wallet', paymentStatus: 'verified', walletAmount: 1320, total: 0 });
        expect((await walletOf(token)).balance).toBe(280);
        // The rest is used on a Cash on Delivery order: the rider collects less.
        const part = ok(await checkout(token, line, { useWallet: true }), 201).body;
        expect(part).toMatchObject({ shipping: 500, tax: 20, wallet: 280, total: 1240 });
        expect((await walletOf(token)).balance).toBe(0);
        const partOrder = await Order.findOne({ orderNumber: part.orderNumber }).lean();
        ok(await adminApi('patch', `/api/admin/orders/${partOrder._id}`).send({ status: 'cancelled' }));
        const view = await walletOf(token);
        expect(view.balance).toBe(280);
        expect(view.entries[0]).toMatchObject({ type: 'returned', amount: 280, balanceAfter: 280 });
        const found = ok(await adminApi('get', '/api/admin/marketplace/wallets?customer=wallet@fxh.test')).body.data;
        expect(found).toMatchObject({ balance: 280, customer: { email: 'wallet@fxh.test' } });
        expect(ok(await adminApi('get', `/api/admin/marketplace/wallets?customer=${part.orderNumber}`)).body.data.customer.id).toBe(String(user._id));
      }, 60_000);

      test('two orders at the same time cannot spend the same wallet money', async () => {
        const { user, token } = await customer('wallet-race@fxh.test');
        const product = await Product.create({ name: 'Race shawl', description: 'Official', price: 1000, stock: 9, image: '/media/products/w2.webp', category: 'Clothing', status: 'active' });
        ok(await creditWallet(user, 1320, 'event-0002'));
        const results = await Promise.all([1, 2, 3].map(() => checkout(token, [{ productId: String(product._id), quantity: 1 }], { paymentMethod: 'wallet' })));
        expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
        expect((await walletOf(token)).balance).toBe(0);
        expect((await Product.findById(product._id).lean()).stock).toBe(8); // refused orders release their stock
      }, 30_000);

      test('FXH Wallet top-up: added only after an admin verifies the exact amount', async () => {
        const { user, token } = await customer('topup@fxh.test');
        const other = await customer('topup-other@fxh.test');
        const method = { key: 'jazzcash', name: 'JazzCash', accountTitle: 'FASTXHORIZON', mobileNumber: '03001234567', accountType: 'BUSINESS_WALLET', channel: 'MANUAL_TRANSFER', enabled: true, detailsVerified: true, order: 0, version: 1, fields: require('../services/manualPayments').defaultProofFields() };
        await PaymentConfiguration.updateOne({ key: 'v1' }, { $set: { manualEnabled: true, manualMethods: [method] } });
        const receipt = [{ fieldId: 'paymentScreenshot', name: 'r.png', mimeType: 'image/png', data: `data:image/png;base64,${png.toString('base64')}` }];
        const send = (t, amount, transactionId) => as(t)('post', '/api/payments/wallet-topups').send({ amount, methodKey: 'jazzcash', values: { transactionId, senderName: 'Topup Customer' }, evidence: receipt });
        try {
          expect((await request(app).post('/api/payments/wallet-topups').send({ amount: 500 })).status).toBe(401);
          expect((await send(token, 50, 'TID100001')).status).toBe(400); // below the minimum
          expect((await send(token, 500.5, 'TID100001')).status).toBe(400); // whole rupees only
          const sent = ok(await send(token, 2500, 'TID100001'), 201).body.data;
          expect(sent).toMatchObject({ amount: 2500, state: 'PENDING_VERIFICATION' });
          expect(sent.number).toMatch(/^TU-\d{10}$/);
          // The same transaction cannot be used twice, by anyone, or for an order.
          expect((await send(token, 2500, 'TID100001')).body.code).toBe('duplicate_reference');
          expect((await send(other.token, 2500, 'tid 100001')).body.code).toBe('duplicate_reference');
          expect((await walletOf(token)).balance).toBe(0);
          expect(ok(await as(token)('get', '/api/payments/wallet-topups')).body.data.items).toHaveLength(1);
          expect(ok(await as(other.token)('get', '/api/payments/wallet-topups')).body.data.items).toHaveLength(0);

          const decide = (id, body, cookie = adminCookie) => request(app).post(`/api/admin/payments/reviews/${id}/decision`).set('Cookie', cookie).send(body);
          const detail = ok(await adminApi('get', `/api/admin/payments/reviews/${sent.id}`)).body.data;
          expect(detail).toMatchObject({ order: null, customer: { email: 'topup@fxh.test' }, submission: { kind: 'wallet_topup', amount: 2500 } });
          expect((await decide(sent.id, { state: 'VERIFIED', fundsConfirmed: true, receivedAmount: 2400 })).body.code).toBe('amount_mismatch');
          expect((await decide(sent.id, { state: 'VERIFIED', fundsConfirmed: true, receivedAmount: 2500 }, limitedAdminCookie)).status).toBe(403);
          ok(await decide(sent.id, { state: 'VERIFIED', fundsConfirmed: true, receivedAmount: 2500 }));
          expect((await decide(sent.id, { state: 'VERIFIED', fundsConfirmed: true, receivedAmount: 2500 })).status).toBe(409); // the same click twice
          const view = await walletOf(token);
          expect(view.balance).toBe(2500);
          expect(view.entries).toHaveLength(1);
          expect(view.entries[0]).toMatchObject({ type: 'topup', amount: 2500, balanceAfter: 2500 });

          // A rejected top-up adds nothing, and its reference can be sent again.
          const second = ok(await send(token, 1000, 'TID200002'), 201).body.data;
          ok(await decide(second.id, { state: 'REJECTED', reason: 'No transfer with this ID arrived.' }));
          expect((await walletOf(token)).balance).toBe(2500);
          ok(await send(token, 1000, 'TID200002'), 201);
          // At most three top-ups wait at once.
          ok(await send(token, 1000, 'TID300003'), 201);
          ok(await send(token, 1000, 'TID400004'), 201);
          expect((await send(token, 1000, 'TID500005')).status).toBe(429);
          expect(user).toBeTruthy();
        } finally {
          await PaymentConfiguration.updateOne({ key: 'v1' }, { $set: { manualEnabled: false, manualMethods: [] } });
        }
      }, 60_000);

      test('refunds go to the FXH Wallet: on request, on cancellation, once only', async () => {
        const { token } = await customer('refund-wallet@fxh.test');
        await require('../models/refund').createIndexes(); // the database was dropped after the models were built
        const product = await Product.create({ name: 'Refund shawl', description: 'Official', price: 1000, stock: 9, image: '/media/products/r.webp', category: 'Clothing', status: 'active' });
        const line = [{ productId: String(product._id), quantity: 1 }];
        const place = async () => {
          const placed = ok(await checkout(token, line), 201).body;
          await Order.updateOne({ orderNumber: placed.orderNumber }, { $set: { paymentStatus: 'verified', paymentLifecycle: 'VERIFIED' } });
          return Order.findOne({ orderNumber: placed.orderNumber }).lean();
        };
        // An admin refund: straight into the wallet, never twice.
        const first = await place();
        const refund = () => adminApi('post', `/api/admin/orders/${first._id}/refund`).send({ amount: 800, reason: 'Damaged', method: 'MANUAL_REPAYMENT' });
        const results = await Promise.all([refund(), refund()]);
        expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
        const made = results.find((r) => r.status === 201).body.data;
        expect(made).toMatchObject({ method: 'WALLET', state: 'REFUNDED', reference: 'FXH Wallet', amount: 800 });
        expect(await Order.findById(first._id).lean()).toMatchObject({ paymentStatus: 'refunded' });
        expect((await adminApi('post', `/api/admin/orders/${first._id}/refund`).send({ amount: 10.5 })).status).toBe(409);
        let view = await walletOf(token);
        expect(view.balance).toBe(800);
        expect(view.entries[0]).toMatchObject({ type: 'refund', amount: 800 });
        // Cancelling a paid order puts its money in the wallet at once.
        const second = await place();
        ok(await adminApi('patch', `/api/admin/orders/${second._id}`).send({ status: 'cancelled' }));
        ok(await adminApi('patch', `/api/admin/orders/${second._id}`).send({ status: 'cancelled' })); // again: nothing more
        view = await walletOf(token);
        expect(view.balance).toBe(800 + second.total);
        expect(view.entries.filter((e) => e.type === 'refund')).toHaveLength(2);
        // An unpaid (cash on delivery) order that is cancelled gives nothing back.
        const unpaid = ok(await checkout(token, line), 201).body;
        const unpaidOrder = await Order.findOne({ orderNumber: unpaid.orderNumber }).lean();
        ok(await adminApi('patch', `/api/admin/orders/${unpaidOrder._id}`).send({ status: 'cancelled' }));
        expect((await walletOf(token)).balance).toBe(800 + second.total);
      }, 60_000);

      test('a seller order: 3 days to dispatch, 7 days to return, refund to the wallet once', async () => {
        const kurta = await sellerPublishedProduct(sellerA, { name: 'Rules Kurta', price: 1000, stock: 5 });
        const { token } = await customer('rules@fxh.test');
        const res = ok(await checkout(token, [{ productId: String(kurta._id), quantity: 1 }]), 201);
        const order = await Order.findOne({ orderNumber: res.body.orderNumber }).lean();
        const sub = await SellerOrder.findOne({ parentOrderId: order._id }).lean();
        const daysLeft = (sub.dispatchBy - Date.now()) / 86400000;
        expect(daysLeft).toBeGreaterThan(2.9); expect(daysLeft).toBeLessThanOrEqual(3);
        expect(ok(await sellerA.api('get', `/api/seller/orders/${sub._id}`)).body.data.dispatchBy).toBeTruthy();
        // Late: one notice, never a second one.
        const { noticeLateDispatch } = require('../services/marketplace/orders');
        const later = new Date(Date.now() + 4 * 86400000);
        await noticeLateDispatch({ now: later });
        const { lateNoticeAt } = await SellerOrder.findById(sub._id).lean();
        expect(lateNoticeAt).toBeTruthy();
        await noticeLateDispatch({ now: new Date(later.getTime() + 1000) });
        expect((await SellerOrder.findById(sub._id).lean()).lateNoticeAt).toEqual(lateNoticeAt);

        ok(await sellerA.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'shipped', shipment: { courierName: 'TCS', trackingNumber: 'TCS900' } }));
        ok(await sellerA.api('post', `/api/seller/orders/${sub._id}/status`).send({ status: 'delivered' }));
        const shipment = async () => ok(await as(token)('get', `/api/marketplace/orders/${order.orderNumber}`)).body.data.shipments[0];
        expect((await shipment()).canRequestReturn).toBe(true);
        const askReturn = () => as(token)('post', '/api/marketplace/returns').field('orderNumber', order.orderNumber).field('subOrderId', String(sub._id)).field('lineId', String(sub.lines[0]._id)).field('quantity', '1').field('reason', 'damaged').field('details', 'Torn');
        await SellerOrder.updateOne({ _id: sub._id }, { $set: { deliveredAt: new Date(Date.now() - 7.1 * 86400000) } });
        expect((await shipment()).canRequestReturn).toBe(false);
        expect((await askReturn()).body.code).toBe('return_closed');
        await SellerOrder.updateOne({ _id: sub._id }, { $set: { deliveredAt: new Date(Date.now() - 6.9 * 86400000) } });
        ok(await askReturn(), 201);
        const refund = () => adminApi('post', `/api/admin/marketplace/orders/${sub._id}/refund`).send({ lineId: String(sub.lines[0]._id), quantity: 1, amount: 1000, reference: 'WAL-1', toWallet: true });
        ok(await refund()); ok(await refund());
        const view = await walletOf(token);
        expect(view.balance).toBe(1000);
        expect(view.entries).toHaveLength(1);
      }, 60_000);

      test('fake products: only confirmed reports count; warning at 3, last at 5, suspension with CNIC at 7', async () => {
        const seller = await onboardSeller({ email: 'faker@fxh.test', storeName: 'Doubtful Shop', ntn: '7654321-0' });
        const official = await Product.findOne({ name: 'Official shawl' }).lean();
        const notices = () => db().collection('sellernotifications').find({ userId: seller.user._id, type: 'fake_product' }).toArray();
        const { token, user } = await customer('reporter0@fxh.test');
        const report = (t, productId, details = 'The label and stitching are not original.') => as(t)('post', '/api/marketplace/fake-reports').field('productId', String(productId)).field('details', details);
        const products = [];
        for (let i = 0; i < 8; i += 1) products.push(await sellerPublishedProduct(seller, { name: `Copy brand ${i}`, price: 900, stock: 3 }));
        expect((await request(app).post('/api/marketplace/fake-reports').field('productId', String(products[0]._id))).status).toBe(401);
        expect((await report(token, official._id)).status).toBe(404);
        expect((await report(token, products[0]._id, 'fake')).status).toBe(400);
        expect((await report(seller.token, products[0]._id)).status).toBe(400);
        ok(await report(token, products[0]._id).attach('photos', png, 'label.png'), 201);
        expect((await report(token, products[0]._id)).status).toBe(409);
        const list = async (status) => ok(await adminApi('get', `/api/admin/marketplace/fake-reports?status=${status}&pageSize=50`)).body;
        const [first] = (await list('open')).data;
        expect(first).toMatchObject({ bought: false, photos: 1, seller: { confirmed: 0 }, customer: { email: user.email } });
        ok(await adminApi('get', `/api/admin/marketplace/fake-reports/${first.id}/photos/0`));
        const decide = (id, decision, cookie = adminCookie) => request(app).post(`/api/admin/marketplace/fake-reports/${id}/decision`).set('Cookie', cookie).send({ decision, note: 'Checked with the brand.' });
        expect((await decide(first.id, 'confirm', limitedAdminCookie)).status).toBe(403);
        // A rejected report changes nothing.
        expect(ok(await decide(first.id, 'reject')).body.data.status).toBe('rejected');
        expect((await decide(first.id, 'confirm')).status).toBe(409);
        expect((await Product.findById(products[0]._id).lean()).approvalStatus).not.toBe('suspended');
        const results = [];
        for (let i = 1; i <= 7; i += 1) {
          const buyer = await customer(`reporter${i}@fxh.test`);
          ok(await report(buyer.token, products[i]._id), 201);
          const open = (await list('open')).data.find((item) => item.productId === String(products[i]._id));
          results.push(ok(await decide(open.id, 'confirm')).body.data.result);
        }
        expect(results).toEqual(['counted', 'counted', 'warning', 'warning', 'last_warning', 'last_warning', 'suspended']);
        expect((await Product.findById(products[1]._id).lean())).toMatchObject({ approvalStatus: 'suspended', status: 'draft' });
        expect(await Merchant.findById(seller.merchant._id).lean()).toMatchObject({ status: 'suspended' });
        expect((await request(app).get(`/api/products/${products[0]._id}`)).status).toBe(404);
        void notices;
        // The same CNIC cannot open another seller account.
        const old = await SellerApplication.findById(seller.applicationId).select('+personal.cnicHash').lean();
        const again = await onboardSeller({ email: 'faker2@fxh.test', storeName: 'Second Try', ntn: '', approve: false });
        await SellerApplication.updateOne({ _id: again.applicationId }, { $set: { 'personal.cnicHash': old.personal.cnicHash, status: 'draft' } });
        const blocked = await again.api('post', '/api/seller/application/submit');
        expect([blocked.status, blocked.body.code]).toEqual([403, 'identity_blocked']);
      }, 120_000);
    });

    test('store chat: customer, seller and staff write; nobody can share contact details', async () => {
      const { user, token } = await customer('chatter@fxh.test');
      const other = await customer('stranger@fxh.test');
      await User.updateOne({ _id: user._id }, { $set: { name: 'Sana 03001234567' } });
      const as = (t) => (m, u) => request(app)[m](u).set('x-auth-token', t);
      const me = as(token);
      const say = (body) => me('post', '/api/chat/messages').send(body);
      expect((await request(app).get('/api/chat')).status).toBe(401);
      expect((await say({ productId: '6b1bc2f6f0282be7ee4157eb', body: 'Hello' })).status).toBe(404);
      expect(ok(await me('get', `/api/chat/start?product=${productA._id}`)).body.data).toMatchObject({ threadId: null, store: { slug: 'lahore-fabrics', official: false } });
      // Refused before the first message: no conversation is created.
      expect((await say({ productId: String(productA._id), body: 'Call 0300 1234567' })).body.code).toBe('contact_blocked');
      expect(ok(await me('get', '/api/chat')).body.data).toHaveLength(0);
      const { threadId } = ok(await say({ productId: String(productA._id), body: 'Is this suit available?' }), 201).body.data;
      expect(ok(await say({ productId: String(productA._id), body: 'In red?' }), 201).body.data.threadId).toBe(threadId);
      // Seller side: first name hidden because it holds a number, no email anywhere.
      const [row] = ok(await sellerA.api('get', '/api/seller/chats')).body.data;
      expect(row).toMatchObject({ id: threadId, unread: 2, customer: { name: 'Customer' } });
      expect(JSON.stringify(row)).not.toMatch(/fxh\.test|0300/);
      expect(ok(await sellerA.api('get', '/api/seller/chats/unread')).body.data.unread).toBe(1);
      const opened = ok(await sellerA.api('get', `/api/seller/chats/${threadId}`)).body.data;
      expect(opened.messages.map((m) => m.body)).toEqual(['Is this suit available?', 'In red?']);
      expect(opened.messages[0].product.id).toBe(String(productA._id));
      expect(ok(await sellerA.api('get', '/api/seller/chats/unread')).body.data.unread).toBe(0);
      // Nobody else can open or write in it.
      expect((await sellerB.api('get', `/api/seller/chats/${threadId}`)).status).toBe(404);
      expect((await sellerB.api('post', `/api/seller/chats/${threadId}/messages`).send({ body: 'Hi' })).status).toBe(404);
      expect((await as(other.token)('get', `/api/chat/${threadId}`)).status).toBe(404);
      expect((await as(other.token)('post', '/api/chat/messages').send({ threadId, body: 'Hi' })).status).toBe(404);
      expect((await as(sellerA.token)('post', '/api/chat/messages').send({ productId: String(productA._id), body: 'Hi' })).body.code).toBe('own_store');
      // The seller answers, cannot share a number, not even in pieces.
      const reply = (body) => sellerA.api('post', `/api/seller/chats/${threadId}/messages`).send({ body });
      ok(await reply('Yes, in red and blue.'), 201);
      expect((await reply('whatsapp karein')).status).toBe(422);
      ok(await reply('0300'), 201);
      expect((await reply('1234567')).status).toBe(422);
      expect(ok(await me('get', '/api/chat/unread')).body.data.unread).toBe(1);
      const last = opened.messages[1].id;
      expect(ok(await me('get', `/api/chat/${threadId}?after=${last}`)).body.data.messages.map((m) => m.body)).toEqual(['Yes, in red and blue.', '0300']);
      // Staff can read and close it, but do not answer for the seller.
      const adminApi = (m, u) => request(app)[m](u).set('Cookie', adminCookie);
      expect(ok(await adminApi('get', '/api/admin/marketplace/chats?store=sellers')).body.data.find((t) => t.id === threadId)).toMatchObject({ refused: { customer: 0, store: 2 } });
      expect((await adminApi('post', `/api/admin/marketplace/chats/${threadId}/messages`).send({ body: 'Hi' })).status).toBe(409);
      ok(await adminApi('post', `/api/admin/marketplace/chats/${threadId}/block`).send({ blocked: true }));
      expect((await say({ threadId, body: 'Hello?' })).body.code).toBe('chat_closed');
      expect((await reply('Hello?')).body.code).toBe('chat_closed');
      // The Official Store is answered from the admin panel.
      const official = ok(await say({ productId: String(officialProduct._id), body: 'Delivery to Swat?' }), 201).body.data.threadId;
      expect(official).not.toBe(threadId);
      expect((await request(app).post(`/api/admin/marketplace/chats/${official}/messages`).set('Cookie', limitedAdminCookie).send({ body: 'Yes' })).status).toBe(403);
      ok(await adminApi('post', `/api/admin/marketplace/chats/${official}/messages`).send({ body: 'Yes, across Pakistan.' }), 201);
      const seen = ok(await me('get', `/api/chat/${official}`)).body.data;
      expect(seen.thread.store.official).toBe(true);
      expect(seen.messages[1]).toMatchObject({ from: 'store', body: 'Yes, across Pakistan.' });
      expect(JSON.stringify(seen)).not.toContain('super_admin');
    }, 60_000);

    test('seller emails: real events queue one email each, only to the store owner, only after activation', async () => {
      const EmailJob = require('../models/emailJob');
      const EmailSettings = require('../models/emailSettings');
      const { SELLER_AUTOMATIONS, storageKey } = require('../services/email/automations');
      const { invalidateSettings } = require('../services/email/settingsStore');
      // Everything above ran with seller email off: nothing was queued, and
      // activating now must not backfill any of it.
      expect(await EmailJob.countDocuments({ category: 'seller' })).toBe(0);
      const savedSender = process.env.EMAIL_SELLERS_FROM;
      process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
      const now = new Date();
      await EmailSettings.updateOne({ key: 'v1' }, { $set: {
        active: true, activatedAt: now, activationCutoffAt: now, sellerActive: true, sellerActivatedAt: now, sellerActivationCutoffAt: now,
        ...Object.fromEntries(SELLER_AUTOMATIONS.map((item) => [`automations.${storageKey(item.key)}`, true])),
      } }, { upsert: true });
      invalidateSettings();
      const admin = (method, url) => request(app)[method](url).set('Cookie', adminCookie);
      const settle = () => new Promise((resolve) => { setTimeout(resolve, 150); });
      try {
        const seller = await onboardSeller({ email: 'mail-seller@fxh.test', storeName: 'Mail Test Looms' });
        const product = await sellerPublishedProduct(seller, { name: 'Mail Test Shawl', price: 1000, stock: 5 });
        const draft = ok(await seller.api('post', '/api/seller/products').send({ name: 'Mail Test Scarf', description: 'A well made product with full details for buyers.', price: 800, stock: 2, images: [productImage], categoryId: String(categoryId) }), 201).body.data;
        ok(await seller.api('post', `/api/seller/products/${draft.id}/submit`));
        ok(await admin('post', `/api/admin/marketplace/products/${draft.id}/decision`).send({ action: 'request_changes', note: 'Add the fabric details please.' }));

        const buyer = await customer('mail-buyer@fxh.test');
        const placed = ok(await checkout(buyer.token, [{ productId: String(product._id), quantity: 1 }]), 201);
        const sub = await SellerOrder.findOne({ merchantId: seller.merchant._id }).lean();
        ok(await admin('post', `/api/admin/marketplace/orders/${sub._id}/status`).send({ status: 'shipped', shipment: { courierName: 'M&P', trackingNumber: 'MP-778' } }));
        ok(await admin('post', `/api/admin/marketplace/orders/${sub._id}/status`).send({ status: 'delivered' }));
        const parent = await Order.findOne({ orderNumber: placed.body.orderNumber }).lean();
        ok(await admin('post', `/api/admin/marketplace/parent-orders/${parent.orderNumber}/cod-received`).send({ reference: 'MP-REM-MAIL', receivedAmount: parent.total }));
        ok(await admin('post', '/api/admin/marketplace/finance/release-due'));
        ok(await admin('post', '/api/admin/marketplace/finance/release-due')); // second run: no second email

        const wd = ok(await seller.api('post', '/api/seller/withdrawals').send({ amount: 500, idempotencyKey: 'wd-mail-0001' }), 201).body.data;
        ok(await seller.api('post', '/api/seller/withdrawals').send({ amount: 500, idempotencyKey: 'wd-mail-0001' })); // replay: no second email
        ok(await admin('post', `/api/admin/marketplace/withdrawals/${wd.id}/approve`));
        ok(await admin('post', `/api/admin/marketplace/withdrawals/${wd.id}/paid`).send({ transactionReference: 'IBFT-MAIL-4471' }));

        const ticket = ok(await seller.api('post', '/api/seller/tickets').field('category', 'payment_issue').field('subject', 'Payout timing').field('message', 'When will my payout arrive in my bank?'), 201).body.data;
        ok(await admin('post', `/api/admin/marketplace/tickets/${ticket.id}/messages`).send({ message: 'It was paid today.', status: 'resolved' }));
        ok(await seller.api('post', `/api/seller/tickets/${ticket.id}/messages`).field('message', 'Not received yet, please check.'));

        ok(await admin('post', `/api/admin/marketplace/merchants/${seller.merchant._id}/status`).send({ status: 'suspended', reason: 'Testing the suspension email flow.' }));
        ok(await admin('post', `/api/admin/marketplace/merchants/${seller.merchant._id}/status`).send({ status: 'active' }));
        await settle();

        const jobs = await EmailJob.find({ category: 'seller' }).lean();
        const templates = jobs.map((job) => job.templateId);
        for (const id of [
          'seller.application_received', 'seller.verification_completed', 'seller.application_approved', 'seller.product_submitted', 'seller.product_published',
          'seller.product_revision_required', 'seller.order_new', 'seller.order_fulfilment', 'seller.order_delivery', 'seller.settlement_pending', 'seller.settlement_released',
          'seller.withdrawal_requested', 'seller.withdrawal_approved', 'seller.withdrawal_completed', 'seller.ticket_received', 'seller.ticket_resolved', 'seller.ticket_reopened',
          'seller.store_suspended', 'seller.store_reactivated',
        ]) expect(templates).toContain(id);
        // Exactly once per event, and only for this seller's account email.
        for (const id of ['seller.order_new', 'seller.settlement_released', 'seller.withdrawal_requested', 'seller.application_received']) expect(templates.filter((t) => t === id)).toHaveLength(1);
        expect(new Set(jobs.map((job) => job.idempotencyKey)).size).toBe(jobs.length);
        expect(jobs.every((job) => job.to === 'mail-seller@fxh.test' && String(job.related.sellerUserId) === String(seller.user._id))).toBe(true);
        expect(jobs.every((job) => job.sender === 'sellers' && job.fromAddress === 'sellers@fastxhorizon.com' && job.replyTo === 'info@fastxhorizon.com')).toBe(true);
        // No customer data and no full bank numbers in seller email.
        const stored = JSON.stringify(jobs.map((job) => job.vars));
        for (const secret of ['mail-buyer@fxh.test', 'buyer@fxh.test', '03001112233', '1 Test Street', '0123456789012', 'PK36SCBL0000001123456702', 'IBFT-MAIL-4471']) expect(stored).not.toContain(secret);
        expect(stored).toContain('••••4471');
      } finally {
        await EmailSettings.updateOne({ key: 'v1' }, { $set: { active: false, sellerActive: false } });
        invalidateSettings();
        if (savedSender === undefined) delete process.env.EMAIL_SELLERS_FROM; else process.env.EMAIL_SELLERS_FROM = savedSender;
      }
    }, 120_000);

    test('35 switching the marketplace off hides third-party products but keeps the official store selling', async () => {
      ok(await request(app).patch('/api/admin/marketplace/settings').set('Cookie', adminCookie).send({ flags: { marketplaceEnabled: false } }));
      expect((await request(app).get(`/api/products/${productA._id}`)).status).toBe(404);
      ok(await request(app).get(`/api/products/${officialProduct._id}`));
      const { token } = await customer('buyer-off@fxh.test');
      ok(await checkout(token, [{ productId: String(officialProduct._id), quantity: 1 }]), 201);
      expect((await checkout(token, [{ productId: String(productA._id), quantity: 1 }])).status).toBe(400);
      expect((await sellerA.api('get', '/api/seller/products')).status).toBe(403);
      ok(await request(app).patch('/api/admin/marketplace/settings').set('Cookie', adminCookie).send({ flags: { marketplaceEnabled: true } }));
      ok(await request(app).get(`/api/products/${productA._id}`));
    }, 30_000);

    test('legacy admin order endpoint refuses marketplace orders; the 10 % commission is fixed', async () => {
      const order = await Order.findOne({ marketplace: true }).lean();
      expect((await request(app).patch(`/api/admin/orders/${order._id}`).set('Cookie', adminCookie).send({ status: 'cancelled' })).status).toBe(409);
      const before = await SellerOrder.findOne({ parentOrderId: order._id, merchantKind: 'third_party' }).lean();
      expect((await request(app).patch('/api/admin/marketplace/settings').set('Cookie', adminCookie).send({ commissionBps: 700, confirmCommissionChange: true })).status).toBe(400);
      // A different value stored directly in the database is ignored as well.
      await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: { commissionBps: 1500 } });
      require('../services/marketplace/settings').invalidate();
      expect(await require('../services/marketplace/settings').commissionBps()).toBe(1000);
      expect((await SellerOrder.findById(before._id).lean()).commissionMinor).toBe(before.commissionMinor);
      expect(before.lines.every((line) => line.commissionBps === 1000 && line.commissionMinor === money.commissionOf(line.grossMinor, 1000) && line.sellerNetMinor === line.grossMinor - line.commissionMinor)).toBe(true);
      await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: { commissionBps: 1000 } });
    });
  });
});

describe('Marketplace money (integer paisa)', () => {
  test('10 % of PKR 1,000 is PKR 100; 0 % official', () => {
    expect(money.commissionOf(money.toMinor(1000), 1000)).toBe(10000);
    expect(money.toMinor(1000) - money.commissionOf(money.toMinor(1000), 1000)).toBe(90000);
    expect(money.commissionOf(money.toMinor(1000), 0)).toBe(0);
  });
  test('rounding is half-up on paisa and never uses floats for results', () => {
    expect(money.commissionOf(5, 700)).toBe(0); // 0.35 paisa
    expect(money.commissionOf(8, 700)).toBe(1); // 0.56 paisa
    expect(money.toMinor(19.99)).toBe(1999);
    expect(money.toMinor(0.1 + 0.2)).toBe(30);
    expect(money.proportional(7000, 50000, 100000)).toBe(3500);
    expect(money.proportional(7001, 1, 3)).toBe(2334);
    expect(() => money.toMinor(-1)).toThrow();
    expect(() => money.commissionOf(1.5, 700)).toThrow();
    expect(money.formatPkr(123456)).toBe('PKR 1,234.56');
  });
});
