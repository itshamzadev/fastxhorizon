/**
 * Email worker: leases jobs from the outbox and sends them.
 *
 * Reliability rules
 *   - Leases: a job is claimed atomically (findOneAndUpdate) with a lease; any
 *     number of API instances can run the worker without double-sending.
 *   - Restart recovery: a job left "processing" after its lease expired is
 *     re-queued if sending had not started, or marked "uncertain" if it had
 *     (the provider may already have accepted it) — uncertain jobs are never
 *     retried automatically; an admin decides.
 *   - Retries: temporary failures (4xx, connection problems before the
 *     message was handed over) retry with exponential backoff and jitter.
 *     Permanent failures (5xx) stop immediately.
 *   - Rate limits: per minute, per day and marketing per hour (from settings)
 *     keep sending within Google Workspace limits.
 *   - Safety: jobs from another environment/database, expired jobs and jobs
 *     created while the system is inactive are never sent.
 */
const os = require('os');
const crypto = require('crypto');
const EmailJob = require('../../../models/emailJob');
const EmailSuppression = require('../../../models/emailSuppression');
const config = require('../config');
const { getTransport, safeError } = require('../transports');
const { render } = require('../templateRenderer');
const { getTemplate } = require('../templates/catalog');
const { resolveSender, formatFrom } = require('../senderRegistry');
const { getSettings } = require('../settingsStore');
const { unseal } = require('../secureVars');
const { originTag, setWorkerKick, loadOverride } = require('../emailService');
const { sellerSendingAllowed } = require('../sellerGate');

const WORKER_ID = `${os.hostname()}:${process.pid}:${crypto.randomBytes(3).toString('hex')}`;
const LEASE_MS = 3 * 60_000;
const BATCH = 10;
const PENDING = ['queued', 'scheduled', 'retry_scheduled'];
const BACKOFF_MINUTES = [1, 5, 15, 60, 180, 360];
const PRE_DATA_COMMANDS = new Set(['CONN', 'EHLO', 'HELO', 'LHLO', 'STARTTLS', 'AUTH PLAIN', 'AUTH LOGIN', 'AUTH XOAUTH2', 'AUTH CRAM-MD5', 'MAIL FROM', 'RCPT TO', 'API']);
const PRE_DATA_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EDNS', 'EAI_AGAIN', 'ETLS', 'EAUTH', 'ENOAUTH', 'EOAUTH2', 'transport_unavailable']);

let timer = null;
let running = false;
let attachmentBuilder = null;
const stats = { startedAt: null, ticks: 0, lastTickAt: null, lastError: '' };

/** Lazy to avoid a require cycle with invoices → models. */
function attachments() {
  if (!attachmentBuilder) attachmentBuilder = require('../attachments');
  return attachmentBuilder;
}

function history(status, note = '') {
  return { $push: { history: { $each: [{ at: new Date(), status, note: String(note).slice(0, 300) }], $slice: -30 } } };
}

function backoffDelay(attempt) {
  const minutes = BACKOFF_MINUTES[Math.min(BACKOFF_MINUTES.length - 1, Math.max(0, attempt - 1))];
  const jitter = 0.8 + Math.random() * 0.4;
  return Math.round(minutes * 60_000 * jitter);
}

/**
 * Classifies a send error:
 *   retry      safe to try again (nothing was handed over, or 4xx deferral)
 *   permanent  the server refused the message (5xx)
 *   uncertain  the connection failed while/after transmitting the message
 */
function classifySendError(error) {
  const responseCode = Number(error?.responseCode || 0);
  const command = String(error?.command || '').toUpperCase();
  const response = String(error?.response || '');
  if (responseCode >= 500) {
    const hardBounce = command === 'RCPT TO' && /^5\.1\.(1|2|3|10)/.test(response.replace(/^\d{3}[ -]/, ''));
    return { kind: 'permanent', hardBounce };
  }
  if (responseCode >= 400) return { kind: 'retry', deferred: true };
  if (error?.code === 'EENVELOPE') return { kind: 'permanent', hardBounce: false };
  if (PRE_DATA_COMMANDS.has(command) || PRE_DATA_CODES.has(error?.code)) return { kind: 'retry' };
  return { kind: 'uncertain' };
}

