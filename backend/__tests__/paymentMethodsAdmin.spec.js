const express = require('express');
const request = require('supertest');

jest.mock('../middleware/adminAuth', () => ({
  requireAdminSession: (req, res, next) => { req.admin = { _id: 'admin1', email: 'qa@example.test' }; next(); },
  requireAdminPermission: () => (req, res, next) => next(),
}));
jest.mock('../models/adminAuditLog', () => ({ create: jest.fn().mockResolvedValue({}) }));

const PaymentConfiguration = require('../models/paymentConfiguration');
const { adminRouter, publicRouter } = require('../routes/payments');
const { validateProof } = require('../services/manualPayments');

const app = express();
app.use(express.json());
app.use('/api/admin/payments', adminRouter);
app.use('/api/payments', publicRouter);
const base = '/api/admin/payments/methods';
const jazz = { name: 'JazzCash QR', provider: 'jazzcash', accountType: 'PERSONAL_WALLET', accountTitle: 'Test Holder', mobileNumber: '0300 1234567' };

let config;
beforeEach(() => {
  delete process.env.ALLOW_UNVERIFIED_PAYMENT_METHODS;
  config = new PaymentConfiguration({ key: 'v1', manualEnabled: true, codEnabled: true, automaticEnabled: true, manualMethods: [] });
  config.save = jest.fn(async () => { await config.validate(); });
  jest.spyOn(PaymentConfiguration, 'findOne').mockImplementation(async () => config);
  jest.spyOn(PaymentConfiguration, 'findOneAndUpdate').mockImplementation(() => ({ lean: async () => config.toObject() }));
});
afterEach(() => jest.restoreAllMocks());

test('a new method starts hidden, then shows at checkout once verified and enabled', async () => {
  const created = await request(app).post(base).send({ ...jazz, enabled: true, detailsVerified: true });
  expect(created.status).toBe(201);
  expect(created.body.data).toMatchObject({ key: 'jazzcash-qr', enabled: false, detailsVerified: false, mobileNumber: '03001234567', order: 0 });
  expect((await request(app).get('/api/payments/config')).body.data.manual.methods).toEqual([]);

  expect((await request(app).patch(`${base}/jazzcash-qr`).send({ detailsVerified: true, enabled: true })).status).toBe(200);
  const live = (await request(app).get('/api/payments/config')).body.data;
  expect(live.manual.methods.map((item) => item.key)).toEqual(['jazzcash-qr']);
  expect(live.automatic.enabled).toBe(false); // card stays "Coming soon"
  expect(live.charges).toEqual({ codDelivery: 500, onlineDelivery: 300, taxPercent: 2 });
  const evidence = [{ fieldId: 'paymentScreenshot', name: 'r.png', mimeType: 'image/png', data: `data:image/png;base64,${Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1]).toString('base64')}` }];
  expect(validateProof(config.toObject().manualMethods[0], { transactionId: 'TID1234567', senderName: 'Ali Khan' }, evidence).reference).toBe('TID1234567');
  expect(validateProof(config.toObject().manualMethods[0], { transactionId: 'TID7654321', senderName: 'Ali Khan' }, []).reference).toBe('TID7654321');
});

test('invalid and duplicate methods are refused', async () => {
  expect((await request(app).post(base).send({ ...jazz, accountTitle: '' })).status).toBe(400);
  expect((await request(app).post(base).send({ ...jazz, mobileNumber: '' })).status).toBe(400);
  expect((await request(app).post(base).send({ ...jazz, iban: 'PK00BAD' })).status).toBe(400);
  expect((await request(app).post(base).send(jazz)).status).toBe(201);
  expect((await request(app).post(base).send(jazz)).status).toBe(409);
});

test('deleting a method removes it and closes the gap in the order', async () => {
  for (const name of ['UBL Bank', 'Easypaisa', 'JazzCash']) await request(app).post(base).send({ ...jazz, name });
  expect((await request(app).delete(`${base}/easypaisa`)).status).toBe(200);
  expect(config.manualMethods.map((item) => [item.key, item.order])).toEqual([['ubl-bank', 0], ['jazzcash', 1]]);
  expect((await request(app).delete(`${base}/easypaisa`)).status).toBe(404);
});

test('a method saved before the account fields existed still opens in the admin panel', async () => {
  PaymentConfiguration.findOneAndUpdate.mockImplementation(() => ({ lean: async () => ({ key: 'v1', manualMethods: [{ key: 'easypaisa', name: 'Easypaisa', enabled: true, instructions: 'Send here', order: 0, version: 1, fields: [] }] }) }));
  const [method] = (await request(app).get('/api/admin/payments/config')).body.data.manualMethods;
  expect(method).toMatchObject({ key: 'easypaisa', enabled: true, accountType: '', accountTitle: '', accountNumber: '', iban: '', detailsVerified: false });
  expect(method.readinessProblems).toContain('Account title is required.');
});
