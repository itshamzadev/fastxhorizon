const fs = require('fs');
const os = require('os');
const path = require('path');
const express = require('express');
const request = require('supertest');
const sharp = require('sharp');

jest.mock('../middleware/adminAuth', () => ({
  requireAdminSession: (req, res, next) => { req.admin = { _id: 'admin1', email: 'qa@example.test' }; next(); },
  requireAdminPermission: () => (req, res, next) => next(),
}));
jest.mock('../models/paymentConfiguration', () => ({ findOne: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/adminAuditLog', () => ({ create: jest.fn().mockResolvedValue({}) }));

const PaymentConfiguration = require('../models/paymentConfiguration');
const AdminAuditLog = require('../models/adminAuditLog');
const { adminRouter } = require('../routes/payments');
const { publicMethod } = require('../services/manualPayments');

let mediaRoot;
let method;
let config;

function makeMethod() {
  const m = {
    key: 'easypaisa-qr', name: 'Easypaisa QR', enabled: true, detailsVerified: true, detailsVerifiedAt: new Date(), detailsVerifiedBy: 'someone',
    version: 1, qrImageUrl: '', accountTitle: 'Test Holder', mobileNumber: '03001234567', channel: 'MANUAL_TRANSFER', fields: [],
  };
  m.toObject = () => ({ ...m });
  return m;
}

const app = express();
app.use(express.json({ limit: '5mb' }));
app.use('/api/admin/payments', adminRouter);

async function pngDataUrl() {
  const png = await sharp({ create: { width: 64, height: 64, channels: 3, background: '#000' } }).png().toBuffer();
  return `data:image/png;base64,${png.toString('base64')}`;
}

beforeEach(() => {
  mediaRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'fxh-qr-'));
  process.env.MEDIA_STORAGE_ROOT = mediaRoot;
  method = makeMethod();
  config = { manualMethods: [method], save: jest.fn().mockResolvedValue(undefined) };
  PaymentConfiguration.findOne.mockResolvedValue(config);
  AdminAuditLog.create.mockClear();
});

afterEach(() => { fs.rmSync(mediaRoot, { recursive: true, force: true }); delete process.env.MEDIA_STORAGE_ROOT; });

describe('payment method QR codes', () => {
  test('upload stores a lossless PNG and requires re-verification', async () => {
    const res = await request(app).post('/api/admin/payments/methods/easypaisa-qr/qr').send({ dataUrl: await pngDataUrl() });
    expect(res.status).toBe(200);
    expect(method.qrImageUrl).toMatch(/^\/media\/payment-qr\/[a-f0-9]{64}\.png$/);
    expect(fs.existsSync(path.join(mediaRoot, 'payment-qr', path.basename(method.qrImageUrl)))).toBe(true);
    expect(method.detailsVerified).toBe(false);
    expect(method.enabled).toBe(false);
    expect(method.version).toBe(2);
    expect(config.save).toHaveBeenCalled();
    expect(AdminAuditLog.create).toHaveBeenCalledWith(expect.objectContaining({ action: 'payment_method_qr_updated' }));
  });

  test('rejects a file whose contents do not match its declared type', async () => {
    const fake = `data:image/png;base64,${Buffer.from('not an image at all').toString('base64')}`;
    const res = await request(app).post('/api/admin/payments/methods/easypaisa-qr/qr').send({ dataUrl: fake });
    expect(res.status).toBe(400);
    expect(method.qrImageUrl).toBe('');
    expect(method.detailsVerified).toBe(true);
  });

  test('unknown method returns 404', async () => {
    const res = await request(app).post('/api/admin/payments/methods/nope/qr').send({ dataUrl: await pngDataUrl() });
    expect(res.status).toBe(404);
  });

  test('remove clears the QR and requires re-verification', async () => {
    method.qrImageUrl = '/media/payment-qr/abc.png';
    const res = await request(app).delete('/api/admin/payments/methods/easypaisa-qr/qr');
    expect(res.status).toBe(200);
    expect(method.qrImageUrl).toBe('');
    expect(method.detailsVerified).toBe(false);
    expect(method.enabled).toBe(false);
  });

  test('the public method view includes the QR url', () => {
    expect(publicMethod({ ...makeMethod(), qrImageUrl: '/media/payment-qr/x.png' }).qrImageUrl).toBe('/media/payment-qr/x.png');
    expect(publicMethod(makeMethod()).qrImageUrl).toBe('');
  });
});
