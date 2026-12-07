/**
 * Email configuration, read from the environment only. Secrets (SMTP
 * password, OAuth client secret / refresh token) never leave this module:
 * describeTransport() returns a masked, credential-free view for the admin UI.
 *
 * Transport modes
 *   google_relay  Google Workspace SMTP relay (smtp-relay.gmail.com:587,
 *                 STARTTLS required, authorised by the server's IP address
 *                 and/or SMTP AUTH as configured in the Admin console)
 *   smtp_auth     Authenticated SMTP (smtp.gmail.com with an app password or
 *                 any SMTP server with username + password)
 *   oauth2        Gmail SMTP with OAuth 2.0 (XOAUTH2) for one mailbox
 *   capture       Local development: nothing leaves the machine, messages are
 *                 written to EMAIL_CAPTURE_DIR as .eml files
 *   disabled      Nothing is sent
 */
const path = require('path');

const REAL_TRANSPORTS = ['google_relay', 'smtp_auth', 'oauth2'];
const TRANSPORTS = [...REAL_TRANSPORTS, 'capture', 'disabled'];

const env = (key, fallback = '') => String(process.env[key] ?? fallback).trim();
const bool = (key, fallback = false) => {
  const value = env(key);
  if (!value) return fallback;
  return value === 'true' || value === '1';
};

function isProduction() {
  return process.env.NODE_ENV === 'production';
}

function transportMode() {
  const configured = env('EMAIL_TRANSPORT').toLowerCase();
  if (TRANSPORTS.includes(configured)) return configured;
  // Safe defaults: production sends nothing until configured; development
  // captures locally and never reaches a real mailbox.
  return isProduction() ? 'disabled' : 'capture';
}

function smtpSettings() {
  const mode = transportMode();
  const defaultHost = mode === 'google_relay' ? 'smtp-relay.gmail.com' : mode === 'oauth2' || mode === 'smtp_auth' ? 'smtp.gmail.com' : '';
  const port = Number(env('SMTP_PORT', '587')) || 587;
  return {
    host: env('SMTP_HOST', defaultHost),
    port,
    // Port 465 is implicit TLS; 587 starts in plain text and must upgrade.
    secure: env('SMTP_SECURE') ? bool('SMTP_SECURE') : port === 465,
    requireTLS: env('SMTP_REQUIRE_TLS') ? bool('SMTP_REQUIRE_TLS') : true,
    user: env('SMTP_USER'),
    pass: String(process.env.SMTP_PASS || ''),
    // The relay logs the HELO name; Google recommends a real host name.
    heloName: env('SMTP_HELO_NAME'),
    oauth: {
      user: env('EMAIL_OAUTH_USER') || env('SMTP_USER'),
      clientId: env('EMAIL_OAUTH_CLIENT_ID'),
      clientSecret: String(process.env.EMAIL_OAUTH_CLIENT_SECRET || ''),
      refreshToken: String(process.env.EMAIL_OAUTH_REFRESH_TOKEN || ''),
    },
  };
}

/** Problems that stop the configured transport from being used. */
function transportProblems() {
  const mode = transportMode();
  const s = smtpSettings();
  const problems = [];
  if (mode === 'disabled') problems.push('EMAIL_TRANSPORT is disabled.');
  if (REAL_TRANSPORTS.includes(mode)) {
    if (!bool('EMAIL_ENABLED')) problems.push('EMAIL_ENABLED is not true.');
    if (!s.host) problems.push('SMTP_HOST is missing.');
    if (!s.secure && !s.requireTLS) problems.push('SMTP_REQUIRE_TLS must be true when SMTP_SECURE is false (TLS is mandatory).');
    if (mode === 'smtp_auth' && (!s.user || !s.pass)) problems.push('SMTP_USER and SMTP_PASS are required for authenticated SMTP.');
    if (mode === 'google_relay' && Boolean(s.user) !== Boolean(s.pass)) problems.push('Set both SMTP_USER and SMTP_PASS for relay SMTP AUTH, or neither for IP-based relay.');
    if (mode === 'oauth2' && (!s.oauth.user || !s.oauth.clientId || !s.oauth.clientSecret || !s.oauth.refreshToken)) problems.push('EMAIL_OAUTH_USER, EMAIL_OAUTH_CLIENT_ID, EMAIL_OAUTH_CLIENT_SECRET and EMAIL_OAUTH_REFRESH_TOKEN are required for OAuth 2.0.');
  }
  return problems;
}

