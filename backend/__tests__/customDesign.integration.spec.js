/**
 * Custom design (customer artwork) end-to-end tests against an isolated local
 * MongoDB: upload → cart line → order → admin download.
 *
 *   CUSTOM_DESIGN_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_customdesign_test npx jest customDesign.integration
 *
 * The suite refuses any other database name and drops only that database.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const URI = process.env.CUSTOM_DESIGN_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_customdesign_test';
const run = URI ? describe : describe.skip;
const STORAGE = fs.mkdtempSync(path.join(os.tmpdir(), 'fxh-designs-'));

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'design-test-secret', EMAIL_ENABLED: 'false', PINECONE_API_KEY: '', PINECONE_HOST: '',
  TIKTOK_EVENTS_API_ACCESS_TOKEN: '', TIKTOK_PIXEL_ID: '', META_CAPI_ENABLED: 'false', FIREBASE_NOTIFICATIONS_ENABLED: 'false',
  RATE_LIMIT_STORE: 'memory', CUSTOM_DESIGN_STORAGE_ROOT: STORAGE,
});

jest.mock('../middleware/adminAuth', () => ({
  requireAdminSession: (req, res, next) => { req.admin = { _id: 'admin1', email: 'qa@example.test' }; next(); },
  requireAdminPermission: () => (req, res, next) => next(),
}));

const express = require('express');
const request = require('supertest');
const sharp = require('sharp');
const mongoose = require('mongoose');
const Product = require('../models/product');
const Order = require('../models/order');
const CustomDesign = require('../models/customDesign');
const PaymentConfiguration = require('../models/paymentConfiguration');

const app = express();
app.use(express.json({ limit: '20mb' }));
app.use('/api/checkout', require('../routes/checkout'));
app.use('/api/custom-designs', require('../routes/customDesigns').publicRouter);
app.use('/api/admin/custom-designs', require('../routes/customDesigns').adminRouter);

let mug;
let plain;
let bigPng;
let smallJpg;

const customer = { name: 'Test Buyer', email: 'buyer@example.test', phone: '03001234567', shippingAddress: 'House 1, Street 2, Lahore', paymentMethod: 'cod' };
const token = require('jsonwebtoken').sign({ user: { id: '64b000000000000000000001' } }, process.env.JWT_SECRET);
const order = (items, extra = {}) => request(app).post('/api/checkout/create-order').set('x-auth-token', token).send({ ...customer, items, ...extra });
const uploadFile = (buffer, name) => request(app).post('/api/custom-designs').attach('image', buffer, name);

run('custom design orders', () => {
  jest.setTimeout(60000);

  beforeAll(async () => {
    if (new URL(URI).pathname.replace('/', '') !== TEST_DB) throw new Error(`Refusing to run: database must be ${TEST_DB}`);
    await mongoose.connect(URI);
    await mongoose.connection.db.dropDatabase();
    await PaymentConfiguration.create({ key: 'v1', codEnabled: true, manualEnabled: false, automaticEnabled: false, ordersEnabled: true });
    const base = { description: 'Test product', price: 700, currency: 'PKR', status: 'active', productType: 'PHYSICAL', category: 'Personalized Gifts', image: '/media/products/x.webp', images: ['/media/products/x.webp'] };
    mug = await Product.create({ ...base, name: 'Test Custom Mug', sku: 'FXH-TEST-MUG-0001', inventoryMode: 'SUPPLIER_BASED', availabilityStatus: 'AVAILABLE_TO_ORDER', stock: 0, customDesign: { enabled: true, allowWhatsApp: true } });
    plain = await Product.create({ ...base, name: 'Test Plain Item', sku: 'FXH-TEST-PLN-0001', inventoryMode: 'NUMERIC', availabilityStatus: 'IN_STOCK', stock: 5 });
    bigPng = await sharp({ create: { width: 2400, height: 1000, channels: 3, background: '#3366cc' } }).png().toBuffer();
    smallJpg = await sharp({ create: { width: 400, height: 300, channels: 3, background: '#cc3333' } }).jpeg({ quality: 90 }).toBuffer();
  });

  afterAll(async () => {
    if (mongoose.connection.readyState === 1) { await mongoose.connection.db.dropDatabase(); await mongoose.disconnect(); }
    fs.rmSync(STORAGE, { recursive: true, force: true });
  });

  test('upload keeps the original byte-for-byte and flags low resolution', async () => {
    const res = await uploadFile(bigPng, 'logo.png');
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ width: 2400, height: 1000, bytes: bigPng.length, lowResolution: false, mimeType: 'image/png', originalName: 'logo.png' });
    const saved = await CustomDesign.findOne({ token: res.body.data.token }).lean();
    expect(fs.readFileSync(path.join(STORAGE, saved.storagePath)).equals(bigPng)).toBe(true);
    const preview = await request(app).get(res.body.data.previewUrl.replace(/^\/api/, '/api'));
    expect(preview.status).toBe(200);
    expect(preview.headers['content-type']).toBe('image/webp');

    const small = await uploadFile(smallJpg, 'small.jpg');
    expect(small.status).toBe(201);
    expect(small.body.data.lowResolution).toBe(true);
  });

  test('upload rejects files that are not images', async () => {
    const res = await uploadFile(Buffer.from('%PDF-1.4 not an image'), 'design.pdf');
    expect(res.status).toBe(415);
  });

  test('a customizable product cannot be ordered without a design', async () => {
    const res = await order([{ productId: String(mug._id), quantity: 1 }]);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('design_required');
  });

  test('an unknown upload token is refused', async () => {
    const res = await order([{ productId: String(mug._id), quantity: 1, customDesign: { method: 'upload', token: 'A'.repeat(32) } }]);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('design_missing');
  });

  test('order with an uploaded design and a WhatsApp design keeps separate lines and locks the upload', async () => {
    const up = await uploadFile(bigPng, 'company-logo.png');
    const token = up.body.data.token;
    const res = await order([
      { productId: String(mug._id), quantity: 12, customDesign: { method: 'upload', token } },
      { productId: String(mug._id), quantity: 2, customDesign: { method: 'whatsapp' } },
      { productId: String(plain._id), quantity: 1, customDesign: { method: 'whatsapp' } },
    ]);
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ subtotal: 700 * 15, shipping: 500, tax: 210, total: 11210 });
    const saved = await Order.findOne({ orderNumber: res.body.orderNumber }).lean();
    const mugLines = saved.items.filter(item => String(item.productId) === String(mug._id));
    expect(mugLines).toHaveLength(2);
    const uploaded = mugLines.find(item => item.customDesign?.method === 'upload');
    expect(uploaded.quantity).toBe(12);
    expect(uploaded.customDesign).toMatchObject({ originalName: 'company-logo.png', width: 2400, height: 1000 });
    expect(mugLines.find(item => item.customDesign?.method === 'whatsapp').quantity).toBe(2);
    // A design sent with an ordinary product is ignored.
    expect(saved.items.find(item => String(item.productId) === String(plain._id)).customDesign).toBeUndefined();

    const design = await CustomDesign.findOne({ token }).lean();
    expect(String(design.orderId)).toBe(String(saved._id));
    expect(design.orderNumber).toBe(saved.orderNumber);

    // The same upload cannot be used for a second order.
    const again = await order([{ productId: String(mug._id), quantity: 1, customDesign: { method: 'upload', token } }]);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('design_used');

    // Admin downloads the exact original file.
    const download = await request(app).get(`/api/admin/custom-designs/${design._id}/original`).buffer(true).parse((r, cb) => { const chunks = []; r.on('data', c => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); });
    expect(download.status).toBe(200);
    expect(download.headers['content-disposition']).toContain(`${saved.orderNumber}-design.png`);
    expect(Buffer.compare(download.body, bigPng)).toBe(0);
  });

  test('WhatsApp is refused when the product requires an upload', async () => {
    await Product.updateOne({ _id: mug._id }, { $set: { 'customDesign.allowWhatsApp': false } });
    const res = await order([{ productId: String(mug._id), quantity: 1, customDesign: { method: 'whatsapp' } }]);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('design_upload_required');
    await Product.updateOne({ _id: mug._id }, { $set: { 'customDesign.allowWhatsApp': true } });
  });
});
