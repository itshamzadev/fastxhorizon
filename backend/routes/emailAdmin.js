/**
 * Admin → System Management → Email Management (/api/admin/system/email).
 *
 * Super Admin only. State-changing requests need the X-FXH-Email-Action
 * header and an allowed Origin (CSRF protection) and are rate limited.
 * Sensitive actions (activation, approving campaigns, disabling essential
 * automations, changing internal recipients, retrying an email whose outcome
 * is unknown, lifting a suppression) also need the admin password plus a
 * current authenticator code, checked on that request.
 *
 * Nothing here returns SMTP passwords, OAuth secrets or sealed email data.
 * Every change is written to the admin audit log.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const mongoose = require('mongoose');
const AdminAuditLog = require('../models/adminAuditLog');
const EmailJob = require('../models/emailJob');
const EmailSettings = require('../models/emailSettings');
const EmailTemplateOverride = require('../models/emailTemplateOverride');
const EmailSuppression = require('../models/emailSuppression');
const EmailAlertState = require('../models/emailAlertState');
const NewsletterCampaign = require('../models/newsletterCampaign');
const { requireAdminSession } = require('../middleware/adminAuth');
const { decryptSecret, verifyTotp } = require('../services/adminSecurity');
const config = require('../services/email/config');
const { verifyConnection } = require('../services/email/transports');
const { identities, getIdentity, findIdentity, sellerIdentity } = require('../services/email/senderRegistry');
const { SELLER_AUTOMATIONS } = require('../services/email/automations');
const { sellerSenderStatus } = require('../services/email/sellerGate');
const { AUTOMATIONS, GROUPS, getAutomation, isAutomationEnabled, storageKey } = require('../services/email/automations');
const { TEMPLATES, getTemplate } = require('../services/email/templates/catalog');
const { render, validateOverride, TemplateError } = require('../services/email/templateRenderer');
const { enqueueEmail, originTag } = require('../services/email/emailService');
const { getSettings, invalidateSettings } = require('../services/email/settingsStore');
const { workerStatus } = require('../services/email/queue/worker');
const { GROUP_RECIPIENTS } = require('../services/email/internalNotifier');
const reports = require('../services/email/reports');
const campaigns = require('../services/email/campaigns');

const router = express.Router();
const ACTION_HEADER = 'x-fxh-email-action';
const limits = new Map();
const PENDING = ['queued', 'scheduled', 'retry_scheduled'];
const VIEWS = {
  queue: ['queued', 'scheduled', 'processing', 'retry_scheduled'],
  failed: ['failed', 'uncertain', 'bounced'],
  history: null,
};
const RECIPIENT_GROUPS = ['management', 'orders', 'payments', 'inventory', 'support', 'system'];

/* ------------------------------- Guards --------------------------------- */

function rateLimited(key, limit, windowMs) {
  const now = Date.now();
  const entry = limits.get(key);
  if (!entry || entry.resetAt <= now) { limits.set(key, { count: 1, resetAt: now + windowMs }); return 0; }
  entry.count += 1;
  return entry.count > limit ? Math.ceil((entry.resetAt - now) / 1000) : 0;
}

function audit(req, action, success, metadata = {}) {
  return AdminAuditLog.create({ adminId: req.admin?._id || null, email: req.admin?.email, action, success, ip: req.ip || req.socket?.remoteAddress, userAgent: req.get('user-agent'), metadata })
    .catch((error) => console.error('Admin audit log failed:', error.message));
}

function allowedOrigins() {
  return new Set([
    'https://fastxhorizon.com', 'https://www.fastxhorizon.com', 'https://controlpanel.fastxhorizon.com',
    ...(process.env.NODE_ENV !== 'production' ? ['http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:5175', 'http://127.0.0.1:5175'] : []),
    ...(process.env.CORS_ORIGINS || '').split(',').map((origin) => origin.trim()).filter(Boolean),
  ]);
}

/** Super Admin only; optionally restricted further to named accounts. */
function requireEmailAdmin(req, res, next) {
  const allowList = config.list('EMAIL_ADMIN_EMAILS');
  const allowed = req.admin?.role === 'super_admin' && (!allowList.length || allowList.includes(String(req.admin.email).toLowerCase()));
  if (!allowed) {
    audit(req, 'email_admin_access_denied', false, { path: req.path });
    return res.status(403).json({ code: 'admin_forbidden', message: 'Only Super Admin accounts can manage email.' });
  }
  return next();
}

function requireTrustedRequest(req, res, next) {
  if (req.get(ACTION_HEADER) !== '1') return res.status(403).json({ code: 'csrf_rejected', message: 'Missing email action header.' });
  const origin = req.get('origin');
  if (origin && !allowedOrigins().has(origin)) return res.status(403).json({ code: 'csrf_rejected', message: 'Request origin is not allowed.' });
  if (!origin && process.env.NODE_ENV === 'production') return res.status(403).json({ code: 'csrf_rejected', message: 'Request origin is required.' });
  const wait = rateLimited(`mutate:${req.admin._id}`, 60, 15 * 60 * 1000);
  if (wait) { res.set('Retry-After', String(wait)); return res.status(429).json({ code: 'rate_limited', message: 'Too many email actions. Try again later.' }); }
  return next();
}

const reauthFailures = new Map();

/** Password, plus a current authenticator code when MFA is enrolled. */
async function checkReauthentication(req) {
  const wait = rateLimited(`reauth:${req.admin._id}`, 6, 15 * 60 * 1000);
  if (wait) return { ok: false, status: 429, retryAfter: wait, body: { code: 'rate_limited', message: 'Too many confirmation attempts. Try again later.' } };
  const password = String(req.body?.password || '');
  const code = String(req.body?.mfaCode || '').replace(/\s+/g, '');
  let ok = password.length >= 8 && password.length <= 200 && await bcrypt.compare(password, req.admin.passwordHash || '');
  if (ok && req.admin.mfaSecretEncrypted) {
    try { ok = verifyTotp(decryptSecret(req.admin.mfaSecretEncrypted), code); } catch { ok = false; }
  }
  if (ok) { reauthFailures.delete(String(req.admin._id)); return { ok: true }; }
  await audit(req, 'email_reauth_failed', false, { path: req.path });
  const key = String(req.admin._id);
  const count = (reauthFailures.get(key) || 0) + 1;
  reauthFailures.set(key, count);
  if (count >= 3) {
    // Repeated failures on a signed-in Super Admin session are a security signal.
    require('../services/email/events').securityEvent({
      title: 'Repeated failed confirmations in Email Management',
      summary: `${count} failed password/authenticator confirmations for ${config.mask(req.admin.email)} in Email Management.`,
      rows: [['Admin', config.mask(req.admin.email)], ['IP address', String(req.ip || '')], ['Action', req.path]],
      alertKey: `email-reauth:${key}`,
    });
  }
  return { ok: false, status: 401, body: { code: 'reauth_failed', message: req.admin.mfaSecretEncrypted ? 'Password or authenticator code is incorrect.' : 'Password is incorrect.' } };
}

async function requireReauthentication(req, res, next) {
  const result = await checkReauthentication(req);
  if (result.ok) return next();
  if (result.retryAfter) res.set('Retry-After', String(result.retryAfter));
  return res.status(result.status).json(result.body);
}

function fail(res, status, code, message, extra = {}) {
  return res.status(status).json({ code, message, ...extra });
}

const plain = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '').trim().slice(0, max);

router.use(requireAdminSession, requireEmailAdmin);
router.use(express.json({ limit: '100kb' }));

/* ------------------------------- Helpers -------------------------------- */

function verificationFor(settings, key) {
  const stored = settings.senderVerification?.get ? settings.senderVerification.get(key) : settings.senderVerification?.[key];
  return stored ? (stored.toObject ? stored.toObject() : stored) : null;
}

function senderView(settings) {
  return identities().map((identity) => {
    const verification = verificationFor(settings, identity.key) || {};
    return {
      ...identity,
      verification: {
        testedAt: verification.testedAt || null, testJobId: verification.testJobId ? String(verification.testJobId) : null,
        testRecipient: verification.testRecipient ? config.mask(verification.testRecipient) : '', acceptedAt: verification.acceptedAt || null,
        confirmedAt: verification.confirmedAt || null, confirmedBy: verification.confirmedBy || '', note: verification.note || '',
      },
      verified: Boolean(verification.confirmedAt),
    };
  });
}

