const express = require('express');
const request = require('supertest');

jest.mock('../models/customerMessage', () => ({ create: jest.fn(async (doc) => ({ _id: 'm1', ...doc })) }));
jest.mock('../models/product', () => ({ findById: jest.fn(() => ({ select: () => ({ lean: async () => ({ _id: '64b000000000000000000001', name: 'Ring', sku: 'FXH-FXH-AT-0001' }) }) })) }));
jest.mock('../services/adminNotifications', () => ({ enqueueAdminNotification: jest.fn(async () => null) }));
jest.mock('../models/newsletterSubscriber', () => ({}));

const CustomerMessage = require('../models/customerMessage');
const mailer = require('../services/mailer');

function supportApp() {
  const app = express();
  app.use(express.json());
  app.use('/api/support', require('../routes/support'));
  return app;
}

describe('POST /api/support/messages', () => {
  beforeEach(() => CustomerMessage.create.mockClear());

  test('stores a valid product question with the product SKU', async () => {
    const res = await request(supportApp()).post('/api/support/messages').send({ name: 'Ayesha', email: 'a@example.com', topic: 'Product question', message: 'Is this available in gold?', productId: '64b000000000000000000001' });
    expect(res.status).toBe(201);
    expect(res.body.data.reference).toMatch(/^MSG-\d{6}-[0-9A-F]{6}$/);
    const saved = CustomerMessage.create.mock.calls[0][0];
    expect(saved.product.sku).toBe('FXH-FXH-AT-0001');
    expect(saved.topic).toBe('Product question');
  });

  test('requires a way to reply and a message', async () => {
    const res = await request(supportApp()).post('/api/support/messages').send({ name: 'Ali', message: 'Hello there' });
    expect(res.status).toBe(400);
    expect(res.body.errors.email).toBeTruthy();
    expect(CustomerMessage.create).not.toHaveBeenCalled();
  });

  test('silently drops honeypot submissions', async () => {
    const res = await request(supportApp()).post('/api/support/messages').send({ name: 'Bot', email: 'b@example.com', message: 'spam spam', website: 'http://spam' });
    expect(res.status).toBe(202);
    expect(CustomerMessage.create).not.toHaveBeenCalled();
  });

  test('unknown topics fall back to "Something else"', async () => {
    await request(supportApp()).post('/api/support/messages').set('X-Forwarded-For', '10.0.0.9').send({ name: 'Sara', phone: '03001234567', topic: '<script>', message: 'Need help please' });
    expect(CustomerMessage.create.mock.calls[0][0].topic).toBe('Something else');
  });
});

describe('mailer configuration', () => {
  const keys = ['SMTP_HOST', 'SMTP_PORT', 'SMTP_USER', 'SMTP_PASS', 'MAIL_FROM'];
  const saved = {};
  beforeEach(() => keys.forEach((key) => { saved[key] = process.env[key]; delete process.env[key]; }));
  afterEach(() => keys.forEach((key) => { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }));

  test('reports missing settings and refuses to send', async () => {
    expect(mailer.isMailConfigured()).toBe(false);
    expect(mailer.mailStatus().missing).toEqual(keys);
    await expect(mailer.sendMail({ to: 'x@example.com', subject: 's', text: 't' })).rejects.toMatchObject({ code: 'mail_not_configured' });
  });

  test('is configured only when every value is present, without exposing the password', () => {
    Object.assign(process.env, { SMTP_HOST: 'smtp.example.com', SMTP_PORT: '587', SMTP_USER: 'u', SMTP_PASS: 'secret', MAIL_FROM: 'Shop <shop@example.com>' });
    expect(mailer.isMailConfigured()).toBe(true);
    expect(JSON.stringify(mailer.mailStatus())).not.toContain('secret');
  });

  test('textToHtml escapes HTML', () => {
    expect(mailer.textToHtml('<b>hi</b>')).toContain('&lt;b&gt;hi&lt;/b&gt;');
  });
});

describe('newsletter unsubscribe links', () => {
  test('signature is stable, id-specific and works without stored tokens', () => {
    process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret';
    const { unsubscribeSignature, unsubscribeUrl } = require('../routes/newsletter');
    const a = unsubscribeSignature('64b000000000000000000001');
    expect(a).toHaveLength(40);
    expect(unsubscribeSignature('64b000000000000000000001')).toBe(a);
    expect(unsubscribeSignature('64b000000000000000000002')).not.toBe(a);
    expect(unsubscribeUrl('64b000000000000000000001')).toContain(`sig=${a}`);
  });

  test('campaign emails carry a one-click unsubscribe header and escaped body', () => {
    const { renderEmail, audienceFilter } = require('../services/newsletterCampaigns');
    const email = renderEmail({ subject: 'Launch', body: 'Hello <friends>' }, '64b000000000000000000001');
    expect(email.headers['List-Unsubscribe']).toMatch(/newsletter\/unsubscribe\?id=/);
    expect(email.html).toContain('Hello &lt;friends&gt;');
    expect(audienceFilter('perfume-launch')).toEqual({ status: 'confirmed', $or: [{ interests: 'perfume-launch' }, { source: 'perfume-launch' }] });
    expect(audienceFilter('all')).toEqual({ status: 'confirmed' });
  });
});
