/** Admin app sign-in, against a real database. Runs only with MOBILE_AUTH_TEST_MONGO_URI set. */
const bcrypt = require('bcryptjs');
const express = require('express');
const mongoose = require('mongoose');
const request = require('supertest');

const uri = process.env.MOBILE_AUTH_TEST_MONGO_URI;
const suite = uri ? describe : describe.skip;

suite('admin app sign-in', () => {
  const env = { ...process.env };
  let app; let Admin; let Session; let security; let secret;
  const email = 'app@example.com';
  const deviceId = 'device-0001';
  const post = (path, body) => request(app).post(`/api/mobile${path}`).send(body);
  const mfaCode = () => security.totpCode(secret, Math.floor(Date.now() / 30000));
  const login = (extra) => post('/auth/login', { email, password: 'correct-password', deviceId, ...extra });
  const refresh = (refreshToken) => post('/auth/refresh', { refreshToken, deviceId });

  beforeAll(async () => {
    process.env.JWT_SECRET = 'mobile-test';
    process.env.ADMIN_TOTP_ENCRYPTION_KEY = 'mobile-test-only';
    if (!/_test(\?|$)/.test(uri)) throw new Error('Use a database whose name ends in _test.');
    await mongoose.connect(uri);
    Admin = require('../models/admin'); Session = require('../models/adminDeviceSession');
    security = require('../services/adminSecurity');
    app = express(); app.use(express.json()); app.use('/api/mobile', require('../routes/mobile'));
  });
  beforeEach(async () => {
    await mongoose.connection.db.dropDatabase();
    secret = security.generateTotpSecret();
    await Admin.create({ name: 'App', email, passwordHash: await bcrypt.hash('correct-password', 4), role: 'super_admin', mfaSecretEncrypted: security.encryptSecret(secret), recoveryCodeHashes: [await bcrypt.hash('FXH-AAAA', 4), await bcrypt.hash('FXH-BBBB', 4)] });
  });
  afterAll(async () => { if (mongoose.connection.db) await mongoose.connection.db.dropDatabase(); await mongoose.disconnect(); process.env = env; });

  test('password and authenticator code are both needed', async () => {
    expect((await login()).body.code).toBe('invalid_mfa');
    expect((await login({ mfaCode: mfaCode(), password: 'wrong-password' })).body.code).toBe('invalid_credentials');
    const ok = await login({ mfaCode: mfaCode() });
    expect(ok.status).toBe(200);
    expect((await request(app).get('/api/mobile/auth/me').set('Authorization', `Bearer ${ok.body.accessToken}`)).body.user.email).toBe(email);
  });

  test('guessing is stopped after 8 attempts, even with the right code afterwards', async () => {
    for (let i = 0; i < 8; i += 1) expect((await login({ mfaCode: '000000', password: 'wrong-password' })).status).toBe(401);
    const blocked = await login({ mfaCode: mfaCode() });
    expect(blocked.status).toBe(429);
    expect(Number(blocked.headers['retry-after'])).toBeGreaterThan(0);
  });

  test('a recovery code works once, also when sent twice at the same time', async () => {
    const both = await Promise.all([login({ recoveryCode: 'fxh-aaaa' }), login({ recoveryCode: 'FXH-AAAA', deviceId: 'device-0002' })]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 401]);
    expect((await login({ recoveryCode: 'FXH-AAAA' })).status).toBe(401);
    expect((await login({ recoveryCode: 'FXH-BBBB' })).status).toBe(200);
  });

  test('the phone stays signed in: a year from the last use, and after a lost reply', async () => {
    const first = (await login({ mfaCode: mfaCode() })).body.refreshToken;
    await Session.updateOne({}, { $set: { expiresAt: new Date(Date.now() + 1000 * 60) } });
    const lost = await refresh(first);
    expect(lost.status).toBe(200);
    expect((await Session.findOne()).expiresAt.getTime()).toBeGreaterThan(Date.now() + 364 * 86400000);
    const again = await refresh(first); // the phone never saw `lost`
    expect(again.status).toBe(200);
    expect((await refresh(again.body.refreshToken)).status).toBe(200);
    expect((await refresh(first)).status).toBe(401); // old tokens are dead once the new one is used
  });

  test('a scanned code shows its product, only to a signed-in administrator, and leaves stock alone', async () => {
    const Product = require('../models/product'); const Unit = require('../models/productUnit');
    const tags = require('../config/printed-tags.json');
    const [tag, other] = tags;
    const variantId = new mongoose.Types.ObjectId(tag.variantId);
    await Product.collection.insertOne({ _id: new mongoose.Types.ObjectId(tag.productId), name: 'Suit', brand: 'B', sku: 'OLD-SKU', price: 3000, compareAtPrice: 3700, stock: 1, inventoryMode: 'NUMERIC', status: 'active', image: '/media/a.webp', images: ['/media/a.webp', '/media/b.webp'], description: 'Short', longDescription: 'Shirt 2.75 m', categoryPath: ['Clothing', 'Women'], specifications: [{ label: 'Fabric', value: 'Dhanak', unit: '' }, { label: 'Weight', value: '2', unit: 'kg' }], variants: [{ _id: variantId, sku: 'OLD-SKU', price: 3000, compareAtPrice: 3700, stock: 1, inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', enabled: true, options: { Color: 'Red' }, images: [] }] });
    const { accessToken } = (await login({ mfaCode: mfaCode() })).body;
    const scan = (number, token = accessToken) => request(app).get(`/api/mobile/units/${number}`).set('Authorization', `Bearer ${token}`);
    expect((await scan(tag.first, 'none')).status).toBe(401);
    const results = await Promise.all([1, 2, 3].map(() => scan(tag.first)));
    for (const { status, body } of results) {
      expect(status).toBe(200);
      expect(body.data).toMatchObject({ number: tag.first, status: 'AVAILABLE', product: { name: 'Suit', sku: 'OLD-SKU', option: 'Red', price: 3000, originalPrice: 3700, stock: 1, onWebsite: true, images: ['/media/a.webp', '/media/b.webp'], category: 'Clothing › Women', description: 'Shirt 2.75 m', details: [{ label: 'Fabric', value: 'Dhanak' }, { label: 'Weight', value: '2 kg' }] } });
    }
    expect(await Unit.countDocuments()).toBe(1);
    // A renamed SKU and a new price show on the same tag.
    await Product.collection.updateOne({}, { $set: { 'variants.0.sku': 'NEW-SKU', 'variants.0.price': 2500 } });
    expect((await scan(tag.first)).body.data.product).toMatchObject({ sku: 'NEW-SKU', price: 2500, stock: 1 });
    expect((await scan(other.first)).body).toMatchObject({ code: 'unit_product_missing', message: expect.stringContaining(other.sku) });
    expect((await scan(20261221)).body.code).toBe('unit_unknown');
    for (const bad of ['0', 'abc', '4294967296', '1.5']) expect((await scan(bad)).status).toBe(422);
    await Admin.updateOne({}, { $set: { role: 'admin', permissions: ['orders.read'] } });
    expect((await scan(tag.first)).status).toBe(403);
  });

  test('printed tag numbers never overlap', () => {
    const numbers = require('../config/printed-tags.json').flatMap((tag) => Array.from({ length: tag.pieces }, (_, i) => tag.first + i));
    expect(new Set(numbers).size).toBe(numbers.length);
  });

  test('sign out and suspension end the session', async () => {
    const token = (await login({ mfaCode: mfaCode() })).body.refreshToken;
    await Admin.updateOne({}, { $set: { status: 'suspended' } });
    expect((await refresh(token)).status).toBe(401);
    await Admin.updateOne({}, { $set: { status: 'active' } });
    expect((await post('/auth/logout', { refreshToken: token })).status).toBe(204);
    expect((await refresh(token)).status).toBe(401);
  });
});