/** Activation checklist: blocking items must pass; warnings are shown. */
function activationChecklist(settings) {
  const transport = config.describeTransport();
  const real = transport.realTransport;
  const production = config.isProduction();
  const items = [];
  const add = (key, label, ok, blocking, detail = '') => items.push({ key, label, ok: Boolean(ok), blocking, detail });
  add('transport', 'Email transport configured', transport.canDeliver, true, transport.problems.join(' ') || `Mode: ${transport.mode}`);
  add('real_transport', 'Real SMTP transport (not local capture) in production', !production || real, true, production ? (real ? 'Production uses real SMTP.' : 'Capture mode cannot be activated in production.') : 'Local environment: capture mode is allowed for testing.');
  const verifiedRecently = settings.lastVerification?.ok && settings.lastVerification.at && (Date.now() - new Date(settings.lastVerification.at).getTime()) < 24 * 3600_000 && settings.lastVerification.mode === transport.mode;
  add('connection', 'Connection test passed in the last 24 hours', verifiedRecently, true, settings.lastVerification?.at ? `${settings.lastVerification.ok ? 'Passed' : 'Failed'}: ${settings.lastVerification.message}` : 'Run “Test connection” in SMTP Configuration.');
  const senders = senderView(settings);
  const invalid = senders.filter((sender) => sender.problems.length);
  add('sender_addresses', 'All sender addresses valid and on the company domain', !invalid.length, true, invalid.map((sender) => `${sender.label}: ${sender.problems.join(' ')}`).join(' ') || 'All 8 identities valid.');
  const unverified = senders.filter((sender) => !sender.verified);
  add('sender_verification', 'Every sender identity test-delivered and confirmed', !real || !unverified.length, real, real ? (unverified.length ? `Not confirmed: ${unverified.map((sender) => sender.address).join(', ')}` : 'All identities confirmed.') : 'Not required for capture mode.');
  add('payload_key', 'EMAIL_PAYLOAD_KEY set (encrypts codes and links in the queue)', Boolean(process.env.EMAIL_PAYLOAD_KEY), production, process.env.EMAIL_PAYLOAD_KEY ? 'Set.' : 'Not set: a key derived from JWT_SECRET is used.');
  add('site_url', 'PUBLIC_SITE_URL uses https in production', !production || /^https:\/\//.test(config.siteUrl()), production, config.siteUrl());
  const management = (settings.recipients?.management || []).length;
  add('management_recipients', 'Management recipients set for internal alerts and reports', management > 0, false, management ? `${management} address(es).` : 'No internal notifications or reports will be sent until recipients are set.');
  if (!production && real) add('dev_allowlist', 'Development allowlist set (EMAIL_DEV_ALLOWED_RECIPIENTS)', config.list('EMAIL_DEV_ALLOWED_RECIPIENTS').length > 0, false, 'Outside production, real SMTP only delivers to allowlisted addresses; everything else is suppressed.');
  return { ready: items.every((item) => item.ok || !item.blocking), items };
}

function jobListView(job) {
  return {
    id: String(job._id), templateId: job.templateId, category: job.category, eventKey: job.eventKey, status: job.status, priority: job.priority,
    from: job.fromAddress, to: config.mask(job.to), subject: job.subject, attempts: job.attempts, maxAttempts: job.maxAttempts,
    runAt: job.runAt, createdAt: job.createdAt, acceptedAt: job.acceptedAt, lastAttemptAt: job.lastAttemptAt,
    failureCode: job.failureCode || '', failureReason: job.failureReason || '', manual: job.manual, isTest: job.isTest,
    orderNumber: job.related?.orderNumber || '', createdBy: job.createdBy || '',
  };
}

function jobDetailView(job) {
  return {
    ...jobListView(job),
    to: job.to, fromName: job.fromName, replyTo: job.replyTo, sender: job.sender, templateVersion: job.templateVersion,
    expiresAt: job.expiresAt, sendStartedAt: job.sendStartedAt, providerMessageId: job.providerMessageId || '', transportResponse: job.transportResponse || '',
    attachments: (job.attachments || []).map((item) => ({ kind: item.kind })),
    related: Object.fromEntries(Object.entries(job.related || {}).filter(([, value]) => value).map(([key, value]) => [key, String(value)])),
    history: job.history || [], origin: job.origin, foreignOrigin: job.origin !== originTag(), purgeAt: job.purgeAt,
    statusMeaning: STATUS_MEANINGS[job.status] || '',
  };
}

const STATUS_MEANINGS = {
  queued: 'Waiting to be sent.',
  scheduled: 'Scheduled for a later time.',
  processing: 'Being sent right now.',
  smtp_accepted: 'Accepted by the mail server. This is not proof that it reached the inbox.',
  retry_scheduled: 'A temporary problem occurred; it will be retried automatically.',
  uncertain: 'The connection was lost while sending. It may or may not have been delivered, so it is not retried automatically.',
  failed: 'Could not be delivered (permanent error or retries used up).',
  bounced: 'The mail server rejected the address permanently. The address is suppressed.',
  suppressed: 'Not sent: the recipient is unsubscribed, suppressed or not allowed in this environment.',
  cancelled: 'Cancelled before sending.',
};

/** Variables of a stored job for preview, with sensitive values hidden. */
function previewVars(job, template) {
  const vars = { ...(job.vars || {}) };
  for (const key of template.sensitiveVars || []) {
    vars[key] = /url$/i.test(key) ? 'https://fastxhorizon.com/#hidden' : '••••••';
  }
  return vars;
}

/* ------------------------------- Overview ------------------------------- */

router.get('/overview', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    const dayAgo = new Date(Date.now() - 24 * 3600_000);
    const [byStatus, last24, oldestQueued, recentFailures, pendingApproval, suppressions] = await Promise.all([
      EmailJob.aggregate([{ $match: { status: { $in: [...VIEWS.queue, 'uncertain', 'failed'] } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      EmailJob.aggregate([{ $match: { updatedAt: { $gte: dayAgo }, isTest: { $ne: true } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      EmailJob.findOne({ status: { $in: PENDING }, runAt: { $lte: new Date() } }).sort({ runAt: 1 }).select('runAt').lean(),
      EmailJob.find({ status: { $in: VIEWS.failed } }).sort({ updatedAt: -1 }).limit(5).lean(),
      NewsletterCampaign.countDocuments({ status: 'pending_approval' }),
      EmailSuppression.countDocuments(),
    ]);
    const open = Object.fromEntries(byStatus.map((row) => [row._id, row.n]));
    const recent = Object.fromEntries(last24.map((row) => [row._id, row.n]));
    const transport = config.describeTransport();
    return res.json({
      data: {
        active: settings.active, activatedAt: settings.activatedAt, activatedBy: settings.activatedBy, activationCutoffAt: settings.activationCutoffAt,
        deactivatedAt: settings.deactivatedAt, deactivationReason: settings.deactivationReason, marketingPaused: settings.marketingPaused,
        environment: process.env.NODE_ENV || 'development', origin: originTag(),
        transport: { mode: transport.mode, realTransport: transport.realTransport, canDeliver: transport.canDeliver, problems: transport.problems, host: transport.host },
        lastVerification: settings.lastVerification,
        worker: workerStatus(),
        queue: { queued: open.queued || 0, scheduled: open.scheduled || 0, processing: open.processing || 0, retryScheduled: open.retry_scheduled || 0, uncertain: open.uncertain || 0, failed: open.failed || 0, oldestWaitingSince: oldestQueued?.runAt || null },
        last24h: { accepted: recent.smtp_accepted || 0, failed: recent.failed || 0, bounced: recent.bounced || 0, suppressed: recent.suppressed || 0, uncertain: recent.uncertain || 0, cancelled: recent.cancelled || 0 },
        recentFailures: recentFailures.map(jobListView),
        campaignsPendingApproval: pendingApproval,
        suppressions,
        checklist: activationChecklist(settings),
        deliveryNote: '“Accepted” means the mail server took the message. Inbox delivery cannot be confirmed without bounce processing.',
      },
    });
  } catch (error) { return next(error); }
});

/* ---------------------------- SMTP settings ----------------------------- */

router.get('/smtp', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    return res.json({
      data: {
        transport: config.describeTransport(), lastVerification: settings.lastVerification, captureDir: config.transportMode() === 'capture' ? 'backend/data/email-capture (local only)' : '',
        environmentKeys: ['EMAIL_ENABLED', 'EMAIL_TRANSPORT', 'EMAIL_PROVIDER', 'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_REQUIRE_TLS', 'SMTP_USER', 'SMTP_PASS', 'SMTP_HELO_NAME', 'EMAIL_OAUTH_USER', 'EMAIL_OAUTH_CLIENT_ID', 'EMAIL_OAUTH_CLIENT_SECRET', 'EMAIL_OAUTH_REFRESH_TOKEN'],
        note: 'SMTP credentials live only in server environment variables (Coolify secrets). They are never stored in the database or shown here.',
      },
    });
  } catch (error) { return next(error); }
});

router.post('/smtp/verify', requireTrustedRequest, async (req, res, next) => {
  try {
    const wait = rateLimited(`verify:${req.admin._id}`, 10, 15 * 60 * 1000);
    if (wait) { res.set('Retry-After', String(wait)); return fail(res, 429, 'rate_limited', 'Too many connection tests. Try again later.'); }
    const result = await verifyConnection();
    const lastVerification = { at: new Date(), ok: result.ok, mode: result.mode, message: String(result.message || '').slice(0, 500), by: req.admin.email };
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { lastVerification } }, { upsert: true });
    invalidateSettings();
    await audit(req, 'email_smtp_verified', result.ok, { mode: result.mode, durationMs: result.durationMs, code: result.code || '' });
    return res.json({ data: { ...result, at: lastVerification.at } });
  } catch (error) { return next(error); }
});

/* --------------------------- Sender identities -------------------------- */

router.get('/senders', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    const items = senderView(settings);
    const jobIds = items.map((item) => item.verification.testJobId).filter(Boolean);
    const jobs = new Map((await EmailJob.find({ _id: { $in: jobIds } }).select('status acceptedAt failureReason').lean()).map((job) => [String(job._id), job]));
    return res.json({
      data: items.map((item) => {
        const job = item.verification.testJobId ? jobs.get(item.verification.testJobId) : null;
        return { ...item, testJob: job ? { status: job.status, acceptedAt: job.acceptedAt, failureReason: job.failureReason || '' } : null };
      }),
      meta: { replyTo: require('../services/email/senderRegistry').replyToAddress(), testRecipientsRule: config.list('EMAIL_TEST_RECIPIENTS').length ? 'Only addresses in EMAIL_TEST_RECIPIENTS.' : `Only @${config.allowedSenderDomain()} addresses.` },
    });
  } catch (error) { return next(error); }
});

/** Sender for test/confirm. The seller sender may be unconfigured: say why. */
function senderForAction(req, res) {
  if (req.params.key === 'sellers') {
    const seller = sellerIdentity();
    if (!seller.configured) { fail(res, 409, 'seller_sender_not_configured', seller.problems.join(' ')); return null; }
  }
  const identity = findIdentity(req.params.key);
  if (!identity) { fail(res, 404, 'not_found', 'Unknown or misconfigured sender identity.'); return null; }
  return identity;
}

router.post('/senders/:key/test', requireTrustedRequest, async (req, res, next) => {
  try {
    const identity = senderForAction(req, res);
    if (!identity) return null;
    const to = String(req.body?.to || req.admin.email || '').trim().toLowerCase();
    if (!config.testRecipientAllowed(to)) return fail(res, 400, 'test_recipient_not_allowed', config.list('EMAIL_TEST_RECIPIENTS').length ? 'Test emails can only go to addresses in EMAIL_TEST_RECIPIENTS.' : `Test emails can only go to @${config.allowedSenderDomain()} addresses.`);
    if (!config.canDeliver()) return fail(res, 409, 'transport_not_ready', `Email transport is not ready: ${config.transportProblems().join(' ')}`);
    const wait = rateLimited(`sender-test:${req.admin._id}`, 20, 60 * 60 * 1000);
    if (wait) { res.set('Retry-After', String(wait)); return fail(res, 429, 'rate_limited', 'Too many test emails. Try again later.'); }
    const now = new Date();
    const result = await enqueueEmail({
      templateId: 'system.test', to, isTest: true, bypassActivation: true, testSender: identity.key, createdBy: req.admin.email,
      idempotencyKey: `sender-test:${identity.key}:${now.getTime()}`,
      vars: { senderAddress: identity.address, senderLabel: identity.label, sentBy: req.admin.email, sentAt: require('../services/email/events').formatDateTime(now), transport: config.transportMode() },
    });
    if (result.status !== 'queued') return fail(res, 409, 'not_queued', `The test email could not be queued (${result.reason || result.status}).`);
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { [`senderVerification.${identity.key}`]: { testedAt: now, testJobId: result.job._id, testRecipient: to, address: identity.address, acceptedAt: null, confirmedAt: null, confirmedBy: '', note: '' } } }, { upsert: true });
    invalidateSettings();
    await audit(req, 'email_sender_test_queued', true, { sender: identity.key, to: config.mask(to), emailJobId: String(result.job._id) });
    return res.status(202).json({ data: { emailJobId: String(result.job._id), status: 'queued', to } });
  } catch (error) { return next(error); }
});

