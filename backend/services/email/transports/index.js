/**
 * Builds the nodemailer transport for the configured mode. TLS certificate
 * validation is never disabled; port 587 must upgrade with STARTTLS.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const nodemailer = require('nodemailer');
const config = require('../config');

let cached = null;
let cachedKey = '';
let override = null;

function settingsKey() {
  const s = config.smtpSettings();
  return [config.transportMode(), s.host, s.port, s.secure, s.requireTLS, s.user, crypto.createHash('sha256').update(`${s.pass}|${s.oauth.clientSecret}|${s.oauth.refreshToken}`).digest('hex'), s.heloName].join('|');
}

function buildSmtp() {
  const mode = config.transportMode();
  const s = config.smtpSettings();
  const options = {
    host: s.host,
    port: s.port,
    secure: s.secure,
    requireTLS: !s.secure && s.requireTLS,
    // Certificate verification stays on. minVersion blocks obsolete TLS.
    tls: { rejectUnauthorized: true, minVersion: 'TLSv1.2', servername: s.host },
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 60_000,
    disableFileAccess: true,
    disableUrlAccess: true,
  };
  if (s.heloName) options.name = s.heloName;
  if (mode === 'oauth2') {
    options.auth = { type: 'OAuth2', user: s.oauth.user, clientId: s.oauth.clientId, clientSecret: s.oauth.clientSecret, refreshToken: s.oauth.refreshToken };
  } else if (s.user && s.pass) {
    options.auth = { user: s.user, pass: s.pass };
  }
  return nodemailer.createTransport(options);
}

/** Local capture: builds the real MIME message and writes it to disk. */
function buildCapture() {
  const streamer = nodemailer.createTransport({ streamTransport: true, buffer: true, newline: 'unix', disableFileAccess: true, disableUrlAccess: true });
  return {
    kind: 'capture',
    async sendMail(message) {
      const info = await streamer.sendMail(message);
      const dir = config.captureDir();
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${new Date().toISOString().replace(/[:.]/g, '-')}-${crypto.randomBytes(4).toString('hex')}.eml`);
      fs.writeFileSync(file, info.message);
      return { messageId: info.messageId, accepted: [].concat(message.to || []), rejected: [], response: `captured ${path.basename(file)}`, capturedFile: file };
    },
    async verify() { fs.mkdirSync(config.captureDir(), { recursive: true }); return true; },
  };
}

function getTransport() {
  if (override) return override;
  const mode = config.transportMode();
  if (mode === 'capture') return buildCapture();
  if (!config.canDeliver()) {
    const error = new Error(`Email transport unavailable: ${config.transportProblems().join(' ')}`);
    error.code = 'transport_unavailable';
    throw error;
  }
  const key = settingsKey();
  if (!cached || cachedKey !== key) {
    if (cached?.close) cached.close();
    cached = buildSmtp();
    cachedKey = key;
  }
  return cached;
}

/**
 * Connects, negotiates TLS and (where configured) authenticates without
 * sending a message. Returns a safe summary; never throws.
 */
async function verifyConnection() {
  const startedAt = Date.now();
  try {
    const transport = getTransport();
    await transport.verify();
    return { ok: true, mode: config.transportMode(), durationMs: Date.now() - startedAt, message: config.transportMode() === 'capture' ? 'Capture transport ready (local only, nothing leaves this machine).' : 'Connected, TLS negotiated and the server accepted the session.' };
  } catch (error) {
    return { ok: false, mode: config.transportMode(), durationMs: Date.now() - startedAt, message: safeError(error), code: error.code || error.responseCode || 'verify_failed' };
  }
}

/** Removes anything that could echo credentials from transport errors. */
function safeError(error) {
  const s = config.smtpSettings();
  let text = String(error?.response || error?.message || error || 'Unknown error');
  for (const secret of [s.pass, s.oauth.clientSecret, s.oauth.refreshToken].filter((item) => item && item.length >= 4)) text = text.split(secret).join('[redacted]');
  return text.replace(/(AUTH\s+\S+\s+)\S+/gi, '$1[redacted]').slice(0, 500);
}

/** Test hook: replace the transport (e.g. a fake that records messages). */
function setTransportForTests(value) { override = value; }

module.exports = { getTransport, verifyConnection, safeError, setTransportForTests };
