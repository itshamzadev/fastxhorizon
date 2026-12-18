/**
 * M&P Express Logistics configuration. Credentials come ONLY from the server
 * environment; they are never stored in MongoDB, never returned by any API
 * and never written to logs (see redact()).
 */

const DEFAULT_API_BASE_URL = 'https://mnpcourier.com/mycodapi/api';
const DEFAULT_TRACKING_API_URL = 'https://tracking.mulphilog.com.pk/api/CNTracking';
const PORTAL_URL = 'https://mnpcourier.com/cplight/login';
const PROVIDER_NAME = 'M&P Express Logistics';

function env(name, fallback = '') {
  const value = process.env[name];
  return value === undefined || value === null ? fallback : String(value).trim();
}

function intEnv(name, fallback, min, max) {
  const value = Number.parseInt(env(name), 10);
  if (!Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, value));
}

function readConfig() {
  return {
    // Merchant API (booking, bulk tracking, reports, void): needs credentials.
    envEnabled: env('MNP_ENABLED', 'false').toLowerCase() === 'true',
    // Public single-consignment tracking (CNTracking). Read-only and needs no
    // merchant credentials, so it has its own switch.
    trackingEnabled: env('MNP_TRACKING_ENABLED', 'false').toLowerCase() === 'true',
    username: env('MNP_USERNAME'),
    password: env('MNP_PASSWORD'),
    accountNo: env('MNP_ACCOUNT_NO'),
    subAccountId: env('MNP_SUB_ACCOUNT_ID'),
    locationId: env('MNP_LOCATION_ID'),
    returnLocation: env('MNP_RETURN_LOCATION'),
    insertType: env('MNP_INSERT_TYPE'),
    defaultService: env('MNP_DEFAULT_SERVICE', 'Overnight') || 'Overnight',
    apiBaseUrl: (env('MNP_API_BASE_URL', DEFAULT_API_BASE_URL) || DEFAULT_API_BASE_URL).replace(/\/+$/, ''),
    trackingApiUrl: (env('MNP_TRACKING_API_URL', DEFAULT_TRACKING_API_URL) || DEFAULT_TRACKING_API_URL).replace(/\/+$/, ''),
    trackingId: env('MNP_TRACKING_ID', '4') || '4',
    syncIntervalMinutes: intEnv('MNP_SYNC_INTERVAL_MINUTES', 30, 5, 24 * 60),
    timeoutMs: intEnv('MNP_TIMEOUT_MS', 20000, 3000, 60000),
  };
}

/** Which required values are missing (names only, never values). */
function missingSettings(config = readConfig()) {
  const required = {
    MNP_USERNAME: config.username,
    MNP_PASSWORD: config.password,
    MNP_ACCOUNT_NO: config.accountNo,
    MNP_LOCATION_ID: config.locationId,
    MNP_SUB_ACCOUNT_ID: config.subAccountId,
    MNP_RETURN_LOCATION: config.returnLocation,
  };
  return Object.entries(required).filter(([, value]) => !value).map(([name]) => name);
}

function credentialsConfigured(config = readConfig()) {
  return Boolean(config.username && config.password && config.accountNo);
}

/** Masks a value for display: "4T154" → "4T•••". */
function mask(value) {
  const text = String(value || '');
  if (!text) return '';
  if (text.length <= 3) return '•••';
  return `${text.slice(0, 2)}${'•'.repeat(Math.min(6, text.length - 2))}`;
}

/** Removes every configured secret (and credential query params) from a string. */
function redact(input, config = readConfig()) {
  let text = String(input ?? '');
  for (const secret of [config.password, config.username]) {
    if (secret && secret.length >= 3) text = text.split(secret).join('[redacted]');
  }
  return text.replace(/([?&](?:username|password|UserName|Password|userId)=)[^&\s"']*/gi, '$1[redacted]');
}

/** Safe configuration summary for the admin panel. */
function publicConfig(config = readConfig()) {
  return {
    provider: PROVIDER_NAME,
    envEnabled: config.envEnabled,
    trackingEnvEnabled: config.trackingEnabled,
    credentialsConfigured: credentialsConfigured(config),
    missing: missingSettings(config),
    usernameMasked: mask(config.username),
    accountNo: config.accountNo,
    subAccountId: config.subAccountId,
    locationId: config.locationId,
    returnLocation: config.returnLocation,
    insertType: config.insertType,
    defaultServiceFromEnv: config.defaultService,
    apiBaseUrl: config.apiBaseUrl,
    trackingApiUrl: config.trackingApiUrl,
    syncIntervalMinutesFromEnv: config.syncIntervalMinutes,
    portalUrl: PORTAL_URL,
  };
}

module.exports = { readConfig, missingSettings, credentialsConfigured, redact, mask, publicConfig, PORTAL_URL, PROVIDER_NAME };