router.post('/senders/:key/confirm', requireTrustedRequest, async (req, res, next) => {
  try {
    const identity = senderForAction(req, res);
    if (!identity) return null;
    const settings = await getSettings({ fresh: true });
    const verification = verificationFor(settings, identity.key);
    if (!verification?.testJobId) return fail(res, 409, 'no_test', 'Send a test email from this identity first.');
    const job = await EmailJob.findById(verification.testJobId).select('status acceptedAt').lean();
    if (verification.address && verification.address !== identity.address) return fail(res, 409, 'sender_changed', `The tested address (${verification.address}) is no longer the configured address. Send a new test.`);
    if (!job || job.status !== 'smtp_accepted') return fail(res, 409, 'test_not_accepted', 'The test email has not been accepted by the mail server yet.');
    if (req.body?.received !== true || req.body?.authenticationPassed !== true) return fail(res, 400, 'confirmation_required', 'Confirm that the email arrived and that Gmail “Show original” shows SPF, DKIM and DMARC as PASS.');
    const note = plain(req.body?.note, 300);
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { [`senderVerification.${identity.key}.acceptedAt`]: job.acceptedAt, [`senderVerification.${identity.key}.confirmedAt`]: new Date(), [`senderVerification.${identity.key}.confirmedBy`]: req.admin.email, [`senderVerification.${identity.key}.note`]: note } });
    invalidateSettings();
    await audit(req, 'email_sender_confirmed', true, { sender: identity.key, address: identity.address });
    return res.json({ data: { key: identity.key, confirmed: true } });
  } catch (error) { return next(error); }
});

/* ------------------------------ Automations ----------------------------- */

router.get('/automations', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    const templatesByEvent = new Map();
    TEMPLATES.forEach((template) => { if (template.eventKey) templatesByEvent.set(template.eventKey, template); });
    return res.json({
      data: AUTOMATIONS.map((item) => {
        const template = templatesByEvent.get(item.key);
        const sender = template ? findIdentity(template.sender) : findIdentity(item.group === 'reports' || item.group === 'internal' ? 'notifications' : 'system');
        return { ...item, groupLabel: GROUPS[item.group] || item.group, enabled: isAutomationEnabled(settings, item.key), templateId: template?.id || (item.group === 'internal' ? 'internal.alert' : item.group === 'reports' ? 'report.business' : ''), sender: sender?.address || '' };
      }),
      meta: { active: settings.active, groups: GROUPS },
    });
  } catch (error) { return next(error); }
});

router.put('/automations/:key', requireTrustedRequest, async (req, res, next) => {
  try {
    const definition = getAutomation(req.params.key);
    if (!definition) return fail(res, 404, 'not_found', 'Unknown automation.');
    if (typeof req.body?.enabled !== 'boolean') return fail(res, 400, 'validation_error', 'Choose on or off.');
    const enabled = req.body.enabled;
    if (definition.essential && !enabled) {
      if (req.body?.acknowledgeRisk !== true) return fail(res, 409, 'acknowledgement_required', definition.dependency || 'This automation is essential.', { essential: true });
      const reauth = await checkReauthentication(req);
      if (!reauth.ok) return res.status(reauth.status).json(reauth.body);
    }
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { [`automations.${storageKey(definition.key)}`]: enabled } }, { upsert: true });
    invalidateSettings();
    await audit(req, 'email_automation_changed', true, { key: definition.key, enabled, essential: Boolean(definition.essential) });
    return res.json({ data: { key: definition.key, enabled } });
  } catch (error) { return next(error); }
});

/* ------------------------------- Templates ------------------------------ */

function templateView(template, override) {
  const sender = findIdentity(template.sender);
  const essential = Boolean(template.eventKey && getAutomation(template.eventKey)?.essential);
  return {
    id: template.id, name: template.name, category: template.category, eventKey: template.eventKey || '', description: template.description || '',
    sender: template.sender, senderAddress: sender?.address || '', replyTo: template.replyTo ? require('../services/email/senderRegistry').replyToAddress() : '',
    requiredVars: template.requiredVars || [], placeholders: template.placeholders || [], version: template.version, manual: Boolean(template.manual),
    footerKind: template.footerKind, essential,
    active: override ? override.active !== false : true,
    override: override ? { subject: override.subject || '', intro: override.intro || '', active: override.active !== false, updatedBy: override.updatedBy || '', updatedAt: override.updatedAt } : null,
  };
}

router.get('/templates', async (req, res, next) => {
  try {
    const overrides = new Map((await EmailTemplateOverride.find().lean()).map((item) => [item.templateId, item]));
    return res.json({ data: TEMPLATES.map((template) => templateView(template, overrides.get(template.id))) });
  } catch (error) { return next(error); }
});

async function previewTemplate(template, draft) {
  const stored = await EmailTemplateOverride.findOne({ templateId: template.id }).lean();
  const override = draft ? { subject: plain(draft.subject, 200), intro: plain(draft.intro, 1000), active: true } : stored;
  const sample = template.sample();
  const footer = { senderAddress: findIdentity(template.sender)?.address, unsubscribeUrl: template.category === 'marketing' ? 'https://fastxhorizon.com/newsletter/unsubscribe?sample=1' : '' };
  const rendered = render(template.id, { ...sample, ...(footer.unsubscribeUrl ? { unsubscribeUrl: footer.unsubscribeUrl } : {}) }, { override, footer });
  return { subject: rendered.subject, html: rendered.html, text: rendered.text, from: footer.senderAddress, sampleData: true };
}

router.get('/templates/:id/preview', async (req, res, next) => {
  try {
    const template = getTemplate(req.params.id);
    if (!template) return fail(res, 404, 'not_found', 'Unknown template.');
    return res.json({ data: await previewTemplate(template, null) });
  } catch (error) { return next(error); }
});