async function finish(job, status, fields = {}, note = '') {
  const settings = await getSettings();
  const purgeAt = new Date(Date.now() + (settings.retentionDays || 180) * 86_400_000);
  const update = {
    $set: { status, leaseOwner: null, leaseUntil: null, purgeAt, ...fields },
    ...history(status, note || fields.failureReason || fields.transportResponse || ''),
  };
  if (['smtp_accepted', 'suppressed', 'cancelled'].includes(status)) update.$set.sealed = null;
  await EmailJob.updateOne({ _id: job._id, leaseOwner: WORKER_ID }, update);
}

async function reschedule(job, delayMs, note, { consumeAttempt = true, failureCode = '', failureReason = '' } = {}) {
  await EmailJob.updateOne({ _id: job._id, leaseOwner: WORKER_ID }, {
    $set: { status: 'retry_scheduled', runAt: new Date(Date.now() + delayMs), leaseOwner: null, leaseUntil: null, sendStartedAt: null, failureCode, failureReason },
    ...(consumeAttempt ? {} : { $inc: { attempts: -1 } }),
    ...history('retry_scheduled', note),
  });
}

/** Expired, foreign and stale-lease jobs. Runs every tick. */
async function sweep() {
  const now = new Date();
  const origin = originTag();
  const cancel = (filter, reason) => EmailJob.updateMany(filter, {
    $set: { status: 'cancelled', failureCode: reason, failureReason: reason === 'expired' ? 'Expired before it could be sent.' : 'Created by another environment or database; never sent from here.', sealed: null, leaseOwner: null, leaseUntil: null, purgeAt: new Date(now.getTime() + 30 * 86_400_000) },
    ...history('cancelled', reason),
  });
  await cancel({ status: { $in: PENDING }, origin: { $ne: origin } }, 'foreign_origin');
  await cancel({ status: { $in: PENDING }, expiresAt: { $ne: null, $lt: now } }, 'expired');
  // Secrets of failed/uncertain jobs are kept only until the job expires.
  await EmailJob.updateMany({ status: { $in: ['failed', 'uncertain'] }, expiresAt: { $lt: now }, sealed: { $ne: null } }, { $set: { sealed: null } });
  // Lease expired while processing: the process died or restarted.
  const stale = await EmailJob.find({ status: 'processing', leaseUntil: { $lt: now } }).select('_id sendStartedAt').limit(100).lean();
  for (const job of stale) {
    if (job.sendStartedAt) {
      // eslint-disable-next-line no-await-in-loop
      await EmailJob.updateOne({ _id: job._id, status: 'processing', leaseUntil: { $lt: now } }, { $set: { status: 'uncertain', leaseOwner: null, leaseUntil: null, failureCode: 'interrupted', failureReason: 'The server stopped while this email was being sent. It may or may not have been delivered; it will not be retried automatically.' }, ...history('uncertain', 'interrupted during send') });
    } else {
      // eslint-disable-next-line no-await-in-loop
      await EmailJob.updateOne({ _id: job._id, status: 'processing', leaseUntil: { $lt: now } }, { $set: { status: 'retry_scheduled', runAt: now, leaseOwner: null, leaseUntil: null }, $inc: { attempts: -1 }, ...history('retry_scheduled', 'recovered after restart (not yet sent)') });
    }
  }
}

async function sentSince(ms, category = null) {
  const filter = { acceptedAt: { $gte: new Date(Date.now() - ms) } };
  if (category) filter.category = category;
  return EmailJob.countDocuments(filter);
}

function startOfDayInTimezone() {
  const now = new Date();
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: config.timezone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).formatToParts(now).map((p) => [p.type, p.value]));
  const elapsed = ((Number(parts.hour) % 24) * 3600 + Number(parts.minute) * 60 + Number(parts.second)) * 1000;
  return new Date(now.getTime() - elapsed);
}

