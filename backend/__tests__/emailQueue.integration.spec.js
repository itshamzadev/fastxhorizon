/**
 * Email queue + Email Management API, end to end against an isolated local
 * MongoDB. Nothing is sent: the transport is replaced by an in-memory fake.
 *
 *   EMAIL_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_email_test npx jest emailQueue
 *
 * The suite refuses to run against any other database name.
 */
const express = require('express');
const request = require('supertest');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');

const URI = process.env.EMAIL_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_email_test';
const run = URI ? describe : describe.skip;

process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-secret';
process.env.EMAIL_TRANSPORT = 'capture';
process.env.EMAIL_WORKER_ENABLED = 'false';
delete process.env.EMAIL_TEST_RECIPIENTS;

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
const EmailSuppression = require('../models/emailSuppression');
const NewsletterSubscriber = require('../models/newsletterSubscriber');
const NewsletterCampaign = require('../models/newsletterCampaign');
const AdminAuditLog = require('../models/adminAuditLog');
const { enqueueEmail, originTag } = require('../services/email/emailService');
const { invalidateSettings } = require('../services/email/settingsStore');
const { setTransportForTests } = require('../services/email/transports');
const { tick, sweep } = require('../services/email/queue/worker');
const campaigns = require('../services/email/campaigns');
const { getTemplate } = require('../services/email/templates/catalog');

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

function app() {
  const server = express();
  server.use('/api/admin/system/email', require('../routes/emailAdmin'));
  server.use((error, req, res, next) => { void next; res.status(500).json({ message: error.message }); });
  return server;
}

async function processAll() {
  invalidateSettings();
  await tick();
}

const sample = (id, extra = {}) => ({ ...getTemplate(id).sample(), ...extra });