router.post('/templates/:id/preview', requireTrustedRequest, async (req, res, next) => {
  try {
    const template = getTemplate(req.params.id);
    if (!template) return fail(res, 404, 'not_found', 'Unknown template.');
    const draft = { subject: plain(req.body?.subject, 200), intro: plain(req.body?.intro, 1000) };
    const problems = validateOverride(template, draft);
    if (problems.length) return fail(res, 400, 'validation_error', problems[0], { problems });
    return res.json({ data: await previewTemplate(template, draft) });
  } catch (error) {
    if (error instanceof TemplateError) return fail(res, 400, 'template_error', error.message);
    return next(error);
  }
});

router.put('/templates/:id/override', requireTrustedRequest, async (req, res, next) => {
  try {
    const template = getTemplate(req.params.id);
    if (!template) return fail(res, 404, 'not_found', 'Unknown template.');
    const subject = plain(req.body?.subject, 200).replace(/[\r\n]+/g, ' ');
    const intro = plain(req.body?.intro, 1000);
    const active = req.body?.active !== false;
    const essential = Boolean(template.eventKey && getAutomation(template.eventKey)?.essential);
    if (!active && (essential || template.manual || template.category === 'test')) return fail(res, 400, 'cannot_deactivate', essential ? 'Essential security templates cannot be switched off here. Use Email Automations (requires confirmation).' : 'This template cannot be switched off.');
    const problems = validateOverride(template, { subject, intro });
    if (problems.length) return fail(res, 400, 'validation_error', problems[0], { problems });
    const previous = await EmailTemplateOverride.findOne({ templateId: template.id }).lean();
    const saved = await EmailTemplateOverride.findOneAndUpdate({ templateId: template.id }, { $set: { subject, intro, active, updatedBy: req.admin.email } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
    await audit(req, 'email_template_customised', true, { templateId: template.id, active, previous: previous ? { subject: previous.subject, intro: previous.intro, active: previous.active } : null });
    return res.json({ data: templateView(template, saved) });
  } catch (error) { return next(error); }
});

router.delete('/templates/:id/override', requireTrustedRequest, async (req, res, next) => {
  try {
    const template = getTemplate(req.params.id);
    if (!template) return fail(res, 404, 'not_found', 'Unknown template.');
    const previous = await EmailTemplateOverride.findOneAndDelete({ templateId: template.id }).lean();
    await audit(req, 'email_template_reset', true, { templateId: template.id, previous: previous ? { subject: previous.subject, intro: previous.intro, active: previous.active } : null });
    return res.json({ data: templateView(template, null) });
  } catch (error) { return next(error); }
});

/* --------------------------------- Jobs --------------------------------- */

router.get('/jobs', async (req, res, next) => {
  try {
    const view = Object.prototype.hasOwnProperty.call(VIEWS, req.query.view) ? req.query.view : 'history';
    const filter = {};
    if (VIEWS[view]) filter.status = { $in: VIEWS[view] };
    const status = String(req.query.status || '');
    if (status && EmailJob.STATUSES.includes(status) && (!VIEWS[view] || VIEWS[view].includes(status))) filter.status = status;
    const category = String(req.query.category || '');
    if (category && EmailJob.CATEGORIES.includes(category)) filter.category = category;
    if (req.query.includeTests !== '1') filter.isTest = { $ne: true };
    const search = plain(req.query.search, 120).toLowerCase();
    if (search) {
      if (/^[a-f0-9]{24}$/.test(search)) filter._id = search;
      else if (search.includes('@')) filter.to = search;
      else filter['related.orderNumber'] = search.toUpperCase();
    }
    const page = Math.max(1, Math.min(200, Number.parseInt(req.query.page, 10) || 1));
    const pageSize = 50;
    const sort = view === 'queue' ? { priority: 1, runAt: 1 } : { createdAt: -1 };
    const [items, total] = await Promise.all([
      EmailJob.find(filter).sort(sort).skip((page - 1) * pageSize).limit(pageSize).lean(),
      EmailJob.countDocuments(filter),
    ]);
    return res.json({ data: items.map(jobListView), meta: { page, pageSize, total, view } });
  } catch (error) { return next(error); }
});

router.get('/jobs/:id', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'not_found', 'Email not found.');
    const job = await EmailJob.findById(req.params.id).lean();
    if (!job) return fail(res, 404, 'not_found', 'Email not found.');
    return res.json({ data: jobDetailView(job) });
  } catch (error) { return next(error); }
});

router.get('/jobs/:id/preview', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'not_found', 'Email not found.');
    const job = await EmailJob.findById(req.params.id).lean();
    const template = job && getTemplate(job.templateId);
    if (!template) return fail(res, 404, 'not_found', 'Email not found.');
    const override = await EmailTemplateOverride.findOne({ templateId: job.templateId }).lean();
    const rendered = render(job.templateId, previewVars(job, template), { override, footer: { senderAddress: job.fromAddress, unsubscribeUrl: template.category === 'marketing' ? 'https://fastxhorizon.com/#hidden' : '' } });
    return res.json({ data: { subject: job.subject || rendered.subject, html: rendered.html, text: rendered.text, note: 'Rendered from the stored data with the current template. One-time links and codes are hidden.' } });
  } catch (error) {
    if (error instanceof TemplateError) return fail(res, 409, 'template_error', `Preview unavailable: ${error.message}`);
    return next(error);
  }
});

router.post('/jobs/:id/retry', requireTrustedRequest, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'not_found', 'Email not found.');
    const job = await EmailJob.findById(req.params.id).select('+sealed').lean();
    if (!job) return fail(res, 404, 'not_found', 'Email not found.');
    if (job.origin !== originTag()) return fail(res, 409, 'foreign_origin', 'This email was created by another environment or database and can never be sent from here.');
    const retryable = ['failed', 'uncertain', 'retry_scheduled', 'cancelled', 'bounced'];
    if (!retryable.includes(job.status)) return fail(res, 409, 'not_retryable', job.status === 'smtp_accepted' ? 'This email was already accepted by the mail server. Sending it again would create a duplicate.' : `An email with status “${job.status}” cannot be retried.`);
    if (job.status === 'bounced') return fail(res, 409, 'bounced', 'The address bounced permanently. Fix the address (and lift the suppression) before sending again.');
    if (['campaign_cancelled', 'foreign_origin'].includes(job.failureCode)) return fail(res, 409, 'not_retryable', 'This email was cancelled by a safety rule and cannot be retried.');
    const template = getTemplate(job.templateId);
    if (!template) return fail(res, 409, 'not_retryable', 'The template no longer exists.');
    const needsSecrets = (template.sensitiveVars || []).some((key) => (template.requiredVars || []).includes(key));
    if (needsSecrets && !job.sealed) return fail(res, 409, 'secrets_expired', 'This email contained a one-time link or code that has expired and been deleted. Ask the customer to request a new one.');
    if (['security', 'account'].includes(job.category) && job.expiresAt && job.expiresAt < new Date()) return fail(res, 409, 'expired', 'This security email has expired. The customer must request a new one.');
    if (job.status === 'uncertain') {
      if (req.body?.acceptDuplicateRisk !== true) return fail(res, 409, 'confirmation_required', 'The first attempt may already have been delivered. Confirm that you accept a possible duplicate.', { uncertain: true });
      const reauth = await checkReauthentication(req);
      if (!reauth.ok) return res.status(reauth.status).json(reauth.body);
    }
    const now = new Date();
    const expiresAt = job.expiresAt && job.expiresAt > now ? job.expiresAt : new Date(now.getTime() + 24 * 3600_000);
    const updated = await EmailJob.findOneAndUpdate(
      { _id: job._id, status: job.status },
      { $set: { status: 'queued', runAt: now, attempts: 0, expiresAt, failureCode: '', failureReason: '', sendStartedAt: null, leaseOwner: null, leaseUntil: null, purgeAt: null }, $push: { history: { at: now, status: 'queued', note: `manual retry by ${req.admin.email}` } } },
      { new: true },
    ).lean();
    if (!updated) return fail(res, 409, 'conflict', 'The email changed while you were looking at it. Reload and try again.');
    await audit(req, 'email_job_retried', true, { emailJobId: String(job._id), previousStatus: job.status, templateId: job.templateId });
    return res.json({ data: jobDetailView(updated) });
  } catch (error) { return next(error); }
});

router.post('/jobs/:id/cancel', requireTrustedRequest, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'not_found', 'Email not found.');
    const reason = plain(req.body?.reason, 200) || 'Cancelled by an administrator.';
    const updated = await EmailJob.findOneAndUpdate(
      { _id: req.params.id, status: { $in: PENDING } },
      { $set: { status: 'cancelled', failureCode: 'admin_cancelled', failureReason: reason, sealed: null, purgeAt: new Date(Date.now() + 30 * 86_400_000) }, $push: { history: { at: new Date(), status: 'cancelled', note: `cancelled by ${req.admin.email}` } } },
      { new: true },
    ).lean();
    if (!updated) return fail(res, 409, 'not_cancellable', 'Only emails that are still waiting can be cancelled.');
    await audit(req, 'email_job_cancelled', true, { emailJobId: String(updated._id), templateId: updated.templateId });
    return res.json({ data: jobDetailView(updated) });
  } catch (error) { return next(error); }
});