/** Returns the claim filter for this tick, or null when nothing may be sent. */
async function claimFilter(settings) {
  const now = new Date();
  const filter = { status: { $in: PENDING }, runAt: { $lte: now }, $or: [{ leaseUntil: null }, { leaseUntil: { $lt: now } }] };
  if (!config.canDeliver()) return null;
  const limits = settings.rateLimits || {};
  if (await sentSince(60_000) >= (limits.perMinute || 30)) return null;
  if (await EmailJob.countDocuments({ acceptedAt: { $gte: startOfDayInTimezone() } }) >= (limits.perDay || 1500)) return null;
  const excluded = [];
  if (!settings.active) {
    // Before activation only admin test messages may leave.
    filter.isTest = true;
    return filter;
  }
  if (settings.marketingPaused || await sentSince(3_600_000, 'marketing') >= (limits.marketingPerHour || 200)) excluded.push('marketing');
  if (excluded.length) filter.category = { $nin: excluded };
  // Seller email waits (stays queued until it expires) while seller email is
  // off or its sender is not verified; admin test emails may still leave.
  if (!sellerSendingAllowed(settings)) filter.$nor = [{ category: 'seller', isTest: { $ne: true } }];
  return filter;
}

async function claim(settings) {
  const filter = await claimFilter(settings);
  if (!filter) return null;
  return EmailJob.findOneAndUpdate(filter, {
    $set: { status: 'processing', leaseOwner: WORKER_ID, leaseUntil: new Date(Date.now() + LEASE_MS) },
    $inc: { attempts: 1 },
    ...history('processing', WORKER_ID),
  }, { sort: { priority: 1, runAt: 1 }, new: true });
}

/** Policy checks immediately before sending. Returns a reason to stop, or null. */
async function preSendCheck(job) {
  const suppression = await EmailSuppression.findOne({ email: job.to }).lean();
  if (suppression && (suppression.scope === 'all' || job.category === 'marketing')) return { status: 'suppressed', reason: `Recipient suppressed (${suppression.reason}).` };
  if (!config.developmentRecipientAllowed(job.to)) return { status: 'suppressed', reason: 'Recipient not in EMAIL_DEV_ALLOWED_RECIPIENTS (development safety).' };
  if (job.templateId === 'marketing.campaign' && !job.isTest) {
    const NewsletterSubscriber = require('../../../models/newsletterSubscriber');
    const NewsletterCampaign = require('../../../models/newsletterCampaign');
    const [subscriber, campaign] = await Promise.all([
      NewsletterSubscriber.findById(job.related?.subscriberId).select('status email').lean(),
      NewsletterCampaign.findById(job.related?.campaignId).select('status').lean(),
    ]);
    if (!subscriber || subscriber.status !== 'confirmed' || subscriber.email !== job.to) return { status: 'suppressed', reason: 'Subscriber is no longer confirmed.' };
    if (!campaign || ['cancelled', 'failed'].includes(campaign.status)) return { status: 'cancelled', reason: 'Campaign was cancelled.' };
    if (campaign.status === 'paused') return { status: 'hold', reason: 'Campaign paused.' };
  }
  if (job.category === 'seller' && !job.isTest) return sellerRecipientCheck(job);
  return null;
}

/**
 * Recipient isolation for seller email, re-checked right before sending: the
 * job must still go to the current account email of the store owner it was
 * created for, and that user must still own the store. Otherwise it is
 * cancelled, never redirected.
 */
async function sellerRecipientCheck(job) {
  const settings = await getSettings();
  if (!sellerSendingAllowed(settings)) return { status: 'hold', reason: 'Seller email is switched off or its sender is not verified.' };
  const userId = job.related?.sellerUserId;
  if (!userId) return { status: 'cancelled', reason: 'Seller email without a seller account; not sent.' };
  const User = require('../../../models/user');
  const user = await User.findById(userId).select('email').lean();
  if (!user || String(user.email || '').trim().toLowerCase() !== job.to) return { status: 'cancelled', reason: 'The seller account email changed or the account was removed; not sent.' };
  if (job.related?.merchantId) {
    const Merchant = require('../../../models/merchant');
    const merchant = await Merchant.findById(job.related.merchantId).select('ownerUserId kind').lean();
    if (!merchant || merchant.kind !== 'third_party' || String(merchant.ownerUserId) !== String(userId)) return { status: 'cancelled', reason: 'The store no longer belongs to this seller account; not sent.' };
  }
  return null;
}

