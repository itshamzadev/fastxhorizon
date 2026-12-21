/**
 * Stock per option, checkout rules, public data and error handling on a real
 * MongoDB. The database below is dropped:
 *
 *   STORE_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_store_test npx jest storeSafety
 */
process.env.JWT_SECRET = 'store-test-secret';
process.env.MEDIA_STORAGE_ROOT = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'fxh-store-media-'));
const URI = process.env.STORE_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_store_test';
const run = URI ? describe : describe.skip;

jest.mock('../middleware/adminAuth', () => ({
  requireAdminSession: (req, res, next) => { req.admin = { _id: '64b000000000000000000009', email: 'qa@example.test' }; next(); },
  requireAdminPermission: () => (req, res, next) => next(),
}));

require('../middleware/asyncErrors');
const fs = require('fs');
const path = require('path');
const sharp = require('sharp');
const express = require('express');
const request = require('supertest');
const mongoose = require('mongoose');
const jwt = require('jsonwebtoken');
const Product = require('../models/product');
const Order = require('../models/order');
const User = require('../models/user');
const PaymentConfiguration = require('../models/paymentConfiguration');
const StockSyncEvent = require('../models/stockSyncEvent');
const { errorHandler } = require('../middleware/quietApi');

const app = express();
app.use(express.json({ limit: '20mb' }));
app.use('/api/auth', require('../routes/auth'));
app.use('/api/account/addresses', require('../routes/addresses'));
app.use('/api/checkout', require('../routes/checkout'));
app.use('/api/products', require('../routes/products'));
app.use('/api/search', require('../routes/search'));
app.use('/api/wishlist', require('../routes/wishlist'));
app.use('/api/reviews', require('../routes/reviews'));
app.use('/api/admin/inventory', require('../routes/inventoryAdmin'));
app.use('/api/admin', require('../routes/admin'));
app.use(errorHandler);