/* ------------------------------- Campaigns ------------------------------ */

function campaignView(item, counts = null) {
  return {
    id: String(item._id), subject: item.subject, heading: item.heading || '', preheader: item.preheader || '', body: item.body,
    ctaLabel: item.ctaLabel || '', ctaUrl: item.ctaUrl || '', productSkus: item.productSkus || [], audience: item.audience, status: item.status,
    scheduledAt: item.scheduledAt, recipients: item.recipients || 0, approvedRecipients: item.approvedRecipients ?? null,
    queued: item.queued || 0, sent: item.sent || 0, failed: item.failed || 0, suppressed: item.suppressed || 0, lastError: item.lastError || '',
    createdBy: item.createdByEmail || '', createdAt: item.createdAt, submittedAt: item.submittedAt, submittedBy: item.submittedBy || '',
    approvedAt: item.approvedAt, approvedBy: item.approvedBy || '', pausedAt: item.pausedAt, cancelledAt: item.cancelledAt, cancelledBy: item.cancelledBy || '',
    startedAt: item.startedAt, finishedAt: item.finishedAt, ...(counts ? { jobCounts: counts } : {}),
  };
}

async function findCampaign(req, res) {
  if (!mongoose.isValidObjectId(req.params.id)) { fail(res, 404, 'not_found', 'Campaign not found.'); return null; }
  const campaign = await NewsletterCampaign.findById(req.params.id).lean();
  if (!campaign) { fail(res, 404, 'not_found', 'Campaign not found.'); return null; }
  return campaign;
}

router.get('/campaigns', async (req, res, next) => {
  try {
    const items = await NewsletterCampaign.find().sort({ createdAt: -1 }).limit(100).lean();
    const settings = await getSettings();
    return res.json({ data: items.map((item) => campaignView(item)), meta: { marketingPaused: settings.marketingPaused, marketingEnabled: isAutomationEnabled(settings, 'marketing.campaigns'), rateLimitPerHour: settings.rateLimits?.marketingPerHour } });
  } catch (error) { return next(error); }
});

router.get('/campaigns/:id', async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const [counts, recipients] = await Promise.all([campaigns.campaignCounts(campaign._id), campaigns.audienceRecipients(campaign.audience)]);
    const vars = await campaigns.campaignVars(campaign);
    const rendered = render('marketing.campaign', { ...vars, unsubscribeUrl: 'https://fastxhorizon.com/newsletter/unsubscribe?sample=1' }, { footer: { senderAddress: getIdentity('marketing').address, unsubscribeUrl: 'https://fastxhorizon.com/newsletter/unsubscribe?sample=1' } });
    return res.json({ data: { ...campaignView(campaign, counts), currentRecipients: recipients.length, preview: { subject: rendered.subject, html: rendered.html, text: rendered.text } } });
  } catch (error) { return next(error); }
});

router.post('/campaigns', requireTrustedRequest, async (req, res, next) => {
  try {
    const { input, errors } = campaigns.campaignInput(req.body);
    if (errors.length) return fail(res, 400, 'validation_error', errors[0], { problems: errors });
    const recipients = (await campaigns.audienceRecipients(input.audience)).length;
    const submit = req.body?.submit === true;
    const campaign = await NewsletterCampaign.create({ ...input, status: submit ? 'pending_approval' : 'draft', recipients, createdBy: req.admin._id, createdByEmail: req.admin.email, ...(submit ? { submittedAt: new Date(), submittedBy: req.admin.email } : {}) });
    await audit(req, 'email_campaign_created', true, { campaignId: String(campaign._id), status: campaign.status, audience: input.audience, recipients });
    return res.status(201).json({ data: campaignView(campaign.toObject()) });
  } catch (error) { return next(error); }
});

router.put('/campaigns/:id', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    if (!['draft', 'pending_approval'].includes(campaign.status)) return fail(res, 409, 'not_editable', 'Only drafts and campaigns awaiting approval can be edited.');
    const { input, errors } = campaigns.campaignInput(req.body);
    if (errors.length) return fail(res, 400, 'validation_error', errors[0], { problems: errors });
    const recipients = (await campaigns.audienceRecipients(input.audience)).length;
    // Any edit sends the campaign back to draft: an approval never covers changed content.
    const updated = await NewsletterCampaign.findOneAndUpdate({ _id: campaign._id, status: campaign.status }, { $set: { ...input, recipients, status: 'draft', submittedAt: null, submittedBy: '' } }, { new: true }).lean();
    if (!updated) return fail(res, 409, 'conflict', 'The campaign changed. Reload and try again.');
    await audit(req, 'email_campaign_edited', true, { campaignId: String(campaign._id) });
    return res.json({ data: campaignView(updated) });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/submit', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const updated = await NewsletterCampaign.findOneAndUpdate({ _id: campaign._id, status: 'draft' }, { $set: { status: 'pending_approval', submittedAt: new Date(), submittedBy: req.admin.email } }, { new: true }).lean();
    if (!updated) return fail(res, 409, 'not_draft', 'Only drafts can be submitted for approval.');
    await audit(req, 'email_campaign_submitted', true, { campaignId: String(campaign._id) });
    return res.json({ data: campaignView(updated) });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/test', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const to = String(req.body?.to || req.admin.email || '').trim().toLowerCase();
    if (!config.testRecipientAllowed(to)) return fail(res, 400, 'test_recipient_not_allowed', 'Test emails can only go to allowed staff addresses.');
    if (!config.canDeliver()) return fail(res, 409, 'transport_not_ready', 'Email transport is not ready.');
    const result = await enqueueEmail({
      templateId: 'marketing.campaign', to, isTest: true, bypassActivation: true, createdBy: req.admin.email,
      idempotencyKey: `campaign-test:${campaign._id}:${Date.now()}`, vars: await campaigns.campaignVars(campaign),
      unsubscribeUrl: `${config.siteUrl()}/newsletter/unsubscribe`, related: {},
    });
    if (result.status !== 'queued') return fail(res, 409, 'not_queued', `The test email could not be queued (${result.reason || result.status}).`);
    await audit(req, 'email_campaign_test_queued', true, { campaignId: String(campaign._id), emailJobId: String(result.job._id) });
    return res.status(202).json({ data: { emailJobId: String(result.job._id), to } });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/approve', requireTrustedRequest, requireReauthentication, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    if (campaign.status !== 'pending_approval') return fail(res, 409, 'not_pending', 'Only campaigns awaiting approval can be approved.');
    const settings = await getSettings({ fresh: true });
    if (!settings.active || !config.canDeliver()) return fail(res, 409, 'email_inactive', 'Email sending is not active. Activate it in Settings & Security first.');
    if (!isAutomationEnabled(settings, 'marketing.campaigns')) return fail(res, 409, 'marketing_disabled', 'Marketing campaigns are switched off in Email Automations.');
    const recipients = (await campaigns.audienceRecipients(campaign.audience)).length;
    if (!recipients) return fail(res, 409, 'no_recipients', 'There are no confirmed, non-suppressed subscribers in this audience.');
    if (Number(req.body?.confirmRecipients) !== recipients) return fail(res, 409, 'recipients_changed', `This campaign will go to ${recipients} confirmed subscribers. Enter that number to approve.`, { recipients });
    const updated = await NewsletterCampaign.findOneAndUpdate(
      { _id: campaign._id, status: 'pending_approval' },
      { $set: { status: 'scheduled', approvedAt: new Date(), approvedBy: req.admin.email, approvedRecipients: recipients, recipients } },
      { new: true },
    ).lean();
    if (!updated) return fail(res, 409, 'conflict', 'The campaign changed. Reload and try again.');
    await audit(req, 'email_campaign_approved', true, { campaignId: String(campaign._id), recipients, scheduledAt: campaign.scheduledAt, submittedBy: campaign.submittedBy });
    return res.json({ data: campaignView(updated) });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/reject', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const reason = plain(req.body?.reason, 300);
    const updated = await NewsletterCampaign.findOneAndUpdate({ _id: campaign._id, status: 'pending_approval' }, { $set: { status: 'draft', lastError: reason ? `Returned for changes: ${reason}` : 'Returned for changes.', submittedAt: null } }, { new: true }).lean();
    if (!updated) return fail(res, 409, 'not_pending', 'Only campaigns awaiting approval can be returned.');
    await audit(req, 'email_campaign_returned', true, { campaignId: String(campaign._id), reason });
    return res.json({ data: campaignView(updated) });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/pause', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const updated = await NewsletterCampaign.findOneAndUpdate({ _id: campaign._id, status: { $in: ['scheduled', 'sending'] } }, { $set: { status: 'paused', pausedAt: new Date() } }, { new: true }).lean();
    if (!updated) return fail(res, 409, 'not_pausable', 'Only scheduled or sending campaigns can be paused.');
    await audit(req, 'email_campaign_paused', true, { campaignId: String(campaign._id) });
    return res.json({ data: campaignView(updated) });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/resume', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const settings = await getSettings({ fresh: true });
    if (!settings.active) return fail(res, 409, 'email_inactive', 'Email sending is not active.');
    const nextStatus = campaign.startedAt ? 'sending' : 'scheduled';
    const updated = await NewsletterCampaign.findOneAndUpdate({ _id: campaign._id, status: 'paused' }, { $set: { status: nextStatus, pausedAt: null } }, { new: true }).lean();
    if (!updated) return fail(res, 409, 'not_paused', 'Only paused campaigns can be resumed.');
    await audit(req, 'email_campaign_resumed', true, { campaignId: String(campaign._id) });
    return res.json({ data: campaignView(updated) });
  } catch (error) { return next(error); }
});