function buildHeaders(job, template) {
  const headers = { 'X-FXH-Email-Id': String(job._id), 'X-FXH-Template': `${job.templateId}@v${job.templateVersion}` };
  if (!job.manual) headers['Auto-Submitted'] = 'auto-generated';
  if (template.footerKind === 'marketing' && job.related?.subscriberId) {
    // RFC 8058 one-click unsubscribe: the mail client POSTs to the API; no login.
    const { unsubscribeSignature } = require('../../../routes/newsletter');
    const { replyToAddress } = require('../senderRegistry');
    const id = String(job.related.subscriberId);
    const oneClick = `${config.apiUrl()}/api/newsletter/unsubscribe?id=${encodeURIComponent(id)}&sig=${unsubscribeSignature(id)}`;
    headers['List-Unsubscribe'] = `<${oneClick}>, <mailto:${replyToAddress()}?subject=unsubscribe>`;
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click';
    headers['List-Id'] = 'FASTXHORIZON updates <updates.fastxhorizon.com>';
  }
  return headers;
}

async function processJob(job) {
  const template = getTemplate(job.templateId);
  if (!template) return finish(job, 'failed', { failureCode: 'unknown_template', failureReason: `Template ${job.templateId} no longer exists.` });

  const blocked = await preSendCheck(job);
  if (blocked?.status === 'hold') return reschedule(job, 5 * 60_000, blocked.reason, { consumeAttempt: false });
  if (blocked) return finish(job, blocked.status, { failureCode: blocked.status, failureReason: blocked.reason });

  let identity;
  try {
    // Test jobs may carry a chosen identity (sender verification); all others
    // are re-resolved from the template so a tampered job cannot change sender.
    const senderKey = template.category === 'test' && job.sender ? job.sender : template.sender;
    identity = resolveSender(senderKey, { manual: job.manual });
  } catch (error) {
    return finish(job, 'failed', { failureCode: 'sender_policy', failureReason: error.message });
  }

  let rendered;
  let sealedVars = {};
  let files = [];
  try {
    const withSecret = await EmailJob.findById(job._id).select('+sealed').lean();
    sealedVars = withSecret?.sealed ? unseal(withSecret.sealed) : {};
    const override = await loadOverride(job.templateId);
    rendered = render(job.templateId, { ...job.vars, ...sealedVars }, { override, footer: { senderAddress: identity.address, unsubscribeUrl: sealedVars.unsubscribeUrl } });
    files = await Promise.all((job.attachments || []).map((spec) => attachments().build(spec, job)));
  } catch (error) {
    return finish(job, 'failed', { failureCode: 'render_error', failureReason: String(error.message).slice(0, 500) });
  }

  const message = {
    from: formatFrom(identity),
    to: job.to,
    ...(job.replyTo ? { replyTo: job.replyTo } : {}),
    subject: rendered.subject,
    text: rendered.text,
    html: rendered.html,
    headers: buildHeaders(job, template),
    // Stable Message-ID: if a retry ever duplicates a message, mail clients
    // such as Gmail can recognise it as the same message.
    messageId: `<fxh-${job._id}@${config.allowedSenderDomain()}>`,
    attachments: files.filter(Boolean),
    disableFileAccess: true,
    disableUrlAccess: true,
  };

  await EmailJob.updateOne({ _id: job._id, leaseOwner: WORKER_ID }, { $set: { sendStartedAt: new Date(), lastAttemptAt: new Date(), fromAddress: identity.address, fromName: identity.name, subject: rendered.subject } });
  try {
    const info = await getTransport().sendMail(message);
    const rejected = [].concat(info?.rejected || []);
    if (rejected.length) throw Object.assign(new Error(`Recipient rejected: ${info.response || ''}`), { responseCode: 550, command: 'RCPT TO', response: String(info.response || '') });
    return finish(job, 'smtp_accepted', { acceptedAt: new Date(), providerMessageId: String(info?.messageId || '').slice(0, 250), transportResponse: String(info?.response || 'accepted').slice(0, 500), failureCode: '', failureReason: '' }, 'accepted by the mail server (not proof of inbox delivery)');
  } catch (error) {
    const outcome = classifySendError(error);
    const reason = safeError(error);
    if (outcome.kind === 'retry' && job.attempts < job.maxAttempts) {
      return reschedule(job, backoffDelay(job.attempts), `${outcome.deferred ? 'deferred' : 'temporary failure'}: ${reason}`, { failureCode: String(error.code || error.responseCode || 'temporary'), failureReason: reason });
    }
    if (outcome.kind === 'uncertain') {
      await finish(job, 'uncertain', { failureCode: String(error.code || 'uncertain'), failureReason: `Outcome unknown (${reason}). Not retried automatically to avoid a duplicate.` });
      void alertFailure(job, 'uncertain', reason);
      return null;
    }
    if (outcome.hardBounce) {
      await EmailSuppression.updateOne({ email: job.to }, { $setOnInsert: { email: job.to, reason: 'bounced', scope: 'all', source: 'smtp', detail: reason.slice(0, 300) } }, { upsert: true }).catch(() => {});
      await finish(job, 'bounced', { failureCode: String(error.responseCode || 'bounced'), failureReason: reason });
      return null;
    }
    await finish(job, 'failed', { failureCode: String(error.code || error.responseCode || 'failed'), failureReason: reason });
    void alertFailure(job, 'failed', reason);
    return null;
  }
}

