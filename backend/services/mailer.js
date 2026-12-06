/**
 * Outgoing email (SMTP). Nothing is sent unless every SMTP_* value and
 * MAIL_FROM are configured in the backend .env:
 *
 *   SMTP_HOST, SMTP_PORT, SMTP_USER, SMTP_PASS, MAIL_FROM
 *   SMTP_SECURE=true for port 465 (optional; defaults to port === 465)
 *
 * Callers must check isMailConfigured() and tell the admin honestly when
 * email delivery is unavailable instead of pretending a message was sent.
 */
const nodemailer = require('nodemailer');

let transport = null;
let transportKey = '';

function mailSettings() {
  const port = Number(process.env.SMTP_PORT || 0);
  return {
    host: String(process.env.SMTP_HOST || '').trim(),
    port,
    secure: process.env.SMTP_SECURE ? process.env.SMTP_SECURE === 'true' : port === 465,
    user: String(process.env.SMTP_USER || '').trim(),
    pass: String(process.env.SMTP_PASS || ''),
    from: String(process.env.MAIL_FROM || '').trim(),
  };
}

function isMailConfigured() {
  const s = mailSettings();
  return Boolean(s.host && s.port > 0 && s.user && s.pass && s.from);
}

/** Safe, credential-free description for the admin UI. */
function mailStatus() {
  const s = mailSettings();
  const missing = [['SMTP_HOST', s.host], ['SMTP_PORT', s.port > 0], ['SMTP_USER', s.user], ['SMTP_PASS', s.pass], ['MAIL_FROM', s.from]].filter(([, ok]) => !ok).map(([key]) => key);
  return { configured: missing.length === 0, from: missing.length === 0 ? s.from : '', missing };
}

function getTransport() {
  const s = mailSettings();
  const key = `${s.host}:${s.port}:${s.secure}:${s.user}`;
  if (!transport || key !== transportKey) {
    transport = nodemailer.createTransport({ host: s.host, port: s.port, secure: s.secure, auth: { user: s.user, pass: s.pass } });
    transportKey = key;
  }
  return transport;
}

/** Test hook: replace the SMTP transport (e.g. nodemailer jsonTransport). */
function setTransportForTests(value) { transport = value; transportKey = value ? '__test__' : ''; }

async function sendMail({ to, subject, text, html, headers }) {
  if (!isMailConfigured() && transportKey !== '__test__') {
    const error = new Error('Email delivery is not configured.');
    error.code = 'mail_not_configured';
    throw error;
  }
  return getTransport().sendMail({ from: mailSettings().from || 'test@localhost', to, subject, text, html, headers });
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

/** Plain text → simple branded HTML (paragraphs, line breaks, escaped). */
function textToHtml(text, footerHtml = '') {
  const body = String(text || '').trim().split(/\n{2,}/).map(p => `<p style="margin:0 0 14px;line-height:1.6">${escapeHtml(p).replace(/\n/g, '<br>')}</p>`).join('');
  return `<!doctype html><html><body style="margin:0;background:#f6f3ee;font-family:Arial,Helvetica,sans-serif;color:#2b2723"><div style="max-width:560px;margin:0 auto;padding:28px 20px"><div style="font-size:13px;letter-spacing:.22em;font-weight:700;color:#8a6a3b;margin-bottom:18px">FASTXHORIZON</div><div style="background:#fff;border-radius:12px;padding:26px 24px;font-size:15px">${body}</div><div style="font-size:12px;color:#7a736b;margin-top:16px;line-height:1.5">${footerHtml}</div></div></body></html>`;
}

module.exports = { isMailConfigured, mailStatus, sendMail, textToHtml, escapeHtml, setTransportForTests };
