/**
 * The single entry point for creating emails. Business code calls
 * enqueueEmail() (or the safe wrappers in events/) AFTER its own write
 * succeeded; the job is stored durably and sent by the worker. Nothing here
 * talks to SMTP, so checkout, payment verification etc. never wait for or
 * fail because of email.
 *
 * Safety rules applied at enqueue time:
 *   - the email system must be activated (except admin test emails)
 *   - the event's automation must be enabled
 *   - events that happened before the activation cutoff are never emailed
 *     (no historical floods)
 *   - seller emails also need the separate seller activation, its cutoff
 *     and a verified seller sender (see sellerGate.js)
 *   - one email per idempotency key (unique index)
 *   - the sender comes from the template, never from the caller
 *   - secrets are sealed (encrypted) and never stored in readable form
 */
const mongoose = require('mongoose');
const EmailJob = require('../../models/emailJob');
const EmailTemplateOverride = require('../../models/emailTemplateOverride');
const { getTemplate } = require('./templates/catalog');
const { render } = require('./templateRenderer');
const { resolveSender, replyToAddress, EMAIL_PATTERN } = require('./senderRegistry');
const { isAutomationEnabled } = require('./automations');
const { getSettings } = require('./settingsStore');
const { seal } = require('./secureVars');
const { sellerBlockReason } = require('./sellerGate');

const PRIORITY = { security: 1, test: 1, payment: 2, billing: 2, account: 3, order: 3, support: 4, seller: 4, internal: 4, system: 4, report: 5, marketing: 6 };
const DEFAULT_EXPIRY_HOURS = { security: 24, test: 2, payment: 72, billing: 168, account: 72, order: 72, support: 72, seller: 72, internal: 24, system: 24, report: 48, marketing: 168 };

let kick = () => {};
function setWorkerKick(fn) { kick = typeof fn === 'function' ? fn : () => {}; }

function originTag() {
  return `${process.env.NODE_ENV || 'development'}:${mongoose.connection?.name || 'unknown'}`;
}

function cleanRecipient(value) {
  const email = String(value || '').trim().toLowerCase();
  if (!email || email.length > 254 || /[\r\n,;<>]/.test(email) || !EMAIL_PATTERN.test(email)) return '';
  return email;
}

/** Splits vars into storable vars and sealed secrets. */
function splitVars(template, vars) {
  const plain = {};
  const secret = {};
  const sensitive = new Set(template.sensitiveVars || []);
  for (const [key, value] of Object.entries(vars || {})) {
    if (value === undefined) continue;
    if (sensitive.has(key)) secret[key] = value; else plain[key] = value;
  }
  return { plain, secret };
}

async function loadOverride(templateId) {
  return EmailTemplateOverride.findOne({ templateId }).lean();
}

/**
 * @returns {{ status: 'queued'|'duplicate'|'skipped', job?, reason? }}
 */
async function enqueueEmail({
  templateId, to, vars = {}, idempotencyKey, related = {}, runAt = null, attachments = [], manual = false,
  createdBy = '', eventAt = new Date(), bypassActivation = false, expiresAt = null, unsubscribeUrl = '', automationKey = '', isTest = false, testSender = '',
}) {
  const template = getTemplate(templateId);
  if (!template) throw new Error(`Unknown email template ${templateId}.`);
  if (!idempotencyKey) throw new Error('An idempotency key is required for every email.');
  if (manual && !template.manual) throw new Error('This template cannot be sent manually.');
  // Shared templates (internal alerts) are switched per event via automationKey.
  const eventKey = automationKey || template.eventKey || '';

  const settings = await getSettings();
  if (!bypassActivation) {
    if (!settings.active) return { status: 'skipped', reason: 'email_system_inactive' };
    if (eventKey && !isAutomationEnabled(settings, eventKey)) return { status: 'skipped', reason: 'automation_disabled' };
    if (settings.activationCutoffAt && new Date(eventAt) < settings.activationCutoffAt) return { status: 'skipped', reason: 'before_activation' };
    // Seller email has its own switch, cutoff and sender verification.
    if (template.category === 'seller') {
      const blocked = sellerBlockReason(settings, eventAt);
      if (blocked) return { status: 'skipped', reason: blocked };
    }
  }

  const recipient = cleanRecipient(to);
  if (!recipient) return { status: 'skipped', reason: 'invalid_recipient' };
  // Cheap duplicate check before rendering (the unique index is the real guard).
  const existing = await EmailJob.findOne({ idempotencyKey: String(idempotencyKey).slice(0, 300) }).lean();
  if (existing) return { status: 'duplicate', job: existing };

  const override = await loadOverride(templateId);
  if (override && override.active === false && !template.manual && template.category !== 'test') return { status: 'skipped', reason: 'template_inactive' };

  // Only the transport/sender test template may choose an identity (to verify
  // each alias); every other template is bound to its declared sender.
  if (testSender && template.category !== 'test') throw new Error('Only test emails can choose a sender identity.');
  const senderKey = testSender || template.sender;
  const identity = resolveSender(senderKey, { manual });
  const footer = { senderAddress: identity.address, unsubscribeUrl };
  const allVars = { ...vars, ...(unsubscribeUrl ? { unsubscribeUrl } : {}) };
  // Render now so bad data fails here, in the caller's logs, not silently later.
  const rendered = render(templateId, allVars, { override, footer });
  const { plain, secret } = splitVars(template, allVars);

  const now = new Date();
  const when = runAt ? new Date(runAt) : now;
  const doc = {
    idempotencyKey: String(idempotencyKey).slice(0, 300),
    templateId, templateVersion: template.version, category: template.category, eventKey,
    priority: PRIORITY[template.category] || 5,
    sender: senderKey, fromAddress: identity.address, fromName: identity.name,
    to: recipient, replyTo: template.replyTo ? replyToAddress() : '',
    subject: rendered.subject, vars: plain, sealed: Object.keys(secret).length ? seal(secret) : null,
    attachments, manual, createdBy, isTest: Boolean(isTest || template.category === 'test'),
    status: when > now ? 'scheduled' : 'queued', runAt: when,
    expiresAt: expiresAt || new Date(when.getTime() + (DEFAULT_EXPIRY_HOURS[template.category] || 72) * 3600_000),
    maxAttempts: template.category === 'marketing' ? 3 : 6,
    related, origin: originTag(),
    history: [{ status: when > now ? 'scheduled' : 'queued', note: manual ? `manual by ${createdBy}` : (eventKey || template.category) }],
  };
  try {
    const job = await EmailJob.create(doc);
    setImmediate(() => kick());
    return { status: 'queued', job };
  } catch (error) {
    if (error?.code === 11000) {
      const existing = await EmailJob.findOne({ idempotencyKey: doc.idempotencyKey }).lean();
      return { status: 'duplicate', job: existing };
    }
    throw error;
  }
}

/** Never throws: for use inside business flows after their write succeeded. */
async function safeEnqueue(options) {
  try {
    return await enqueueEmail(options);
  } catch (error) {
    console.error(`Email enqueue failed (${options?.templateId}):`, error.message);
    return { status: 'error', reason: error.message };
  }
}

module.exports = { enqueueEmail, safeEnqueue, originTag, cleanRecipient, setWorkerKick, PRIORITY, loadOverride };