/** Delivery problems go to the secondary channel, never only to email. */
async function alertFailure(job, status, reason) {
  try {
    const { secondaryAlert } = require('../internalNotifier');
    const hour = new Date().toISOString().slice(0, 13);
    await secondaryAlert({ title: `Email ${status}: ${job.templateId}`, body: `${job.category} email to ${config.mask(job.to)} ${status}. ${reason}`.slice(0, 240), dedupeKey: `email-${status}:${hour}` });
  } catch (error) { console.error('Email failure alert failed:', error.message); }
}

async function tick() {
  if (running) return;
  running = true;
  stats.ticks += 1;
  stats.lastTickAt = new Date();
  try {
    await sweep();
    const settings = await getSettings();
    for (let i = 0; i < BATCH; i += 1) {
      // eslint-disable-next-line no-await-in-loop
      const job = await claim(settings);
      if (!job) break;
      // eslint-disable-next-line no-await-in-loop
      await processJob(job).catch(async (error) => {
        console.error('Email job crashed:', error.message);
        await EmailJob.updateOne({ _id: job._id, leaseOwner: WORKER_ID }, { $set: { status: 'retry_scheduled', runAt: new Date(Date.now() + 60_000), leaseOwner: null, leaseUntil: null, failureReason: String(error.message).slice(0, 500) } }).catch(() => {});
      });
    }
    stats.lastError = '';
  } catch (error) {
    stats.lastError = error.message;
    console.error('Email worker tick failed:', error.message);
  } finally {
    running = false;
  }
}

function startWorker({ intervalMs = 5000 } = {}) {
  if (timer || process.env.EMAIL_WORKER_ENABLED === 'false') return false;
  stats.startedAt = new Date();
  setWorkerKick(() => setImmediate(() => tick().catch(() => {})));
  timer = setInterval(() => tick().catch(() => {}), intervalMs);
  timer.unref();
  setImmediate(() => tick().catch(() => {}));
  return true;
}

function stopWorker() {
  if (timer) clearInterval(timer);
  timer = null;
  setWorkerKick(null);
}

function workerStatus() {
  return { id: WORKER_ID, running: Boolean(timer), enabled: process.env.EMAIL_WORKER_ENABLED !== 'false', ...stats };
}

module.exports = { startWorker, stopWorker, tick, workerStatus, classifySendError, backoffDelay, sweep, WORKER_ID, startOfDayInTimezone };