router.post('/campaigns/:id/cancel', requireTrustedRequest, async (req, res, next) => {
  try {
    const campaign = await findCampaign(req, res);
    if (!campaign) return undefined;
    const updated = await NewsletterCampaign.findOneAndUpdate(
      { _id: campaign._id, status: { $in: ['draft', 'pending_approval', 'scheduled', 'sending', 'paused'] } },
      { $set: { status: 'cancelled', cancelledAt: new Date(), cancelledBy: req.admin.email, finishedAt: new Date() } },
      { new: true },
    ).lean();
    if (!updated) return fail(res, 409, 'not_cancellable', 'This campaign has already finished.');
    const cancelledJobs = await campaigns.cancelCampaignJobs(campaign._id);
    await audit(req, 'email_campaign_cancelled', true, { campaignId: String(campaign._id), cancelledJobs });
    return res.json({ data: { ...campaignView(updated), cancelledJobs } });
  } catch (error) { return next(error); }
});

router.post('/marketing/pause', requireTrustedRequest, async (req, res, next) => {
  try {
    const paused = req.body?.paused !== false;
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { marketingPaused: paused } }, { upsert: true });
    invalidateSettings();
    await audit(req, paused ? 'email_marketing_paused' : 'email_marketing_resumed', true);
    return res.json({ data: { marketingPaused: paused } });
  } catch (error) { return next(error); }
});

/* -------------------------------- Reports ------------------------------- */

router.get('/reports', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    const recent = await EmailJob.find({ templateId: 'report.business' }).sort({ createdAt: -1 }).limit(20).lean();
    const schedules = Object.fromEntries(reports.PERIODS.map((period) => {
      const value = settings.reports?.[period];
      return [period, value?.toObject ? value.toObject() : value];
    }));
    return res.json({
      data: {
        schedules, timezone: config.timezone(), recipients: settings.recipients?.management || [], enabled: Object.fromEntries(reports.PERIODS.map((period) => [period, isAutomationEnabled(settings, `report.${period}`)])),
        recent: recent.map(jobListView),
        definitions: ['Gross sales: orders placed in the period, excluding cancelled.', 'Payments collected: manual payments verified by staff in the period.', 'Net collected: payments collected minus refunds completed.', 'Profit is never shown: cost data is not recorded.'],
      },
    });
  } catch (error) { return next(error); }
});

function scheduleInput(value, period) {
  const input = value || {};
  const int = (raw, min, max, fallback) => { const n = Number.parseInt(raw, 10); return Number.isInteger(n) && n >= min && n <= max ? n : fallback; };
  const schedule = { enabled: input.enabled === true, hour: int(input.hour, 0, 23, 21), minute: int(input.minute, 0, 59, 0), attachCsv: input.attachCsv !== false };
  if (period === 'weekly') schedule.weekday = int(input.weekday, 0, 6, 0);
  if (period === 'monthly') schedule.dayOfMonth = int(input.dayOfMonth, 1, 28, 1);
  return schedule;
}

router.put('/reports/schedules', requireTrustedRequest, async (req, res, next) => {
  try {
    const set = {};
    for (const period of reports.PERIODS) {
      if (req.body?.[period]) set[`reports.${period}`] = scheduleInput(req.body[period], period);
    }
    if (!Object.keys(set).length) return fail(res, 400, 'validation_error', 'Nothing to change.');
    await EmailSettings.updateOne({ key: 'v1' }, { $set: set }, { upsert: true, runValidators: true });
    invalidateSettings();
    await audit(req, 'email_report_schedules_changed', true, { schedules: set });
    const settings = await getSettings({ fresh: true });
    return res.json({ data: Object.fromEntries(reports.PERIODS.map((period) => [period, settings.reports?.[period]?.toObject ? settings.reports[period].toObject() : settings.reports?.[period]])) });
  } catch (error) { return next(error); }
});

router.get('/reports/:period/preview', async (req, res, next) => {
  try {
    if (!reports.PERIODS.includes(req.params.period)) return fail(res, 404, 'not_found', 'Unknown report.');
    const vars = await reports.computeReport(req.params.period);
    const rendered = render('report.business', vars, { footer: { senderAddress: getIdentity('notifications').address } });
    return res.json({ data: { subject: rendered.subject, html: rendered.html, text: rendered.text, metrics: vars.metrics, periodLabel: vars.periodLabel } });
  } catch (error) { return next(error); }
});

router.post('/reports/:period/send', requireTrustedRequest, async (req, res, next) => {
  try {
    if (!reports.PERIODS.includes(req.params.period)) return fail(res, 404, 'not_found', 'Unknown report.');
    const settings = await getSettings({ fresh: true });
    if (!settings.active) return fail(res, 409, 'email_inactive', 'Email sending is not active.');
    const wait = rateLimited(`report-send:${req.admin._id}`, 10, 60 * 60 * 1000);
    if (wait) { res.set('Retry-After', String(wait)); return fail(res, 429, 'rate_limited', 'Too many manual reports. Try again later.'); }
    const result = await reports.sendReport(req.params.period, { manual: true, createdBy: req.admin.email });
    if (result.status === 'skipped') return fail(res, 409, result.reason, 'No management recipients are set. Add them in Internal Notifications.');
    const queued = result.results.filter((item) => item.status === 'queued').length;
    const skipped = result.results.filter((item) => item.status !== 'queued').map((item) => item.reason || item.status);
    await audit(req, 'email_report_sent_manually', queued > 0, { period: req.params.period, queued, skipped });
    return res.status(queued ? 202 : 409).json({ data: { queued, skipped }, message: queued ? `Queued for ${queued} recipient(s).` : `Not queued: ${[...new Set(skipped)].join(', ')}.` });
  } catch (error) { return next(error); }
});

/* ------------------------- Internal notifications ----------------------- */

router.get('/internal', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    const [recent, alertStates] = await Promise.all([
      EmailJob.find({ category: 'internal' }).sort({ createdAt: -1 }).limit(20).lean(),
      EmailAlertState.find().sort({ updatedAt: -1 }).limit(20).lean(),
    ]);
    return res.json({
      data: {
        recipients: Object.fromEntries(RECIPIENT_GROUPS.map((group) => [group, settings.recipients?.[group] || []])),
        routing: GROUP_RECIPIENTS,
        alertCooldownMinutes: settings.alertCooldownMinutes, highValueOrderThreshold: settings.highValueOrderThreshold, lowStockThreshold: settings.lowStockThreshold,
        automations: AUTOMATIONS.filter((item) => item.group === 'internal').map((item) => ({ key: item.key, label: item.label, enabled: isAutomationEnabled(settings, item.key) })),
        recent: recent.map(jobListView),
        alertStates: alertStates.map((item) => ({ key: item.alertKey, title: item.lastTitle || '', lastOccurredAt: item.lastOccurredAt, lastSentAt: item.lastSentAt, suppressedCount: item.suppressedCount || 0, updatedAt: item.updatedAt })),
        secondaryChannel: { dashboardBell: true, webhookConfigured: /^https:\/\//.test(String(process.env.EMAIL_ALERT_WEBHOOK_URL || '')) },
      },
    });
  } catch (error) { return next(error); }
});

router.put('/internal', requireTrustedRequest, requireReauthentication, async (req, res, next) => {
  try {
    const set = {};
    const problems = [];
    if (req.body?.recipients && typeof req.body.recipients === 'object') {
      for (const group of RECIPIENT_GROUPS) {
        if (!Array.isArray(req.body.recipients[group])) continue;
        const cleaned = [...new Set(req.body.recipients[group].map((value) => String(value || '').trim().toLowerCase()).filter(Boolean))];
        const invalid = cleaned.filter((value) => !require('../services/email/emailService').cleanRecipient(value));
        if (invalid.length) problems.push(`Invalid address in ${group}: ${invalid.join(', ')}`);
        if (cleaned.length > 10) problems.push(`At most 10 addresses in ${group}.`);
        set[`recipients.${group}`] = cleaned;
      }
    }
    const number = (key, min, max) => {
      if (req.body?.[key] === undefined) return;
      const value = Number(req.body[key]);
      if (!Number.isFinite(value) || value < min || value > max) problems.push(`${key} must be between ${min} and ${max}.`);
      else set[key] = value;
    };
    number('alertCooldownMinutes', 5, 1440);
    number('highValueOrderThreshold', 0, 100_000_000);
    number('lowStockThreshold', 0, 1000);
    if (problems.length) return fail(res, 400, 'validation_error', problems[0], { problems });
    if (!Object.keys(set).length) return fail(res, 400, 'validation_error', 'Nothing to change.');
    await EmailSettings.updateOne({ key: 'v1' }, { $set: set }, { upsert: true, runValidators: true });
    invalidateSettings();
    await audit(req, 'email_internal_settings_changed', true, { changed: Object.keys(set), recipientCounts: Object.fromEntries(Object.entries(set).filter(([key]) => key.startsWith('recipients.')).map(([key, value]) => [key, value.length])) });
    return res.json({ data: { saved: Object.keys(set) } });
  } catch (error) { return next(error); }
});

