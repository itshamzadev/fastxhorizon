/**
 * Seller email automation end to end against an isolated local MongoDB:
 * Email Management API (activation, authorization, tests), the queue gate
 * (cutoff, per-event switch, idempotency), recipient isolation and the
 * worker (sender, Reply-To, retries, emergency stop). Nothing is sent: the
 * transport is replaced by an in-memory fake.
 *
 *   SELLER_EMAIL_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_selleremail_test npm test -- sellerEmail.integration
 *
 * The suite refuses to run against any other database name.
 */
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

const URI = process.env.SELLER_EMAIL_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_selleremail_test';
const run = URI ? describe : describe.skip;

const savedEnv = { ...process.env };
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-secret';
process.env.EMAIL_TRANSPORT = 'capture';
process.env.EMAIL_WORKER_ENABLED = 'false';
process.env.PUBLIC_SITE_URL = 'https://fastxhorizon.com';
delete process.env.EMAIL_TEST_RECIPIENTS;
delete process.env.EMAIL_SELLERS_FROM;
delete process.env.EMAIL_SELLERS_FALLBACK_IDENTITY;

let mockCurrentAdmin = null;
jest.mock('../middleware/adminAuth', () => ({
  requireAdminSession: (req, res, next) => {
    if (!mockCurrentAdmin) return res.status(401).json({ code: 'admin_unauthorized' });
    req.admin = mockCurrentAdmin;
    return next();
  },
  requireAdminPermission: () => (req, res, next) => next(),
}));

const EmailJob = require('../models/emailJob');
const EmailSettings = require('../models/emailSettings');
const AdminAuditLog = require('../models/adminAuditLog');
const Merchant = require('../models/merchant');
const User = require('../models/user');
const { enqueueEmail } = require('../services/email/emailService');
const { invalidateSettings } = require('../services/email/settingsStore');
const { setTransportForTests } = require('../services/email/transports');
const { tick } = require('../services/email/queue/worker');
const { getTemplate } = require('../services/email/templates/catalog');
const sellerEvents = require('../services/email/sellerEvents');

const sent = [];
let nextError = null;
const fakeTransport = {
  verify: async () => true,
  sendMail: async (message) => {
    if (nextError) { const error = nextError; nextError = null; throw error; }
    sent.push(message);
    return { messageId: message.messageId, response: '250 2.0.0 OK', accepted: [message.to], rejected: [] };
  },
};

const ACTION = { 'X-FXH-Email-Action': '1', Origin: 'http://127.0.0.1:5175' };
const PASSWORD = 'Correct-Horse-9';
const API = '/api/admin/system/email';

function app() {
  const server = express();
  server.use(API, require('../routes/emailAdmin'));
  server.use((error, req, res, next) => { void next; res.status(500).json({ message: error.message }); });
  return server;
}

async function processAll() {
  invalidateSettings();
  await tick();
}

async function sellerStore(email, slug) {
  const user = await User.create({ name: `${slug} Owner`, email, password: 'hashed-password', status: 'active' });
  const merchant = await Merchant.create({ kind: 'third_party', protected: false, slug, name: slug, displayName: `${slug} store`, ownerUserId: user._id, status: 'active', contactEmail: `public-${slug}@example.com` });
  return { user, merchant };
}

async function switchOn(...keys) {
  for (const key of keys) {
    // eslint-disable-next-line no-await-in-loop
    const res = await request(server).put(`${API}/automations/${encodeURIComponent(key)}`).set(ACTION).send({ enabled: true });
    expect(res.status).toBe(200);
  }
  invalidateSettings();
}

let server;