run('email queue (integration)', () => {
  let server;

  beforeAll(async () => {
    const dbName = new URL(URI).pathname.replace(/^\//, '');
    if (dbName !== TEST_DB) throw new Error(`Refusing to run against ${dbName}. Use ${TEST_DB}.`);
    await mongoose.connect(URI);
    await mongoose.connection.dropDatabase();
    await Promise.all([EmailJob.init(), EmailSettings.init(), EmailSuppression.init(), NewsletterSubscriber.init()]);
    setTransportForTests(fakeTransport);
    mockCurrentAdmin = { _id: new mongoose.Types.ObjectId(), email: 'owner@fastxhorizon.com', role: 'super_admin', passwordHash: await bcrypt.hash(PASSWORD, 4), mfaSecretEncrypted: null };
    server = app();
  });

  afterAll(async () => {
    setTransportForTests(null);
    if (mongoose.connection.readyState === 1) {
      await mongoose.connection.dropDatabase();
      await mongoose.disconnect();
    }
  });

  beforeEach(() => { sent.length = 0; nextError = null; invalidateSettings(); require('../routes/emailAdmin').resetRateLimitsForTests(); });

  test('before activation, business emails are skipped but admin tests may be sent', async () => {
    const skipped = await enqueueEmail({ templateId: 'order.placed', to: 'customer@example.com', idempotencyKey: 'pre:1', vars: sample('order.placed') });
    expect(skipped).toEqual({ status: 'skipped', reason: 'email_system_inactive' });
    expect(await EmailJob.countDocuments()).toBe(0);
  });

  test('only Super Admins reach Email Management', async () => {
    const saved = mockCurrentAdmin;
    mockCurrentAdmin = { ...saved, role: 'admin' };
    const res = await request(server).get('/api/admin/system/email/overview');
    mockCurrentAdmin = saved;
    expect(res.status).toBe(403);
  });

  test('state changes need the CSRF header and an allowed origin', async () => {
    const missing = await request(server).post('/api/admin/system/email/smtp/verify');
    expect(missing.status).toBe(403);
    const foreign = await request(server).post('/api/admin/system/email/smtp/verify').set({ 'X-FXH-Email-Action': '1', Origin: 'https://evil.example' });
    expect(foreign.status).toBe(403);
  });

  test('sender test: company address only, sent from the chosen identity, Reply-To info@', async () => {
    const outside = await request(server).post('/api/admin/system/email/senders/payments/test').set(ACTION).send({ to: 'someone@gmail.com' });
    expect(outside.status).toBe(400);
    const ok = await request(server).post('/api/admin/system/email/senders/payments/test').set(ACTION).send({ to: 'owner@fastxhorizon.com' });
    expect(ok.status).toBe(202);
    await processAll();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0].from)).toContain('payments@fastxhorizon.com');
    expect(sent[0].replyTo).toBe('info@fastxhorizon.com');
    const job = await EmailJob.findById(ok.body.data.emailJobId).lean();
    expect(job.status).toBe('smtp_accepted');
    const confirm = await request(server).post('/api/admin/system/email/senders/payments/confirm').set(ACTION).send({ received: true, authenticationPassed: true });
    expect(confirm.status).toBe(200);
  });

  test('activation needs a passed connection test, password and confirmation; cutoff is now', async () => {
    const early = await request(server).post('/api/admin/system/email/settings/activate').set(ACTION).send({ password: PASSWORD, confirm: 'ACTIVATE' });
    expect(early.status).toBe(409);
    expect(early.body.code).toBe('checklist_failed');
    const verify = await request(server).post('/api/admin/system/email/smtp/verify').set(ACTION);
    expect(verify.body.data.ok).toBe(true);
    const wrong = await request(server).post('/api/admin/system/email/settings/activate').set(ACTION).send({ password: 'wrong-password', confirm: 'ACTIVATE' });
    expect(wrong.status).toBe(401);
    const unconfirmed = await request(server).post('/api/admin/system/email/settings/activate').set(ACTION).send({ password: PASSWORD });
    expect(unconfirmed.status).toBe(400);
    const before = Date.now();
    const ok = await request(server).post('/api/admin/system/email/settings/activate').set(ACTION).send({ password: PASSWORD, confirm: 'ACTIVATE' });
    expect(ok.status).toBe(200);
    expect(new Date(ok.body.data.activationCutoffAt).getTime()).toBeGreaterThanOrEqual(before - 1000);
    expect(await AdminAuditLog.countDocuments({ action: 'email_system_activated', success: true })).toBe(1);
  });

  test('events from before the cutoff are never emailed; idempotency prevents duplicates', async () => {
    const old = await enqueueEmail({ templateId: 'order.placed', to: 'customer@example.com', idempotencyKey: 'order:old:placed', vars: sample('order.placed'), eventAt: new Date(Date.now() - 3600_000) });
    expect(old).toEqual({ status: 'skipped', reason: 'before_activation' });
    const first = await enqueueEmail({ templateId: 'order.placed', to: 'customer@example.com', idempotencyKey: 'order:new:placed', vars: sample('order.placed') });
    const again = await enqueueEmail({ templateId: 'order.placed', to: 'customer@example.com', idempotencyKey: 'order:new:placed', vars: sample('order.placed') });
    expect(first.status).toBe('queued');
    expect(again.status).toBe('duplicate');
    expect(String(again.job._id)).toBe(String(first.job._id));
    await processAll();
    expect(sent).toHaveLength(1);
    expect(JSON.stringify(sent[0].from)).toContain('orders@fastxhorizon.com');
    expect(sent[0].replyTo).toBe('info@fastxhorizon.com');
    expect(sent[0].headers['Auto-Submitted']).toBe('auto-generated');
    expect(sent[0].messageId).toBe(`<fxh-${first.job._id}@fastxhorizon.com>`);
    expect(sent[0].text.length).toBeGreaterThan(20);
  });

  test('secrets are sealed in the queue and deleted after sending', async () => {
    const result = await enqueueEmail({ templateId: 'account.password_reset', to: 'customer@example.com', idempotencyKey: 'reset:1', vars: sample('account.password_reset') });
    const stored = await EmailJob.findById(result.job._id).select('+sealed').lean();
    expect(JSON.stringify(stored.vars)).not.toContain('resetUrl');
    expect(stored.sealed).toMatch(/^v1\./);
    await processAll();
    const after = await EmailJob.findById(result.job._id).select('+sealed').lean();
    expect(after.status).toBe('smtp_accepted');
    expect(after.sealed).toBeNull();
    expect(JSON.stringify(sent[0].from)).toContain('security@fastxhorizon.com');
    expect(sent[0].html).toContain(sample('account.password_reset').resetUrl.replace(/&/g, '&amp;'));
  });

  test('automated templates cannot be sent manually', async () => {
    await expect(enqueueEmail({ templateId: 'order.placed', manual: true, to: 'c@example.com', idempotencyKey: 'manual:1', vars: sample('order.placed') })).rejects.toThrow(/cannot be sent manually/);
    await expect(enqueueEmail({ templateId: 'order.placed', testSender: 'general', to: 'c@example.com', idempotencyKey: 'manual:2', vars: sample('order.placed') })).rejects.toThrow(/Only test emails/);
  });

  test('disabled automations are skipped; essential ones need acknowledgement and password', async () => {
    const off = await request(server).put('/api/admin/system/email/automations/order.delivered').set(ACTION).send({ enabled: false });
    expect(off.status).toBe(200);
    const skipped = await enqueueEmail({ templateId: 'order.delivered', to: 'c@example.com', idempotencyKey: 'delivered:1', vars: sample('order.delivered') });
    expect(skipped.reason).toBe('automation_disabled');
    const noAck = await request(server).put('/api/admin/system/email/automations/account.password_reset').set(ACTION).send({ enabled: false });
    expect(noAck.status).toBe(409);
    const noPassword = await request(server).put('/api/admin/system/email/automations/account.password_reset').set(ACTION).send({ enabled: false, acknowledgeRisk: true });
    expect(noPassword.status).toBe(401);
    const ok = await request(server).put('/api/admin/system/email/automations/account.password_reset').set(ACTION).send({ enabled: false, acknowledgeRisk: true, password: PASSWORD });
    expect(ok.status).toBe(200);
    await request(server).put('/api/admin/system/email/automations/account.password_reset').set(ACTION).send({ enabled: true });
    await request(server).put('/api/admin/system/email/automations/order.delivered').set(ACTION).send({ enabled: true });
  });

  test('a hard bounce suppresses the address for all email', async () => {
    const result = await enqueueEmail({ templateId: 'order.processing', to: 'gone@example.com', idempotencyKey: 'bounce:1', vars: sample('order.processing') });
    nextError = Object.assign(new Error('Recipient address rejected'), { responseCode: 550, command: 'RCPT TO', response: '550 5.1.1 The email account that you tried to reach does not exist' });
    await processAll();
    expect((await EmailJob.findById(result.job._id).lean()).status).toBe('bounced');
    expect(await EmailSuppression.findOne({ email: 'gone@example.com' }).lean()).toMatchObject({ reason: 'bounced', scope: 'all' });
    const next = await enqueueEmail({ templateId: 'order.processing', to: 'gone@example.com', idempotencyKey: 'bounce:2', vars: sample('order.processing') });
    await processAll();
    expect((await EmailJob.findById(next.job._id).lean()).status).toBe('suppressed');
  });

  test('a temporary failure is retried later; a lost connection is uncertain and needs confirmation to retry', async () => {
    const temp = await enqueueEmail({ templateId: 'order.processing', to: 'c1@example.com', idempotencyKey: 'temp:1', vars: sample('order.processing') });
    nextError = Object.assign(new Error('Try again later'), { responseCode: 421, command: 'MAIL FROM', response: '421 4.7.0 Try again later' });
    await processAll();
    const retried = await EmailJob.findById(temp.job._id).lean();
    expect(retried.status).toBe('retry_scheduled');
    expect(retried.runAt.getTime()).toBeGreaterThan(Date.now());

    const lost = await enqueueEmail({ templateId: 'order.processing', to: 'c2@example.com', idempotencyKey: 'lost:1', vars: sample('order.processing') });
    nextError = Object.assign(new Error('Connection reset'), { code: 'ECONNRESET', command: 'DATA' });
    await processAll();
    expect((await EmailJob.findById(lost.job._id).lean()).status).toBe('uncertain');
    const url = `/api/admin/system/email/jobs/${lost.job._id}/retry`;
    expect((await request(server).post(url).set(ACTION).send({})).body.code).toBe('confirmation_required');
    expect((await request(server).post(url).set(ACTION).send({ acceptDuplicateRisk: true, password: 'nope-nope-nope' })).status).toBe(401);
    const ok = await request(server).post(url).set(ACTION).send({ acceptDuplicateRisk: true, password: PASSWORD });
    expect(ok.status).toBe(200);
    expect(ok.body.data.status).toBe('queued');
    const accepted = await enqueueEmail({ templateId: 'order.processing', to: 'c3@example.com', idempotencyKey: 'ok:1', vars: sample('order.processing') });
    await processAll();
    const dup = await request(server).post(`/api/admin/system/email/jobs/${accepted.job._id}/retry`).set(ACTION).send({});
    expect(dup.status).toBe(409);
  });

  test('jobs from another environment are cancelled, stale leases are recovered safely', async () => {
    const base = { templateId: 'order.processing', category: 'order', sender: 'orders', fromAddress: 'orders@fastxhorizon.com', to: 'x@example.com', vars: sample('order.processing') };
    const foreign = await EmailJob.create({ ...base, idempotencyKey: 'foreign:1', origin: 'production:fastxhorizon_production' });
    const notStarted = await EmailJob.create({ ...base, idempotencyKey: 'stale:1', origin: originTag(), status: 'processing', attempts: 1, leaseOwner: 'dead', leaseUntil: new Date(Date.now() - 60_000) });
    const started = await EmailJob.create({ ...base, idempotencyKey: 'stale:2', origin: originTag(), status: 'processing', attempts: 1, leaseOwner: 'dead', leaseUntil: new Date(Date.now() - 60_000), sendStartedAt: new Date(Date.now() - 120_000) });
    await sweep();
    expect((await EmailJob.findById(foreign._id).lean()).status).toBe('cancelled');
    expect((await EmailJob.findById(notStarted._id).lean()).status).toBe('retry_scheduled');
    expect((await EmailJob.findById(started._id).lean()).status).toBe('uncertain');
    const retry = await request(server).post(`/api/admin/system/email/jobs/${foreign._id}/retry`).set(ACTION).send({});
    expect(retry.body.code).toBe('foreign_origin');
  });

  test('job lists mask recipients; details do not expose sealed data', async () => {
    const list = await request(server).get('/api/admin/system/email/jobs?view=history');
    expect(list.status).toBe(200);
    list.body.data.forEach((job) => expect(job.to).toContain('•'));
    const detail = await request(server).get(`/api/admin/system/email/jobs/${list.body.data[0].id}`);
    expect(detail.body.data).not.toHaveProperty('sealed');
    expect(JSON.stringify(detail.body)).not.toMatch(/v1\.[A-Za-z0-9+/=]+\./);
  });

  test('campaigns: confirmed and non-suppressed only, approval with password and recipient count, cancel stops jobs', async () => {
    await NewsletterSubscriber.create([
      { email: 'fan1@example.com', status: 'confirmed', consentAt: new Date(), confirmedAt: new Date() },
      { email: 'fan2@example.com', status: 'confirmed', consentAt: new Date(), confirmedAt: new Date() },
      { email: 'pending@example.com', status: 'pending', consentAt: new Date() },
      { email: 'left@example.com', status: 'unsubscribed', consentAt: new Date() },
    ]);
    await EmailSuppression.create({ email: 'fan2@example.com', reason: 'manual', scope: 'marketing' });
    expect((await campaigns.audienceRecipients('all')).map((item) => item.email)).toEqual(['fan1@example.com']);

    const created = await request(server).post('/api/admin/system/email/campaigns').set(ACTION).send({ subject: 'Winter edit', body: 'New arrivals are here for you.', submit: true });
    expect(created.status).toBe(201);
    expect(created.body.data.status).toBe('pending_approval');
    const id = created.body.data.id;
    const wrongCount = await request(server).post(`/api/admin/system/email/campaigns/${id}/approve`).set(ACTION).send({ password: PASSWORD, confirmRecipients: 5 });
    expect(wrongCount.body.code).toBe('recipients_changed');
    const approved = await request(server).post(`/api/admin/system/email/campaigns/${id}/approve`).set(ACTION).send({ password: PASSWORD, confirmRecipients: 1 });
    expect(approved.status).toBe(200);
    expect(approved.body.data.status).toBe('scheduled');
    await campaigns.dispatchDueCampaigns();
    const jobs = await EmailJob.find({ 'related.campaignId': id }).lean();
    expect(jobs.map((job) => job.to)).toEqual(['fan1@example.com']);
    const cancelled = await request(server).post(`/api/admin/system/email/campaigns/${id}/cancel`).set(ACTION).send({});
    expect(cancelled.body.data.cancelledJobs).toBe(1);
    expect((await EmailJob.findById(jobs[0]._id).lean()).status).toBe('cancelled');
  });

  test('unsubscribes cannot be lifted by an administrator', async () => {
    const item = await EmailSuppression.create({ email: 'optout@example.com', reason: 'unsubscribed', scope: 'marketing' });
    const res = await request(server).delete(`/api/admin/system/email/suppressions/${item._id}`).set(ACTION).send({ password: PASSWORD });
    expect(res.body.code).toBe('consent_required');
  });

  test('scheduled reports are queued once per period and recipient, even if run twice', async () => {
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { 'recipients.management': ['owner@fastxhorizon.com', 'ops@fastxhorizon.com'], 'reports.daily': { enabled: true, hour: 0, minute: 0, attachCsv: true } } });
    invalidateSettings();
    const reports = require('../services/email/reports');
    await reports.runDueReports();
    invalidateSettings();
    await reports.runDueReports();
    const jobs = await EmailJob.find({ templateId: 'report.business', idempotencyKey: /^report:daily:/ }).lean();
    expect(jobs.map((job) => job.to).sort()).toEqual(['ops@fastxhorizon.com', 'owner@fastxhorizon.com']);
    expect(jobs[0].fromAddress).toBe('notifications@fastxhorizon.com');
  });

  test('emergency disable stops sending immediately without a password', async () => {
    const res = await request(server).post('/api/admin/system/email/settings/deactivate').set(ACTION).send({ reason: 'Test incident', cancelPending: true });
    expect(res.status).toBe(200);
    const skipped = await enqueueEmail({ templateId: 'order.processing', to: 'c@example.com', idempotencyKey: 'after-off:1', vars: sample('order.processing') });
    expect(skipped.reason).toBe('email_system_inactive');
    expect(await EmailJob.countDocuments({ status: { $in: ['queued', 'scheduled', 'retry_scheduled'] }, isTest: { $ne: true } })).toBe(0);
  });
});
