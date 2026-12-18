const CourierSetting = require('../../models/courierSetting');
const { readConfig, missingSettings, credentialsConfigured, publicConfig } = require('./mnp/config');

class CourierError extends Error {
  constructor(status, code, message, fields = null) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

async function getSettings() {
  return CourierSetting.findOneAndUpdate({ key: 'mnp' }, { $setOnInsert: { key: 'mnp' } }, { new: true, upsert: true });
}

function serviceOptions(config = readConfig()) {
  const fromEnv = String(process.env.MNP_SERVICES || '').split(',').map((value) => value.trim()).filter(Boolean);
  const list = fromEnv.length ? fromEnv : ['Overnight', 'Second Day'];
  if (config.defaultService && !list.includes(config.defaultService)) list.unshift(config.defaultService);
  return list.slice(0, 12);
}

/**
 * Whether real M&P bookings may be made. Everything must hold: server flag,
 * complete credentials, admin switch, and a passing connection test.
 */
function courierState(settings, config = readConfig()) {
  const missing = missingSettings(config);
  const reasons = [];
  if (!config.envEnabled) reasons.push('MNP_ENABLED is not true on the server.');
  if (missing.length) reasons.push(`Missing server settings: ${missing.join(', ')}.`);
  if (!settings?.enabled) reasons.push('M&P is switched off in Courier Settings.');
  if (!settings?.connection?.ok) reasons.push('The M&P connection has not passed a test yet.');
  const syncInterval = Number(settings?.syncIntervalMinutes) || config.syncIntervalMinutes;
  return {
    bookingEnabled: reasons.length === 0,
    // Merchant API reachable (bulk tracking, reports, advices, void, booking calls).
    merchantApiEnabled: config.envEnabled && credentialsConfigured(config),
    // Public read-only CNTracking (MNP_TRACKING_ENABLED), independent of credentials.
    publicTrackingEnabled: config.trackingEnabled,
    // Some way of reading tracking from M&P exists.
    trackingEnabled: (config.envEnabled && credentialsConfigured(config)) || config.trackingEnabled,
    reasons,
    syncIntervalMinutes: syncInterval,
    defaultService: settings?.defaultService || config.defaultService,
    services: serviceOptions(config),
  };
}

function settingsView(settings) {
  const config = readConfig();
  return {
    config: publicConfig(config),
    state: courierState(settings, config),
    settings: {
      enabled: Boolean(settings.enabled),
      defaultService: settings.defaultService || '',
      autoSync: settings.autoSync !== false,
      syncIntervalMinutes: settings.syncIntervalMinutes || null,
      allowPrepaidBooking: Boolean(settings.allowPrepaidBooking),
      applyMilestonesToOrders: settings.applyMilestonesToOrders !== false,
      defaultWeightKg: settings.defaultWeightKg || 0.5,
      updatedBy: settings.updatedBy || '',
      updatedAt: settings.updatedAt,
    },
    connection: {
      ok: Boolean(settings.connection?.ok),
      testedAt: settings.connection?.testedAt || null,
      message: settings.connection?.message || '',
      accountFound: Boolean(settings.connection?.accountFound),
      accounts: settings.connection?.accounts || [],
    },
    cities: { syncedAt: settings.citiesSyncedAt || null, count: settings.cityCount || 0 },
    sync: {
      lastRunAt: settings.sync?.lastRunAt || null,
      lastFinishedAt: settings.sync?.lastFinishedAt || null,
      lastResult: settings.sync?.lastResult || null,
      lastError: settings.sync?.lastError || '',
      running: Boolean(settings.sync?.lockedUntil && settings.sync.lockedUntil > new Date()),
    },
  };
}

module.exports = { CourierError, getSettings, courierState, settingsView, serviceOptions };