const base = { description: 'Test product', price: 5500, status: 'active', category: 'Clothing', image: '/media/products/x.webp', images: ['/media/products/x.webp'], inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK' };
const option = (colour, stock, extra = {}) => ({ key: colour, options: { colour }, price: 5500, inventoryMode: 'NUMERIC', stock, availabilityStatus: stock > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK', ...extra });
let token;
// Orders need a signed-in customer.
const order = (items, extra = {}) => request(app).post('/api/checkout/create-order').set('x-auth-token', token).send({ name: 'Buyer', email: 'buyer@example.test', phone: '03001234567', shippingAddress: '1 Test Street, Lahore', paymentMethod: 'cod', items, ...extra });
const fresh = (product) => Product.findById(product._id).lean();
const colours = async (product) => Object.fromEntries((await fresh(product)).variants.map((variant) => [variant.key, [variant.stock, variant.availabilityStatus]]));

run('store safety', () => {
  jest.setTimeout(60000);

  beforeAll(async () => {
    if (new URL(URI).pathname.replace('/', '') !== TEST_DB) throw new Error(`Refusing to run: database must be ${TEST_DB}`);
    await mongoose.connect(URI);
    await mongoose.connection.db.dropDatabase();
    await Order.init();
    await PaymentConfiguration.create({ key: 'v1', codEnabled: true, ordersEnabled: true });
    const user = await User.create({ name: 'Buyer', email: 'buyer@example.test', password: 'not-used' });
    token = jwt.sign({ user: { id: String(user._id) } }, process.env.JWT_SECRET);
  });

  afterAll(async () => {
    fs.rmSync(process.env.MEDIA_STORAGE_ROOT, { recursive: true, force: true });
    if (mongoose.connection.readyState === 1) { await mongoose.connection.db.dropDatabase(); await mongoose.disconnect(); }
  });

  test('one colour cannot be sold more often than it exists, and it is then sold out', async () => {
    const suit = await Product.create({ ...base, name: 'Three Colour Suit', sku: 'T-COL-1', stock: 3, variants: [option('Black', 1), option('Camel', 1), option('Navy', 1)] });
    const [black, camel, navy] = suit.variants;
    const first = await order([{ productId: String(suit._id), variantId: String(black._id), quantity: 3 }]);
    expect(first.status).toBe(201);
    expect(first.body.items[0].quantity).toBe(1);
    expect((await fresh(suit)).stock).toBe(2);
    expect(await colours(suit)).toEqual({ Black: [0, 'OUT_OF_STOCK'], Camel: [1, 'IN_STOCK'], Navy: [1, 'IN_STOCK'] });

    const again = await order([{ productId: String(suit._id), variantId: String(black._id), quantity: 1 }]);
    expect(again.status).toBe(409);
    expect(again.body.error).toContain('Three Colour Suit');

    // Two colours in one order: one Stock Manager event with both pieces.
    const both = await order([camel, navy].map((variant) => ({ productId: String(suit._id), variantId: String(variant._id), quantity: 1 })));
    expect(both.status).toBe(201);
    expect((await fresh(suit))).toMatchObject({ stock: 0, availabilityStatus: 'OUT_OF_STOCK' });
    const events = await StockSyncEvent.find({ 'payload.orderNumber': both.body.orderNumber }).lean();
    expect(events.map((event) => event.payload.quantity)).toEqual([2]);
  });

  test('parallel orders for the last piece: exactly one succeeds', async () => {
    const suit = await Product.create({ ...base, name: 'Last Piece', sku: 'T-LAST-1', stock: 2, variants: [option('Red', 1), option('Blue', 1)] });
    const results = await Promise.all([1, 2, 3].map(() => order([{ productId: String(suit._id), variantId: String(suit.variants[0]._id), quantity: 1 }])));
    expect(results.map((res) => res.status).sort()).toEqual([201, 409, 409]);
    expect(await colours(suit)).toMatchObject({ Red: [0, 'OUT_OF_STOCK'], Blue: [1, 'IN_STOCK'] });
  });

  test('a failed order gives the stock and the in-stock label back', async () => {
    const good = await Product.create({ ...base, name: 'Good', sku: 'T-GOOD-1', stock: 1, variants: [option('A', 1), option('B', 0)] });
    const supplier = await Product.create({ ...base, name: 'Supplier item', sku: 'T-SUP-1', stock: 5, inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'OUT_OF_STOCK' });
    const res = await order([{ productId: String(good._id), variantId: String(good.variants[0]._id), quantity: 1 }, { productId: String(supplier._id), quantity: 1 }]);
    expect(res.status).toBe(409);
    expect(await fresh(good)).toMatchObject({ stock: 1, availabilityStatus: 'IN_STOCK' });
    expect(await colours(good)).toMatchObject({ A: [1, 'IN_STOCK'] });
    expect((await fresh(supplier)).stock).toBe(5);
  });

  test('a single option never blocks a product that the admin restocked', async () => {
    const suit = await Product.create({ ...base, name: 'Single', sku: 'T-ONE-1', stock: 1, variants: [option('Only', 1)] });
    const line = [{ productId: String(suit._id), variantId: String(suit.variants[0]._id), quantity: 1 }];
    expect((await order(line)).status).toBe(201);
    await Product.updateOne({ _id: suit._id }, { $set: { stock: 1, availabilityStatus: 'IN_STOCK' } });
    expect((await order(line)).status).toBe(201);
  });

  test('a removed option, a draft product and a product without a price cannot be ordered', async () => {
    const suit = await Product.create({ ...base, name: 'Two', sku: 'T-TWO-1', stock: 2, variants: [option('A', 1), option('B', 1, { enabled: false }), option('C', 1)] });
    for (const variantId of [String(suit.variants[1]._id), String(new mongoose.Types.ObjectId())]) {
      const res = await order([{ productId: String(suit._id), variantId, quantity: 1 }]);
      expect([res.status, res.body.code]).toEqual([409, 'option_unavailable']);
    }
    for (const [index, change] of [{ status: 'draft' }, { price: 0 }].entries()) {
      const hidden = await Product.create({ ...base, name: 'Hidden', sku: `T-HID-${index}`, stock: 2, ...change });
      expect((await order([{ productId: String(hidden._id), quantity: 1 }])).status).toBe(400);
    }
  });

  test('offline sale needs the option and reduces both stocks', async () => {
    const suit = await Product.create({ ...base, name: 'Counter Suit', sku: 'T-OFF-1', stock: 2, variants: [option('A', 1), option('B', 1)] });
    const sell = (extra) => request(app).post('/api/admin/inventory/offline-sales').send({ productId: String(suit._id), quantity: 1, sellingPrice: 5000, ...extra });
    expect((await sell({})).status).toBe(400);
    expect((await sell({ variantId: String(suit.variants[0]._id) })).status).toBe(201);
    expect((await fresh(suit)).stock).toBe(1);
    expect(await colours(suit)).toMatchObject({ A: [0, 'OUT_OF_STOCK'], B: [1, 'IN_STOCK'] });
    expect((await sell({ variantId: String(suit.variants[0]._id) })).status).toBe(409);
  });

  test('wishlist and search give public fields only, with the options', async () => {
    const secret = { confirmedSupplierCost: 1234, estimatedNetProfit: 999, supplierName: 'Secret Supplier', supplierKey: 'SECRET-1' };
    const suit = await Product.create({ ...base, name: 'Zarposh Suit', sku: 'T-WISH-1', stock: 1, variants: [option('A', 1)], ...secret });
    const draft = await Product.create({ ...base, name: 'Zarposh Draft', sku: 'T-WISH-2', stock: 1, status: 'draft' });
    const auth = (req) => req.set('x-auth-token', token);
    const added = await auth(request(app).post(`/api/wishlist/${suit._id}`));
    const merged = await auth(request(app).post('/api/wishlist/merge')).send({ productIds: [String(suit._id), String(draft._id)] });
    const list = await auth(request(app).get('/api/wishlist'));
    expect((await auth(request(app).post(`/api/wishlist/${draft._id}`))).status).toBe(404);
    expect(list.body.map((item) => item.name)).toEqual(['Zarposh Suit']);
    expect(list.body[0]).toMatchObject({ _id: String(suit._id), price: 5500, variants: [{ key: 'A' }], seller: { official: true } });
    const search = await request(app).get('/api/search?q=zarposh');
    expect(search.body.products).toHaveLength(1);
    expect(search.body.products[0]).toMatchObject({ sku: 'T-WISH-1', variants: [{ key: 'A', stock: 1 }] });
    for (const res of [added, merged, list, search]) expect(JSON.stringify(res.body).replace(/[0-9a-f]{24}|\d{4}-\d\d-\d\dT[\d:.]+Z/g, '')).not.toMatch(/1234|999|Secret Supplier|SECRET-1/);
  });

  test('recommendations never show archived or draft products', async () => {
    const shown = await Product.create({ ...base, name: 'Shown', sku: 'T-REC-0', category: 'Recs', stock: 1 });
    await Product.create({ ...base, name: 'Archived twin', sku: 'T-REC-1', category: 'Recs', stock: 1, status: 'archived' });
    await Product.create({ ...base, name: 'Draft twin', sku: 'T-REC-2', category: 'Recs', stock: 1, status: 'draft' });
    const similar = await request(app).get(`/api/products/${shown._id}/similar`);
    const group = await request(app).post('/api/products/recommendations').send({ ids: [String(shown._id)] });
    for (const res of [similar, group]) {
      expect(res.status).toBe(200);
      expect(res.body.length).toBeGreaterThan(0);
      expect(res.body.map((item) => item.name).join()).not.toMatch(/twin/);
    }
  });

  test('a malformed id gets an answer and the server keeps running', async () => {
    const silent = jest.spyOn(console, 'error').mockImplementation(() => {});
    expect((await request(app).patch('/api/reviews/not-an-id').set('x-auth-token', token).send({ rating: 5 })).status).toBe(404);
    expect((await request(app).get('/api/admin/inventory/products/not-an-id/history')).status).toBe(400);
    expect((await request(app).get('/api/admin/inventory/products').query({ search: '+92 (' })).status).toBe(200);
    expect((await request(app).get('/api/search?q=suit')).status).toBe(200);
    silent.mockRestore();
  });

  test('a product added in the admin panel shows its photo and has one code everywhere', async () => {
    await require('../models/category').create({ name: 'Clothing', slug: 'clothing' });
    const photo = async (background) => `data:image/png;base64,${(await sharp({ create: { width: 300, height: 300, channels: 3, background } }).png().toBuffer()).toString('base64')}`;
    const admin = (method, url, body) => request(app)[method](`/api/admin/products${url}`).send(body);
    const created = await admin('post', '', { name: 'Admin Shawl', category: 'Clothing', price: 1999, inventory: 4, status: 'active', image: await photo('#7a4b8c') });
    expect([created.status, created.body.message]).toEqual([201, undefined]);
    const { id, sku } = created.body.data;
    const first = (await request(app).get(`/api/products/${id}`)).body;
    expect(first.image).toMatch(/^\/media\/products\/[a-f0-9]{64}\.webp$/);
    expect(first.images).toEqual([first.image]);
    expect(first.sku).toBe(sku);
    expect(fs.existsSync(path.join(process.env.MEDIA_STORAGE_ROOT, 'products', path.basename(first.image)))).toBe(true);

    // A new main photo replaces the old one; the other photos stay.
    await Product.updateOne({ _id: id }, { $push: { images: '/media/products/second.webp' } });
    expect((await admin('patch', `/${id}`, { image: await photo('#118833') })).status).toBe(200);
    const second = (await request(app).get(`/api/products/${id}`)).body;
    expect(second.image).not.toBe(first.image);
    expect(second.images).toEqual([second.image, '/media/products/second.webp']);

    // Saving without a new photo changes nothing, and a broken file is refused.
    await admin('patch', `/${id}`, { price: 1500, image: second.image });
    expect((await request(app).get(`/api/products/${id}`)).body).toMatchObject({ price: 1500, images: second.images });
    expect((await admin('patch', `/${id}`, { image: `data:image/png;base64,${Buffer.from('broken').toString('base64')}` })).status).toBe(415);

    // Saved by an older version: only the main photo, no gallery.
    await Product.updateOne({ _id: id }, { $set: { images: [] } });
    expect((await request(app).get(`/api/products/${id}`)).body.image).toBe(second.image);
    expect((await request(app).get('/api/search?q=Admin+Shawl')).text).toContain(second.image);
  });

  test('sign-in ignores capital letters in the email and refuses a suspended account', async () => {
    const auth = (url, body) => request(app).post(`/api/auth/${url}`).send(body);
    expect((await auth('register', { name: 'Ali', email: 'Ali.Case@Example.test', password: 'secret12' })).status).toBe(200);
    expect((await auth('register', { name: 'Ali', email: 'ali.case@example.test', password: 'secret12' })).body.msg).toBe('User already exists');
    const signedIn = await auth('login', { email: 'ALI.case@example.test', password: 'secret12' });
    expect(signedIn.status).toBe(200);
    const me = () => request(app).get('/api/auth/me').set('x-auth-token', signedIn.body.token);
    expect((await me()).body.data).toMatchObject({ name: 'Ali', email: 'ali.case@example.test' });
    await User.collection.updateOne({ email: 'ali.case@example.test' }, { $unset: { status: 1 } });
    expect((await me()).status).toBe(200);
    await User.updateOne({ email: 'ali.case@example.test' }, { $set: { status: 'suspended' } });
    expect((await me()).status).toBe(401);
    expect((await auth('login', { email: 'ali.case@example.test', password: 'secret12' })).status).toBe(403);
  });

  test('password guessing is stopped for that account only', async () => {
    const login = (email, password) => request(app).post('/api/auth/login').send({ email, password });
    await request(app).post('/api/auth/register').send({ name: 'Guess', email: 'guess@example.test', password: 'secret12' });
    expect((await login('guess@example.test', { $ne: '' })).status).toBe(400);
    for (let attempt = 0; attempt < 10; attempt += 1) expect((await login('guess@example.test', 'wrong')).status).toBe(400);
    expect((await login('GUESS@example.test', 'secret12')).status).toBe(429);
    await request(app).post('/api/auth/register').send({ name: 'Free', email: 'free@example.test', password: 'secret12' });
    expect((await login('free@example.test', 'secret12')).status).toBe(200);
  });

  test('saved addresses: one default, private to their customer', async () => {
    const other = await User.create({ name: 'Other', email: 'other@example.test', password: 'not-used' });
    const otherToken = jwt.sign({ user: { id: String(other._id) } }, process.env.JWT_SECRET);
    const api = (method, url = '', body, as = token) => request(app)[method](`/api/account/addresses${url}`).set('x-auth-token', as).send(body);
    const home = { name: 'Buyer', phone: '0300 1234567', address: 'House 1, Street 2', city: 'Lahore' };
    expect((await request(app).get('/api/account/addresses')).status).toBe(401);
    expect((await api('get')).body.data).toEqual([]);
    expect((await api('post', '', { ...home, phone: 'abc' })).status).toBe(400);
    const first = await api('post', '', home);
    expect(first.status).toBe(201);
    expect(first.body.data).toEqual([{ id: first.body.id, ...home, isDefault: true }]);
    const second = await api('post', '', { ...home, address: 'Office 5' });
    const defaults = (res) => res.body.data.map((item) => item.isDefault);
    expect(defaults(second)).toEqual([true, false]);
    expect(defaults(await api('post', `/${second.body.id}/default`))).toEqual([false, true]);
    expect((await api('put', `/${first.body.id}`, { ...home, city: 'Multan' })).body.data[0]).toMatchObject({ city: 'Multan', isDefault: false });
    // Another customer sees and changes nothing.
    expect((await api('get', '', undefined, otherToken)).body.data).toEqual([]);
    expect((await api('put', `/${first.body.id}`, home, otherToken)).status).toBe(404);
    expect((await api('delete', `/${first.body.id}`, undefined, otherToken)).status).toBe(404);
    // Deleting the default hands it to the remaining address.
    expect((await api('delete', `/${second.body.id}`)).body.data).toMatchObject([{ id: first.body.id, isDefault: true }]);
  });

  test('a supplier product marked out of stock by the admin stays out of stock', async () => {
    const item = await Product.create({ ...base, name: 'Supplier Ring', sku: 'T-SUP-ADMIN', stock: 0, inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER' });
    const save = (availabilityStatus) => request(app).patch(`/api/admin/products/${item._id}`).send({ inventoryMode: 'SUPPLIER_BASED', availabilityStatus, inventory: 0 });
    expect((await save('OUT_OF_STOCK')).status).toBe(200);
    expect((await fresh(item)).availabilityStatus).toBe('OUT_OF_STOCK');
    expect((await order([{ productId: String(item._id), quantity: 1 }])).status).toBe(409);
    await save('AVAILABLE_TO_ORDER');
    expect((await fresh(item)).availabilityStatus).toBe('AVAILABLE_TO_ORDER');
  });
});
