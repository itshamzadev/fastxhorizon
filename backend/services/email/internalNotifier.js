/**
 * Internal management notifications (notifications@).
 *
 * - Recipients come from the configured groups in Email Management; nothing
 *   is sent to customers from here.
 * - Repeating alerts (stock, failures) use an alert key with a cooldown: while
 *   cooling down, occurrences are counted and the next email reports how many
 *   were grouped. Per-record events (a new order) are deduplicated by key.
 * - Critical incidents also use a secondary channel (admin dashboard bell and
 *   an optional HTTPS webhook), because a broken email transport cannot report
 *   its own failure by email.
 * - Messages never contain credentials, payment proof files, backups or
 *   secret configuration: callers pass short summaries only.
 */
const crypto = require('crypto');
const EmailAlertState = require('../../models/emailAlertState');
const { getSettings } = require('./settingsStore');
const { safeEnqueue, cleanRecipient } = require('./emailService');
const { env } = require('./config');

const GROUP_RECIPIENTS = {
  orders: ['orders', 'management'],
  payments: ['payments', 'management'],
  inventory: ['inventory', 'management'],
  support: ['support', 'management'],
  system: ['system', 'management'],
  security: ['system', 'management'],
  database: ['system', 'management'],
  reports: ['management'],
};

function adminUrl(pathname = '') {
  const base = env('ADMIN_PANEL_URL', process.env.NODE_ENV === 'production' ? 'https://controlpanel.fastxhorizon.com' : 'http://127.0.0.1:5173').replace(/\/+$/, '');
  return `${base}${pathname}`;
}

async function recipientsFor(group) {
  const settings = await getSettings();
  const keys = GROUP_RECIPIENTS[group] || ['management'];
  const all = keys.flatMap((key) => settings.recipients?.[key] || []);
  return [...new Set(all.map(cleanRecipient).filter(Boolean))].slice(0, 15);
}

/**
 * Cooldown gate. Returns { send: boolean, groupedCount }.
 * Atomic: two processes cannot both win the same cooldown window.
 */
async function passCooldown(alertKey, title, cooldownMinutes) {
  const now = new Date();
  const threshold = new Date(now.getTime() - cooldownMinutes * 60_000);
  await EmailAlertState.updateOne({ alertKey }, { $setOnInsert: { alertKey, lastSentAt: null, suppressedCount: 0 } }, { upsert: true }).catch((error) => { if (error.code !== 11000) throw error; });
  const before = await EmailAlertState.findOneAndUpdate(
    { alertKey, $or: [{ lastSentAt: null }, { lastSentAt: { $lte: threshold } }] },
    { $set: { lastSentAt: now, suppressedCount: 0, lastOccurredAt: now, lastTitle: String(title).slice(0, 200) } },
    { new: false },
  );
  if (before) return { send: true, groupedCount: before.suppressedCount || 0 };
  await EmailAlertState.updateOne({ alertKey }, { $inc: { suppressedCount: 1 }, $set: { lastOccurredAt: now, lastTitle: String(title).slice(0, 200) } });
  return { send: false, groupedCount: 0 };
}

/**
 * @param {object} alert
 *   eventKey   automation key (internal.*) — must be enabled
 *   group      recipient group (orders, payments, inventory, support, system, security, database)
 *   dedupeKey  unique per occurrence for one-off events (new order)
 *   alertKey   for repeating alerts: grouped within the cooldown window
 *   critical   also notify via the secondary channel
 */
async function notifyInternal({ eventKey, group, dedupeKey, alertKey, title, summary, rows = [], table = null, tone = 'info', link = '', linkLabel = '', critical = false, eventAt = new Date() }) {
  try {
    const settings = await getSettings();
    let groupedCount = 0;
    if (alertKey) {
      const gate = await passCooldown(alertKey, title, settings.alertCooldownMinutes || 60);
      if (!gate.send) return { status: 'grouped' };
      groupedCount = gate.groupedCount;
    }
    if (critical) await secondaryAlert({ title, body: summary, dedupeKey: dedupeKey || `${alertKey}:${Date.now()}` });
    const recipients = await recipientsFor(group);
    if (!recipients.length) return { status: 'skipped', reason: 'no_recipients' };
    const occurrence = dedupeKey || `${alertKey}:${new Date().toISOString().slice(0, 16)}`;
    const results = [];
    for (const to of recipients) {
      // eslint-disable-next-line no-await-in-loop
      results.push(await safeEnqueue({
        templateId: 'internal.alert', automationKey: eventKey, to, eventAt,
        idempotencyKey: `internal:${occurrence}:${to}`,
        vars: { title, summary, rows, table, tone, link, linkLabel, groupedCount },
      }));
    }
    return { status: 'processed', results };
  } catch (error) {
    console.error('Internal notification failed:', error.message);
    return { status: 'error', reason: error.message };
  }
}

/**
 * Secondary channel for incidents (dashboard bell + optional webhook). Used
 * for email delivery failures, which must not depend on email.
 */
async function secondaryAlert({ title, body, dedupeKey }) {
  try {
    const { enqueueAdminNotification } = require('../adminNotifications');
    await enqueueAdminNotification({ type: 'system_alert', title: String(title).slice(0, 120), body: String(body || '').slice(0, 240), data: { kind: 'system_alert' }, dedupeKey: `system-alert:${dedupeKey}` });
  } catch (error) { console.error('Dashboard alert failed:', error.message); }
  const url = env('EMAIL_ALERT_WEBHOOK_URL');
  if (!/^https:\/\//i.test(url)) return;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    await fetch(url, {
      method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: `FASTXHORIZON alert: ${title}${body ? ` — ${body}` : ''}`, title, body, id: crypto.createHash('sha256').update(String(dedupeKey)).digest('hex').slice(0, 16), at: new Date().toISOString() }),
    });
    clearTimeout(timer);
  } catch (error) { console.error('Alert webhook failed:', error.message); }
}

module.exports = { notifyInternal, secondaryAlert, recipientsFor, passCooldown, adminUrl, GROUP_RECIPIENTS };