/* -------------------------- Settings & security ------------------------- */

router.get('/settings', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    return res.json({
      data: {
        active: settings.active, activatedAt: settings.activatedAt, activatedBy: settings.activatedBy, activationCutoffAt: settings.activationCutoffAt,
        deactivatedAt: settings.deactivatedAt, deactivatedBy: settings.deactivatedBy, deactivationReason: settings.deactivationReason,
        rateLimits: settings.rateLimits, retentionDays: settings.retentionDays, marketingPaused: settings.marketingPaused,
        checklist: activationChecklist(settings),
        safety: {
          environment: process.env.NODE_ENV || 'development', origin: originTag(), transportMode: config.transportMode(),
          devAllowlistCount: config.list('EMAIL_DEV_ALLOWED_RECIPIENTS').length, testRecipientsRule: config.list('EMAIL_TEST_RECIPIENTS').length ? 'EMAIL_TEST_RECIPIENTS' : `@${config.allowedSenderDomain()}`,
          payloadKeyConfigured: Boolean(process.env.EMAIL_PAYLOAD_KEY), adminAllowList: config.list('EMAIL_ADMIN_EMAILS').length > 0,
        },
      },
    });
  } catch (error) { return next(error); }
});

router.post('/settings/activate', requireTrustedRequest, requireReauthentication, async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    if (settings.active) return fail(res, 409, 'already_active', 'Email sending is already active.');
    const checklist = activationChecklist(settings);
    if (!checklist.ready) return fail(res, 409, 'checklist_failed', 'The activation checklist has unresolved items.', { checklist });
    if (req.body?.confirm !== 'ACTIVATE') return fail(res, 400, 'confirmation_required', 'Type ACTIVATE to confirm.');
    // The cutoff is always "now": orders, payments and accounts created
    // before this moment (or while email was off) are never emailed.
    const now = new Date();
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { active: true, activatedAt: now, activatedBy: req.admin.email, activationCutoffAt: now } }, { upsert: true });
    invalidateSettings();
    await audit(req, 'email_system_activated', true, { cutoff: now, transport: config.transportMode() });
    return res.json({ data: { active: true, activationCutoffAt: now } });
  } catch (error) { return next(error); }
});

// Emergency stop: deliberately needs no password so it is fast in an incident.
router.post('/settings/deactivate', requireTrustedRequest, async (req, res, next) => {
  try {
    const reason = plain(req.body?.reason, 300);
    if (reason.length < 3) return fail(res, 400, 'validation_error', 'Give a short reason.');
    const now = new Date();
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { active: false, deactivatedAt: now, deactivatedBy: req.admin.email, deactivationReason: reason } }, { upsert: true });
    invalidateSettings();
    let cancelled = 0;
    if (req.body?.cancelPending === true) {
      const result = await EmailJob.updateMany(
        { status: { $in: PENDING }, isTest: { $ne: true } },
        { $set: { status: 'cancelled', failureCode: 'emergency_disable', failureReason: `Cancelled when email was disabled: ${reason}`, sealed: null, purgeAt: new Date(now.getTime() + 30 * 86_400_000) }, $push: { history: { at: now, status: 'cancelled', note: `emergency disable by ${req.admin.email}` } } },
      );
      cancelled = result.modifiedCount || 0;
    }
    await audit(req, 'email_system_deactivated', true, { reason, cancelledPending: cancelled });
    return res.json({ data: { active: false, cancelledPending: cancelled }, message: cancelled ? `Email sending stopped. ${cancelled} waiting email(s) cancelled.` : 'Email sending stopped. Waiting emails stay queued and are not sent while inactive.' });
  } catch (error) { return next(error); }
});

router.put('/settings', requireTrustedRequest, requireReauthentication, async (req, res, next) => {
  try {
    const set = {};
    const problems = [];
    const limitsInput = req.body?.rateLimits || {};
    const bounds = { perMinute: [1, 300], perDay: [10, 10000], marketingPerHour: [1, 2000] };
    for (const [key, [min, max]] of Object.entries(bounds)) {
      if (limitsInput[key] === undefined) continue;
      const value = Number(limitsInput[key]);
      if (!Number.isInteger(value) || value < min || value > max) problems.push(`${key} must be a whole number between ${min} and ${max}.`);
      else set[`rateLimits.${key}`] = value;
    }
    if (req.body?.retentionDays !== undefined) {
      const value = Number(req.body.retentionDays);
      if (!Number.isInteger(value) || value < 7 || value > 730) problems.push('Retention must be between 7 and 730 days.');
      else set.retentionDays = value;
    }
    if (problems.length) return fail(res, 400, 'validation_error', problems[0], { problems });
    if (!Object.keys(set).length) return fail(res, 400, 'validation_error', 'Nothing to change.');
    await EmailSettings.updateOne({ key: 'v1' }, { $set: set }, { upsert: true, runValidators: true });
    invalidateSettings();
    await audit(req, 'email_settings_changed', true, { changes: set });
    return res.json({ data: { saved: Object.keys(set) } });
  } catch (error) { return next(error); }
});

/* ------------------------------ Suppressions ---------------------------- */

router.get('/suppressions', async (req, res, next) => {
  try {
    const search = plain(req.query.search, 120).toLowerCase();
    const filter = search ? { email: search } : {};
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const [items, total] = await Promise.all([
      EmailSuppression.find(filter).sort({ createdAt: -1 }).skip((page - 1) * 50).limit(50).lean(),
      EmailSuppression.countDocuments(filter),
    ]);
    return res.json({ data: items.map((item) => ({ id: String(item._id), email: search ? item.email : config.mask(item.email), reason: item.reason, scope: item.scope, source: item.source, detail: item.detail, createdAt: item.createdAt })), meta: { page, total } });
  } catch (error) { return next(error); }
});

router.post('/suppressions', requireTrustedRequest, async (req, res, next) => {
  try {
    const email = require('../services/email/emailService').cleanRecipient(req.body?.email);
    if (!email) return fail(res, 400, 'validation_error', 'Enter a valid email address.');
    const scope = req.body?.scope === 'all' ? 'all' : 'marketing';
    const detail = plain(req.body?.detail, 300);
    const saved = await EmailSuppression.findOneAndUpdate({ email }, { $set: { reason: 'manual', scope, source: `admin:${req.admin.email}`, detail } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
    await audit(req, 'email_suppression_added', true, { email: config.mask(email), scope });
    return res.status(201).json({ data: { id: String(saved._id), email: saved.email, reason: saved.reason, scope: saved.scope } });
  } catch (error) { return next(error); }
});

router.delete('/suppressions/:id', requireTrustedRequest, requireReauthentication, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return fail(res, 404, 'not_found', 'Not found.');
    const item = await EmailSuppression.findById(req.params.id).lean();
    if (!item) return fail(res, 404, 'not_found', 'Not found.');
    // Consent rule: an unsubscribe can only be undone by the person
    // subscribing again (double opt-in), never by an administrator.
    if (item.reason === 'unsubscribed' || item.reason === 'complaint') return fail(res, 409, 'consent_required', 'This person unsubscribed or complained. Only they can opt in again.');
    await EmailSuppression.deleteOne({ _id: item._id });
    await audit(req, 'email_suppression_removed', true, { email: config.mask(item.email), reason: item.reason });
    return res.json({ data: { removed: true } });
  } catch (error) { return next(error); }
});

/* ----------------------------- Seller emails ---------------------------- */
// Independent of the global activation above: its own switch, cutoff and
// sender verification. Everything defaults to OFF.

function sellerSenderView(settings) {
  const status = sellerSenderStatus(settings);
  const v = status.verification || {};
  return {
    key: 'sellers', label: status.identity.label, name: status.identity.name, address: status.identity.address, source: status.identity.source,
    fallbackKey: status.identity.fallbackKey, envKey: status.identity.envKey, fallbackEnvKey: status.identity.fallbackEnvKey, purpose: status.identity.purpose,
    configured: status.identity.configured, problems: status.identity.problems, verified: status.verified, ready: status.ready, requiresVerification: status.requiresVerification,
    verification: {
      testedAt: v.testedAt || null, testJobId: v.testJobId ? String(v.testJobId) : null, testedAddress: v.address || '', testRecipient: v.testRecipient ? config.mask(v.testRecipient) : '',
      confirmedAt: v.confirmedAt || null, confirmedBy: v.confirmedBy || '',
    },
  };
}