/** Whether the transport can deliver right now (capture always can). */
function canDeliver() {
  const mode = transportMode();
  if (mode === 'capture') return true;
  return REAL_TRANSPORTS.includes(mode) && transportProblems().length === 0;
}

function isRealTransport() {
  return REAL_TRANSPORTS.includes(transportMode());
}

const mask = (value) => {
  const text = String(value || '');
  if (!text) return '';
  const [local, domain] = text.split('@');
  if (domain) return `${local.slice(0, 2)}${'•'.repeat(Math.max(1, local.length - 2))}@${domain}`;
  return `${text.slice(0, 2)}${'•'.repeat(Math.min(8, Math.max(1, text.length - 2)))}`;
};

/** Credential-free description of the transport for the admin UI. */
function describeTransport() {
  const mode = transportMode();
  const s = smtpSettings();
  return {
    mode,
    provider: env('EMAIL_PROVIDER', 'google_workspace'),
    enabledFlag: bool('EMAIL_ENABLED'),
    realTransport: REAL_TRANSPORTS.includes(mode),
    canDeliver: canDeliver(),
    problems: transportProblems(),
    host: REAL_TRANSPORTS.includes(mode) ? s.host : '',
    port: REAL_TRANSPORTS.includes(mode) ? s.port : null,
    secure: s.secure,
    requireTLS: s.requireTLS,
    tlsCertificateValidation: true,
    authentication: mode === 'oauth2' ? 'OAuth 2.0 (XOAUTH2)' : s.user && s.pass ? 'SMTP AUTH (username + password)' : mode === 'google_relay' ? 'IP address (Google Workspace relay allowlist)' : 'none',
    user: s.user ? mask(s.user) : '',
    passwordSet: Boolean(s.pass),
    oauthClientSet: Boolean(s.oauth.clientId && s.oauth.clientSecret),
    oauthRefreshTokenSet: Boolean(s.oauth.refreshToken),
    heloName: s.heloName,
    captureDir: mode === 'capture' ? captureDir() : '',
    environment: isProduction() ? 'production' : (process.env.NODE_ENV || 'development'),
  };
}

function captureDir() {
  return path.resolve(env('EMAIL_CAPTURE_DIR') || path.join(process.cwd(), 'data', 'email-capture'));
}

function allowedSenderDomain() {
  return env('EMAIL_ALLOWED_DOMAIN', 'fastxhorizon.com').toLowerCase();
}

function siteUrl() {
  return env('PUBLIC_SITE_URL', 'http://127.0.0.1:3000').replace(/\/+$/, '');
}

function apiUrl() {
  return env('PUBLIC_API_URL', isProduction() ? 'https://api.fastxhorizon.com' : 'http://127.0.0.1:5000').replace(/\/+$/, '');
}

function logoUrl() {
  return env('EMAIL_LOGO_URL') || `${siteUrl()}/email/fastxhorizon-logo-email.png`;
}

function timezone() {
  return env('EMAIL_TIMEZONE', 'Asia/Karachi');
}

const list = (key) => env(key).split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);

/** Recipients allowed for admin test emails: explicit list, else the company domain. */
function testRecipientAllowed(address) {
  const email = String(address || '').toLowerCase();
  const allow = list('EMAIL_TEST_RECIPIENTS');
  if (allow.length) return allow.includes(email);
  return email.endsWith(`@${allowedSenderDomain()}`);
}

/**
 * Outside production a real transport may only reach explicitly allowed
 * addresses, so a development machine can never email real customers.
 */
function developmentRecipientAllowed(address) {
  if (isProduction() || !isRealTransport()) return true;
  return list('EMAIL_DEV_ALLOWED_RECIPIENTS').includes(String(address || '').toLowerCase());
}

module.exports = {
  REAL_TRANSPORTS, TRANSPORTS, env, bool, isProduction, transportMode, smtpSettings, transportProblems, canDeliver,
  isRealTransport, describeTransport, captureDir, allowedSenderDomain, siteUrl, apiUrl, logoUrl, timezone,
  testRecipientAllowed, developmentRecipientAllowed, mask, list,
};