run('seller email automation (integration)', () => {
  let storeA;
  let storeB;

  beforeAll(async () => {
    const dbName = new URL(URI).pathname.replace(/^\//, '');
    if (dbName !== TEST_DB) throw new Error(`Refusing to run against ${dbName}. Use ${TEST_DB}.`);
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all([EmailJob.init(), EmailSettings.init(), User.init(), Merchant.init()]);
    setTransportForTests(fakeTransport);
    mockCurrentAdmin = { _id: new mongoose.Types.ObjectId(), email: 'owner@fastxhorizon.com', role: 'super_admin', passwordHash: await bcrypt.hash(PASSWORD, 4), mfaSecretEncrypted: null };
    server = app();
    storeA = await sellerStore('alice@seller.example', 'alpha-looms');
    storeB = await sellerStore('bob@seller.example', 'beta-crafts');
  });

  afterAll(async () => {
    setTransportForTests(null);
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
    for (const key of Object.keys(process.env)) if (!(key in savedEnv)) delete process.env[key];
    Object.assign(process.env, savedEnv);
  });

  beforeEach(() => { sent.length = 0; nextError = null; invalidateSettings(); require('../routes/emailAdmin').resetRateLimitsForTests(); });

  test('only Super Admins reach seller email settings; changes need the CSRF header', async () => {
    const saved = mockCurrentAdmin;
    mockCurrentAdmin = { ...saved, role: 'admin' };
    expect((await request(server).get(`${API}/seller`)).status).toBe(403);
    expect((await request(server).post(`${API}/seller/deactivate`).set(ACTION).send({ reason: 'test' })).status).toBe(403);
    mockCurrentAdmin = saved;
    expect((await request(server).post(`${API}/seller/activate`).send({ password: PASSWORD })).status).toBe(403);
    expect((await request(server).post(`${API}/seller/templates/seller.order_new/test`).set({ 'X-FXH-Email-Action': '1', Origin: 'https://evil.example' }).send({})).status).toBe(403);
  });

  test('by default everything is off: no sender, no activation, every seller event off', async () => {
    const res = await request(server).get(`${API}/seller`);
    expect(res.status).toBe(200);
    const data = res.body.data;
    expect(data).toMatchObject({ active: false, effective: false, globalActive: false });
    expect(data.sender).toMatchObject({ configured: false, source: 'none', ready: false });
    expect(data.automations.length).toBeGreaterThanOrEqual(30);
    expect(data.automations.every((item) => item.enabled === false && item.templateId === item.key)).toBe(true);
    expect(data.checklist.ready).toBe(false);
    // Templates and automations still list cleanly with an unconfigured seller sender.
    expect((await request(server).get(`${API}/templates`)).status).toBe(200);
    expect((await request(server).get(`${API}/automations`)).status).toBe(200);
    // Seller sender tests are refused until it is configured.
    const test = await request(server).post(`${API}/senders/sellers/test`).set(ACTION).send({ to: 'owner@fastxhorizon.com' });
    expect(test.status).toBe(409);
    expect(test.body.code).toBe('seller_sender_not_configured');
  });

  test('seller events are never queued while seller email is off, even with the global system active', async () => {
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { active: true, activatedAt: new Date(), activationCutoffAt: new Date(Date.now() - 2 * 86_400_000) } }, { upsert: true });
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    await switchOn('seller.order_new');
    const direct = await enqueueEmail({ templateId: 'seller.order_new', to: 'alice@seller.example', idempotencyKey: 'seller:direct:1', vars: getTemplate('seller.order_new').sample() });
    expect(direct).toEqual({ status: 'skipped', reason: 'seller_email_inactive' });
    const viaEvent = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'off:1', vars: { orderNumber: 'FE-1-2' } });
    expect(viaEvent.status).toBe('skipped');
    expect(await EmailJob.countDocuments({ category: 'seller' })).toBe(0);
  });

  test('the global activation checklist ignores the seller sender (existing activation is never blocked by it)', () => {
    const { activationChecklist } = require('../routes/emailAdmin');
    delete process.env.EMAIL_SELLERS_FROM;
    const checklist = activationChecklist({ lastVerification: {}, recipients: {}, senderVerification: new Map() });
    expect(checklist.items.find((item) => item.key === 'sender_addresses')).toMatchObject({ ok: true, detail: 'All 8 identities valid.' });
    expect(JSON.stringify(checklist)).not.toMatch(/sellers@/);
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
  });

  test('seller sender test is delivered from sellers@ with Reply-To info@ and can be confirmed', async () => {
    const outside = await request(server).post(`${API}/senders/sellers/test`).set(ACTION).send({ to: 'someone@gmail.com' });
    expect(outside.status).toBe(400);
    const ok = await request(server).post(`${API}/senders/sellers/test`).set(ACTION).send({ to: 'owner@fastxhorizon.com' });
    expect(ok.status).toBe(202);
    await processAll();
    expect(sent).toHaveLength(1);
    expect(sent[0].from).toEqual({ name: 'FASTXHORIZON Sellers', address: 'sellers@fastxhorizon.com' });
    expect(sent[0].replyTo).toBe('info@fastxhorizon.com');
    const confirm = await request(server).post(`${API}/senders/sellers/confirm`).set(ACTION).send({ received: true, authenticationPassed: true });
    expect(confirm.status).toBe(200);
    const view = (await request(server).get(`${API}/seller`)).body.data;
    expect(view.sender).toMatchObject({ configured: true, source: 'dedicated', address: 'sellers@fastxhorizon.com', verified: true, ready: true });
  });

  test('template preview and test send: company address only, marked as a test, works before seller activation', async () => {
    const preview = await request(server).get(`${API}/templates/seller.withdrawal_completed/preview`);
    expect(preview.status).toBe(200);
    expect(preview.body.data.from).toBe('sellers@fastxhorizon.com');
    expect(preview.body.data.html).toContain('https://fastxhorizon.com/seller');
    expect((await request(server).post(`${API}/seller/templates/order.placed/test`).set(ACTION).send({ to: 'owner@fastxhorizon.com' })).status).toBe(404);
    expect((await request(server).post(`${API}/seller/templates/seller.order_new/test`).set(ACTION).send({ to: 'alice@seller.example' })).status).toBe(400);
    const ok = await request(server).post(`${API}/seller/templates/seller.order_new/test`).set(ACTION).send({ to: 'owner@fastxhorizon.com' });
    expect(ok.status).toBe(202);
    await processAll();
    expect(sent).toHaveLength(1);
    expect(sent[0].subject.startsWith('[Test] ')).toBe(true);
    expect(sent[0].from.address).toBe('sellers@fastxhorizon.com');
    expect(await AdminAuditLog.countDocuments({ action: 'email_seller_template_test_queued' })).toBe(1);
  });

  test('activation needs a ready checklist, the password and the typed confirmation; the cutoff is now', async () => {
    const wrong = await request(server).post(`${API}/seller/activate`).set(ACTION).send({ password: 'wrong-password', confirm: 'ACTIVATE SELLER EMAILS' });
    expect(wrong.status).toBe(401);
    const untyped = await request(server).post(`${API}/seller/activate`).set(ACTION).send({ password: PASSWORD, confirm: 'ACTIVATE' });
    expect(untyped.status).toBe(400);
    const before = Date.now();
    const ok = await request(server).post(`${API}/seller/activate`).set(ACTION).send({ password: PASSWORD, confirm: 'ACTIVATE SELLER EMAILS' });
    expect(ok.status).toBe(200);
    expect(new Date(ok.body.data.activationCutoffAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(await AdminAuditLog.countDocuments({ action: 'email_seller_activated', success: true })).toBe(1);
    expect((await request(server).post(`${API}/seller/activate`).set(ACTION).send({ password: PASSWORD, confirm: 'ACTIVATE SELLER EMAILS' })).body.code).toBe('already_active');
  });

  test('no backfill: events before the seller activation are never emailed', async () => {
    const old = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'old:1', eventAt: new Date(Date.now() - 3600_000), vars: { orderNumber: 'FE-OLD-1' } });
    expect(old).toEqual({ status: 'skipped', reason: 'before_seller_activation' });
  });

  test('a switched-off event is skipped; switched on it is queued once for the store owner only', async () => {
    const off = await sellerEvents.sendSeller('seller.withdrawal_approved', { merchantId: storeA.merchant._id, key: 'wd:1:approved', vars: { amount: 'PKR 1,000' } });
    expect(off).toEqual({ status: 'skipped', reason: 'automation_disabled' });

    const first = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:1:new', vars: { orderNumber: 'FE-100-1' } });
    const again = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:1:new', vars: { orderNumber: 'FE-100-1' } });
    expect(first.status).toBe('queued');
    expect(again.status).toBe('duplicate');
    const jobs = await EmailJob.find({ category: 'seller', isTest: false }).lean();
    expect(jobs).toHaveLength(1);
    // The owner's account email: never the store's public contact email.
    expect(jobs[0]).toMatchObject({ to: 'alice@seller.example', idempotencyKey: 'seller:seller.order_new:suborder:1:new', sender: 'sellers', replyTo: 'info@fastxhorizon.com' });
    expect(String(jobs[0].related.sellerUserId)).toBe(String(storeA.user._id));
    expect(String(jobs[0].related.merchantId)).toBe(String(storeA.merchant._id));

    await processAll();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe('alice@seller.example');
    expect(sent[0].from.address).toBe('sellers@fastxhorizon.com');
    expect(sent[0].html).toContain('https://fastxhorizon.com/seller');
    expect(sent[0].html).not.toContain('bob@seller.example');
  });

  test('recipient isolation: a store and a user that do not belong together get nothing', async () => {
    const mismatch = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, userId: storeB.user._id, key: 'mix:1', vars: { orderNumber: 'FE-200-1' } });
    expect(mismatch).toEqual({ status: 'skipped', reason: 'no_seller_recipient' });
    const outsider = await User.create({ name: 'Outsider', email: 'outsider@example.com', password: 'hashed-password', status: 'active' });
    const official = await Merchant.create({ kind: 'official', protected: true, slug: 'official-test', name: 'Official', displayName: 'Official', status: 'active', ownerUserId: outsider._id });
    const toOfficial = await sellerEvents.sendSeller('seller.order_new', { merchantId: official._id, key: 'official:1', vars: { orderNumber: 'FE-201-1' } });
    expect(toOfficial).toEqual({ status: 'skipped', reason: 'no_seller_recipient' });
    expect(await EmailJob.countDocuments({ idempotencyKey: /mix:1|official:1/ })).toBe(0);
  });

  test('if the owner email changes or the store changes hands before sending, the job is cancelled, never redirected', async () => {
    const queued = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeB.merchant._id, key: 'suborder:2:new', vars: { orderNumber: 'FE-300-1' } });
    expect(queued.status).toBe('queued');
    await User.updateOne({ _id: storeB.user._id }, { $set: { email: 'bob.new@seller.example' } });
    await processAll();
    expect(sent).toHaveLength(0);
    expect(await EmailJob.findById(queued.job._id).lean()).toMatchObject({ status: 'cancelled', failureCode: 'cancelled' });

    const second = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeB.merchant._id, key: 'suborder:3:new', vars: { orderNumber: 'FE-301-1' } });
    expect(second.job.to).toBe('bob.new@seller.example');
    const buyer = await User.create({ name: 'New Owner', email: 'new.owner@seller.example', password: 'hashed-password', status: 'active' });
    await Merchant.updateOne({ _id: storeB.merchant._id }, { $set: { ownerUserId: buyer._id } });
    await processAll();
    expect(sent).toHaveLength(0);
    expect((await EmailJob.findById(second.job._id).lean()).status).toBe('cancelled');
    await Merchant.updateOne({ _id: storeB.merchant._id }, { $set: { ownerUserId: storeB.user._id } });
  });

  test('a temporary SMTP failure is retried later', async () => {
    const queued = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:4:new', vars: { orderNumber: 'FE-400-1' } });
    nextError = Object.assign(new Error('Try again later'), { responseCode: 421, command: 'MAIL FROM', response: '421 4.7.0 Try again later' });
    await processAll();
    const job = await EmailJob.findById(queued.job._id).lean();
    expect(job.status).toBe('retry_scheduled');
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now());
    await EmailJob.updateOne({ _id: job._id }, { $set: { runAt: new Date() } });
    await processAll();
    expect((await EmailJob.findById(job._id).lean()).status).toBe('smtp_accepted');
    expect(sent).toHaveLength(1);
  });

  test('if the seller sender is removed, seller email waits in the queue; customer email is unaffected', async () => {
    const seller = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:5:new', vars: { orderNumber: 'FE-500-1' } });
    const customer = await enqueueEmail({ templateId: 'order.processing', to: 'customer@example.com', idempotencyKey: 'customer:keep:1', vars: getTemplate('order.processing').sample() });
    delete process.env.EMAIL_SELLERS_FROM;
    await processAll();
    expect((await EmailJob.findById(seller.job._id).lean()).status).toBe('queued');
    expect((await EmailJob.findById(customer.job._id).lean()).status).toBe('smtp_accepted');
    const blocked = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:6:new', vars: { orderNumber: 'FE-600-1' } });
    expect(blocked).toEqual({ status: 'skipped', reason: 'seller_sender_not_ready' });
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    await processAll();
    expect((await EmailJob.findById(seller.job._id).lean()).status).toBe('smtp_accepted');
  });

  test('stopping seller email (no password) cancels only seller email on request; customer email keeps going', async () => {
    const seller = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:7:new', vars: { orderNumber: 'FE-700-1' } });
    const customer = await enqueueEmail({ templateId: 'order.processing', to: 'customer2@example.com', idempotencyKey: 'customer:keep:2', vars: getTemplate('order.processing').sample() });
    expect((await request(server).post(`${API}/seller/deactivate`).set(ACTION).send({ reason: '' })).status).toBe(400);
    const stop = await request(server).post(`${API}/seller/deactivate`).set(ACTION).send({ reason: 'Incident drill', cancelPending: true });
    expect(stop.status).toBe(200);
    expect(stop.body.data).toEqual({ active: false, cancelledPending: 1 });
    expect((await EmailJob.findById(seller.job._id).lean()).status).toBe('cancelled');
    await processAll();
    expect((await EmailJob.findById(customer.job._id).lean()).status).toBe('smtp_accepted');
    const settings = await EmailSettings.findOne({ key: 'v1' }).lean();
    expect(settings).toMatchObject({ active: true, sellerActive: false, sellerDeactivationReason: 'Incident drill' });
    const after = await sellerEvents.sendSeller('seller.order_new', { merchantId: storeA.merchant._id, key: 'suborder:8:new', vars: { orderNumber: 'FE-800-1' } });
    expect(after.status).toBe('skipped');
    expect(await AdminAuditLog.countDocuments({ action: 'email_seller_deactivated' })).toBe(1);
  });

  test('a changed seller address needs a new verification on a real transport', async () => {
    const { sellerSenderStatus } = require('../services/email/sellerGate');
    process.env.EMAIL_TRANSPORT = 'google_relay';
    invalidateSettings();
    const settings = await require('../services/email/settingsStore').getSettings({ fresh: true });
    expect(sellerSenderStatus(settings).verified).toBe(true);
    process.env.EMAIL_SELLERS_FROM = 'partners@fastxhorizon.com';
    expect(sellerSenderStatus(settings)).toMatchObject({ verified: false, ready: false });
    process.env.EMAIL_SELLERS_FROM = 'sellers@fastxhorizon.com';
    process.env.EMAIL_TRANSPORT = 'capture';
  });
});