function sellerChecklist(settings) {
  const transport = config.describeTransport();
  const sender = sellerSenderView(settings);
  const production = config.isProduction();
  const items = [];
  const add = (key, label, ok, blocking, detail = '') => items.push({ key, label, ok: Boolean(ok), blocking, detail });
  add('global_active', 'Global email sending is active', settings.active, true, settings.active ? 'Active.' : 'Activate production email first (Settings). Seller email never runs without it.');
  add('transport', 'Email transport can deliver', transport.canDeliver, true, transport.problems.join(' ') || `Mode: ${transport.mode}`);
  add('seller_sender', 'Seller sender configured', sender.configured, true, sender.configured ? (sender.source === 'dedicated' ? `${sender.address} (EMAIL_SELLERS_FROM)` : `${sender.address} (fallback identity “${sender.fallbackKey}” via EMAIL_SELLERS_FALLBACK_IDENTITY)`) : sender.problems.join(' '));
  add('seller_sender_verified', 'Seller sender test-delivered and confirmed (SPF, DKIM, DMARC pass)', sender.verified || !sender.requiresVerification, sender.requiresVerification, sender.requiresVerification ? (sender.verified ? 'Confirmed.' : 'Send a test from the seller sender and confirm it below.') : 'Not required for capture mode.');
  add('site_url', 'PUBLIC_SITE_URL uses https in production (seller dashboard links)', !production || /^https:\/\//.test(config.siteUrl()), production, config.siteUrl());
  const enabled = SELLER_AUTOMATIONS.filter((item) => isAutomationEnabled(settings, item.key)).length;
  add('seller_events', 'At least one seller event switched on', enabled > 0, false, `${enabled} of ${SELLER_AUTOMATIONS.length} seller events on. All are off by default.`);
  return { ready: items.every((item) => item.ok || !item.blocking), items };
}

router.get('/seller', async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    const sender = sellerSenderView(settings);
    const [testJob, last24] = await Promise.all([
      sender.verification.testJobId ? EmailJob.findById(sender.verification.testJobId).select('status acceptedAt failureReason').lean() : null,
      EmailJob.aggregate([{ $match: { category: 'seller', isTest: { $ne: true }, updatedAt: { $gte: new Date(Date.now() - 24 * 3600_000) } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
    ]);
    const templates = new Map(TEMPLATES.filter((template) => template.category === 'seller').map((template) => [template.eventKey, template]));
    return res.json({
      data: {
        active: settings.sellerActive, effective: Boolean(settings.active && settings.sellerActive && sender.ready), globalActive: settings.active,
        activatedAt: settings.sellerActivatedAt, activatedBy: settings.sellerActivatedBy, activationCutoffAt: settings.sellerActivationCutoffAt,
        deactivatedAt: settings.sellerDeactivatedAt, deactivatedBy: settings.sellerDeactivatedBy, deactivationReason: settings.sellerDeactivationReason,
        sender: { ...sender, testJob: testJob ? { status: testJob.status, acceptedAt: testJob.acceptedAt, failureReason: testJob.failureReason || '' } : null },
        replyTo: require('../services/email/senderRegistry').replyToAddress(),
        checklist: sellerChecklist(settings),
        automations: SELLER_AUTOMATIONS.map((item) => ({ key: item.key, label: item.label, group: item.group, groupLabel: GROUPS[item.group] || item.group, enabled: isAutomationEnabled(settings, item.key), templateId: templates.get(item.key)?.id || '' })),
        last24h: Object.fromEntries(last24.map((row) => [row._id, row.n])),
        environmentKeys: ['EMAIL_SELLERS_FROM', 'EMAIL_SELLERS_FROM_NAME', 'EMAIL_SELLERS_FALLBACK_IDENTITY'],
        note: 'Seller emails go only to the store owner’s own account email, never to customers. Nothing is sent for events before the seller activation time.',
      },
    });
  } catch (error) { return next(error); }
});

router.post('/seller/activate', requireTrustedRequest, requireReauthentication, async (req, res, next) => {
  try {
    const settings = await getSettings({ fresh: true });
    if (settings.sellerActive) return fail(res, 409, 'already_active', 'Seller emails are already active.');
    const checklist = sellerChecklist(settings);
    if (!checklist.ready) return fail(res, 409, 'checklist_failed', 'The seller email checklist has unresolved items.', { checklist });
    if (req.body?.confirm !== 'ACTIVATE SELLER EMAILS') return fail(res, 400, 'confirmation_required', 'Type ACTIVATE SELLER EMAILS to confirm.');
    // Cutoff is always "now": seller events before this moment are never emailed.
    const now = new Date();
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { sellerActive: true, sellerActivatedAt: now, sellerActivatedBy: req.admin.email, sellerActivationCutoffAt: now } }, { upsert: true });
    invalidateSettings();
    await audit(req, 'email_seller_activated', true, { cutoff: now, sender: sellerSenderView(settings).address });
    return res.json({ data: { active: true, activationCutoffAt: now } });
  } catch (error) { return next(error); }
});

// Emergency stop for seller email only; customer and internal email continue.
router.post('/seller/deactivate', requireTrustedRequest, async (req, res, next) => {
  try {
    const reason = plain(req.body?.reason, 300);
    if (reason.length < 3) return fail(res, 400, 'validation_error', 'Give a short reason.');
    const now = new Date();
    await EmailSettings.updateOne({ key: 'v1' }, { $set: { sellerActive: false, sellerDeactivatedAt: now, sellerDeactivatedBy: req.admin.email, sellerDeactivationReason: reason } }, { upsert: true });
    invalidateSettings();
    let cancelled = 0;
    if (req.body?.cancelPending === true) {
      const result = await EmailJob.updateMany(
        { status: { $in: PENDING }, category: 'seller', isTest: { $ne: true } },
        { $set: { status: 'cancelled', failureCode: 'seller_disable', failureReason: `Cancelled when seller email was disabled: ${reason}`, sealed: null, purgeAt: new Date(now.getTime() + 30 * 86_400_000) }, $push: { history: { at: now, status: 'cancelled', note: `seller email disabled by ${req.admin.email}` } } },
      );
      cancelled = result.modifiedCount || 0;
    }
    await audit(req, 'email_seller_deactivated', true, { reason, cancelledPending: cancelled });
    return res.json({ data: { active: false, cancelledPending: cancelled }, message: cancelled ? `Seller emails stopped. ${cancelled} waiting seller email(s) cancelled.` : 'Seller emails stopped. Waiting seller emails stay queued and are not sent while seller email is off.' });
  } catch (error) { return next(error); }
});

/** Sends one seller template with sample data to an authorised company address. */
router.post('/seller/templates/:id/test', requireTrustedRequest, async (req, res, next) => {
  try {
    const template = getTemplate(req.params.id);
    if (!template || template.category !== 'seller') return fail(res, 404, 'not_found', 'Unknown seller template.');
    const seller = sellerIdentity();
    if (!seller.configured) return fail(res, 409, 'seller_sender_not_configured', seller.problems.join(' '));
    const to = String(req.body?.to || req.admin.email || '').trim().toLowerCase();
    if (!config.testRecipientAllowed(to)) return fail(res, 400, 'test_recipient_not_allowed', config.list('EMAIL_TEST_RECIPIENTS').length ? 'Test emails can only go to addresses in EMAIL_TEST_RECIPIENTS.' : `Test emails can only go to @${config.allowedSenderDomain()} addresses.`);
    if (!config.canDeliver()) return fail(res, 409, 'transport_not_ready', `Email transport is not ready: ${config.transportProblems().join(' ')}`);
    const wait = rateLimited(`seller-template-test:${req.admin._id}`, 30, 60 * 60 * 1000);
    if (wait) { res.set('Retry-After', String(wait)); return fail(res, 429, 'rate_limited', 'Too many test emails. Try again later.'); }
    const now = new Date();
    const result = await enqueueEmail({
      templateId: template.id, to, isTest: true, bypassActivation: true, createdBy: req.admin.email,
      idempotencyKey: `seller-template-test:${template.id}:${now.getTime()}`,
      vars: { ...template.sample(), isTestSend: true },
    });
    if (result.status !== 'queued') return fail(res, 409, 'not_queued', `The test email could not be queued (${result.reason || result.status}).`);
    await audit(req, 'email_seller_template_test_queued', true, { templateId: template.id, to: config.mask(to), emailJobId: String(result.job._id) });
    return res.status(202).json({ data: { emailJobId: String(result.job._id), status: 'queued', to, from: seller.address } });
  } catch (error) {
    if (error instanceof TemplateError) return fail(res, 400, 'template_error', error.message);
    return next(error);
  }
});

/* --------------------------------- Audit -------------------------------- */

router.get('/audit', async (req, res, next) => {
  try {
    const items = await AdminAuditLog.find({ action: /^(email_|customer_message_replied|newsletter_)/ }).sort({ createdAt: -1 }).limit(100).lean();
    return res.json({ data: items.map((item) => ({ id: String(item._id), action: item.action, success: item.success, email: item.email, ip: item.ip, createdAt: item.createdAt, metadata: item.metadata })) });
  } catch (error) { return next(error); }
});

module.exports = router;
module.exports.activationChecklist = activationChecklist;
module.exports.sellerChecklist = sellerChecklist;
// Test hook: clears in-memory rate limits between test cases.
module.exports.resetRateLimitsForTests = () => { limits.clear(); reauthFailures.clear(); };
