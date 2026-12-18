/**
 * Tracking sync for booked M&P consignments.
 *
 * - Events are stored once (dedupe key over time/status/location/narration).
 * - The shipment status follows the latest event M&P reported whose text we
 *   recognise. Unrecognised text is stored as-is and changes nothing.
 * - When M&P is unreachable the last known data is kept and the error noted.
 * - One sync at a time across all server processes (DB lock).
 * - Delivered / returned / cancelled shipments are no longer synced, except
 *   delivered COD parcels that are still waiting for an M&P payment record.
 */
const crypto = require('crypto');
const os = require('os');
const Order = require('../../models/order');
const Shipment = require('../../models/shipment');
const CourierSetting = require('../../models/courierSetting');
const client = require('./mnp/client');
const { readConfig, credentialsConfigured, PROVIDER_NAME } = require('./mnp/config');
const { getSettings, courierState } = require('./settings');
const { mapCourierStatus, parseMnpDate, TERMINAL_STATUSES, STATUS_LABELS } = require('./statuses');

const LOCK_OWNER = `${os.hostname()}:${process.pid}`;
const LOCK_MS = 10 * 60 * 1000;
const SETTLEMENT_WATCH_DAYS = 45;

function eventKey(event) {
  return crypto.createHash('sha1').update([event.time, event.status, event.location, event.narration].join('|')).digest('hex').slice(0, 20);
}

/** Records shipment-level milestones on the order and queues customer emails (once each). */
async function applyOrderMilestone(shipment, status, settings, courierText) {
  if (settings && settings.applyMilestonesToOrders === false) return;
  const key = `milestone:${status}`;
  const repeatable = status === 'delivery_failed' || status === 'delivery_rescheduled';
  const dedupe = repeatable ? `milestone:delivery_failed:${courierText.slice(0, 60)}` : key;
  if (shipment.notified.includes(dedupe)) return;
  const order = await Order.findById(shipment.orderId);
  if (!order || order.statusIndex < 0) return;
  const emailEvents = require('../email/events');
  const now = new Date();
  const by = `${PROVIDER_NAME} tracking`;
  const before = order.toObject();
  const statusKey = (index) => (index < 0 ? 'cancelled' : index >= 9 ? 'delivered' : index >= 5 ? 'shipped' : index > 0 ? 'processing' : 'pending');
  let after = null;
  if (['handed_over', 'in_transit', 'reached_destination'].includes(status) && order.statusIndex < 6) {
    order.statusIndex = 6;
    after = () => emailEvents.orderStatusChanged(order.toObject(), statusKey(before.statusIndex), 'shipped');
  } else if (status === 'out_for_delivery' && !order.fulfillmentEvents.some((event) => event.code === 'out_for_delivery')) {
    order.statusIndex = Math.max(order.statusIndex, 8);
    order.fulfillmentEvents.push({ code: 'out_for_delivery', note: 'Reported by M&P tracking', by, at: now });
    after = () => emailEvents.fulfillmentRecorded(order.toObject(), 'out_for_delivery', {});
  } else if (status === 'delivered' && order.statusIndex < 9) {
    order.statusIndex = 9;
    after = () => emailEvents.orderStatusChanged(order.toObject(), statusKey(before.statusIndex), 'delivered');
  } else if (repeatable) {
    const sequence = order.fulfillmentEvents.filter((event) => event.code === 'delivery_failed').length;
    order.fulfillmentEvents.push({ code: 'delivery_failed', note: courierText.slice(0, 500) || 'Delivery attempt reported by M&P', by, at: now });
    after = () => emailEvents.fulfillmentRecorded(order.toObject(), 'delivery_failed', { note: courierText.slice(0, 300), sequence });
  } else if (status === 'returned' && !order.fulfillmentEvents.some((event) => event.code === 'returned')) {
    order.fulfillmentEvents.push({ code: 'returned', note: courierText.slice(0, 500) || 'Returned to FASTXHORIZON by M&P', by, at: now });
    after = () => emailEvents.fulfillmentRecorded(order.toObject(), 'returned', { note: courierText.slice(0, 300) });
  }
  shipment.notified.push(dedupe);
  if (!after) return;
  order.updatedAt = now;
  await order.save();
  void after();
  shipment.activity.push({ by: 'system', action: 'order_updated_from_tracking', note: `Order timeline updated: ${STATUS_LABELS[status]}. Customer email queued (sent only while email sending is active).` });
}

/**
 * Merges one M&P tracking record into a shipment document (not saved).
 * Returns { changed, newStatus }.
 */
function mergeRecord(shipment, record, source) {
  let changed = false;
  const known = new Set(shipment.events.map((event) => event.key));
  for (const event of record.events || []) {
    const key = eventKey(event);
    if (known.has(key)) continue;
    known.add(key);
    shipment.events.push({ key, at: parseMnpDate(event.time), rawTime: event.time.slice(0, 40), courierStatus: event.status.slice(0, 120), status: mapCourierStatus(event.status, event.narration), location: event.location.slice(0, 120), narration: event.narration.slice(0, 400), source });
    changed = true;
  }
  // A hand-attached CN takes its real booking date from M&P (not the attach time).
  if (shipment.bookingMode === 'manual' && record.bookingDate) {
    const booked = parseMnpDate(record.bookingDate);
    if (booked && String(booked) !== String(shipment.bookedAt)) { shipment.bookedAt = booked; changed = true; }
  }
  if (record.originCity && !shipment.originCity) { shipment.originCity = record.originCity.slice(0, 80); changed = true; }
  if (record.destinationCity && shipment.destinationCity !== record.destinationCity) { shipment.destinationCity = record.destinationCity.slice(0, 80); changed = true; }
  // Latest event first: dated events by time, undated ones keep M&P's order.
  const ordered = shipment.events.map((event, index) => ({ event, index })).sort((a, b) => {
    const ta = a.event.at ? new Date(a.event.at).getTime() : null;
    const tb = b.event.at ? new Date(b.event.at).getTime() : null;
    if (ta !== null && tb !== null && ta !== tb) return ta - tb;
    return a.index - b.index;
  }).map((item) => item.event);
  const latest = ordered[ordered.length - 1];
  const latestKnown = [...ordered].reverse().find((event) => event.status);
  let newStatus = null;
  if (latest && (shipment.courierStatus !== latest.courierStatus || String(shipment.courierStatusAt || '') !== String(latest.at || ''))) {
    shipment.courierStatus = latest.courierStatus || latest.narration.slice(0, 120);
    shipment.courierStatusAt = latest.at;
    changed = true;
  }
  if (latestKnown && shipment.status !== 'cancelled' && latestKnown.status !== shipment.status) {
    newStatus = latestKnown.status;
    shipment.status = newStatus;
    changed = true;
    if (newStatus === 'delivered' && !shipment.deliveredAt) shipment.deliveredAt = latestKnown.at || null;
    if (newStatus === 'returned' && !shipment.returnedAt) shipment.returnedAt = latestKnown.at || null;
  }
  const payment = record.payment || {};
  if (shipment.paymentType === 'cod' && shipment.settlement.state !== 'settled' && payment.paymentId && Number(payment.amountPaid) > 0) {
    shipment.settlement.state = 'settled';
    shipment.settlement.paymentId = payment.paymentId.slice(0, 60);
    shipment.settlement.instrumentNumber = payment.instrumentNumber.slice(0, 60);
    shipment.settlement.paymentDate = parseMnpDate(payment.paymentDate);
    shipment.settlement.amountPaid = Number(payment.amountPaid);
    shipment.settlement.confirmedAt = new Date();
    shipment.settlement.source = 'mnp_tracking';
    shipment.activity.push({ by: 'system', action: 'cod_settled', note: `M&P payment ${shipment.settlement.paymentId}: Rs ${shipment.settlement.amountPaid}.` });
    changed = true;
  }
  return { changed, newStatus, latestKnown };
}

async function applyRecord(shipment, record, source, settings) {
  const { newStatus, latestKnown } = mergeRecord(shipment, record, source);
  shipment.lastSyncAt = new Date();
  shipment.lastSyncError = '';
  if (newStatus) {
    shipment.activity.push({ by: 'system', action: 'status_changed', note: `${STATUS_LABELS[newStatus]} — M&P: ${latestKnown.courierStatus || latestKnown.narration}`.slice(0, 300) });
    await applyOrderMilestone(shipment, newStatus, settings, [latestKnown.courierStatus, latestKnown.narration].filter(Boolean).join(' — '));
  }
  if (shipment.events.length > 300) shipment.events = shipment.events.slice(-300);
  if (shipment.activity.length > 300) shipment.activity = shipment.activity.slice(-300);
  await shipment.save();
  return newStatus;
}

/** Shipments due for a sync, least recently synced first. */
function syncFilter() {
  const settlementCutoff = new Date(Date.now() - SETTLEMENT_WATCH_DAYS * 24 * 60 * 60 * 1000);
  return {
    bookingState: 'booked',
    consignmentNumber: { $exists: true },
    $or: [
      { status: { $nin: [...TERMINAL_STATUSES] } },
      { status: 'delivered', paymentType: 'cod', 'settlement.state': 'pending', deliveredAt: { $gte: settlementCutoff } },
    ],
  };
}

async function acquireLock() {
  const now = new Date();
  await getSettings();
  return CourierSetting.findOneAndUpdate(
    { key: 'mnp', $or: [{ 'sync.lockedUntil': null }, { 'sync.lockedUntil': { $lte: now } }] },
    { $set: { 'sync.lockedUntil': new Date(now.getTime() + LOCK_MS), 'sync.lockOwner': LOCK_OWNER, 'sync.lastRunAt': now } },
    { new: true },
  );
}

async function releaseLock(result, error) {
  await CourierSetting.updateOne({ key: 'mnp', 'sync.lockOwner': LOCK_OWNER }, { $set: { 'sync.lockedUntil': null, 'sync.lastFinishedAt': new Date(), 'sync.lastResult': result, 'sync.lastError': error ? String(error).slice(0, 300) : '' } });
}

/**
 * How tracking is read right now:
 * - "bulk": merchant API (MNP_ENABLED + credentials), 200 CNs per call;
 * - "single": public CNTracking (MNP_TRACKING_ENABLED), one CN per call;
 * - null: neither is switched on, so nothing is requested.
 */
function trackingTransport(config = readConfig()) {
  if (config.envEnabled && credentialsConfigured(config)) return 'bulk';
  if (config.trackingEnabled) return 'single';
  return null;
}

// Public CNTracking is one request per consignment, so a run is capped.
const SINGLE_RUN_LIMIT = 300;

/**
 * Tracking records for some consignments. "single" asks CNTracking one by one
 * (paced by the client); a per-consignment failure is returned in `errors`
 * and does not stop the others, but a switched-off server stops at once.
 */
async function fetchRecords(consignmentNumbers, transport) {
  if (transport === 'bulk') return { records: await client.trackBulk(consignmentNumbers), errors: new Map() };
  if (transport !== 'single') throw new client.MnpError('config', 'M&P tracking is not switched on on the server (MNP_TRACKING_ENABLED or MNP_ENABLED with credentials).');
  const records = [];
  const errors = new Map();
  for (const cn of consignmentNumbers) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const record = await client.trackSingle(cn);
      if (record && record.consignmentNumber === cn) records.push(record);
    } catch (error) {
      if (error?.kind === 'config') throw error;
      errors.set(cn, String(error?.message || 'Tracking unavailable').slice(0, 300));
    }
  }
  return { records, errors };
}

/**
 * Tracking sync of every active consignment. Returns a summary, or
 * { skipped: 'running' } when another sync holds the lock.
 */
async function syncShipments({ limit = 2000, trigger = 'schedule' } = {}) {
  const transport = trackingTransport();
  if (!transport) return { skipped: 'disabled' };
  const settings = await acquireLock();
  if (!settings) return { skipped: 'running' };
  const result = { trigger, transport, checked: 0, updated: 0, statusChanges: 0, notFound: 0, errors: 0 };
  let fatal = '';
  try {
    const max = transport === 'single' ? Math.min(limit, SINGLE_RUN_LIMIT) : Math.min(limit, 5000);
    const shipments = await Shipment.find(syncFilter()).sort({ lastSyncAt: 1, _id: 1 }).limit(max);
    for (let index = 0; index < shipments.length; index += 200) {
      const chunk = shipments.slice(index, index + 200);
      let records;
      let perCnErrors = new Map();
      try {
        ({ records, errors: perCnErrors } = await fetchRecords(chunk.map((item) => item.consignmentNumber), transport));
      } catch (error) {
        result.errors += chunk.length;
        fatal = error.message;
        const message = String(error.message || 'Tracking unavailable').slice(0, 300);
        await Shipment.updateMany({ _id: { $in: chunk.map((item) => item._id) } }, { $set: { lastSyncError: message, lastSyncAt: new Date() } });
        if (error.kind === 'config' || error.kind === 'rejected') break;
        continue;
      }
      const byCn = new Map(records.map((record) => [record.consignmentNumber, record]));
      for (const shipment of chunk) {
        result.checked += 1;
        const record = byCn.get(shipment.consignmentNumber);
        try {
          if (!record) {
            const failure = perCnErrors.get(shipment.consignmentNumber);
            if (failure) result.errors += 1; else result.notFound += 1;
            shipment.lastSyncAt = new Date();
            shipment.lastSyncError = failure || 'M&P returned no tracking for this consignment yet.';
            await shipment.save();
            continue;
          }
          const changed = await applyRecord(shipment, record, transport, settings);
          result.updated += 1;
          if (changed) result.statusChanges += 1;
        } catch (error) {
          result.errors += 1;
          console.error('[courier] could not store tracking for a shipment:', error.message);
        }
      }
    }
  } catch (error) {
    fatal = error.message;
  } finally {
    await releaseLock(result, fatal);
  }
  return result;
}

/** Sync one shipment now (admin "Refresh"): merchant bulk tracking when available, otherwise public CNTracking. */
async function syncOne(shipmentId) {
  const shipment = await Shipment.findById(shipmentId);
  if (!shipment || shipment.bookingState !== 'booked' || !shipment.consignmentNumber) return { shipment, updated: false };
  const settings = await getSettings();
  const transport = trackingTransport();
  try {
    const { records, errors } = await fetchRecords([shipment.consignmentNumber], transport);
    const record = records.find((item) => item.consignmentNumber === shipment.consignmentNumber);
    if (!record) {
      shipment.lastSyncAt = new Date();
      shipment.lastSyncError = errors.get(shipment.consignmentNumber) || 'M&P returned no tracking for this consignment yet.';
      await shipment.save();
      return { shipment, updated: false, ...(errors.size ? { error: shipment.lastSyncError } : {}) };
    }
    await applyRecord(shipment, record, transport, settings);
    return { shipment, updated: true };
  } catch (error) {
    shipment.lastSyncError = String(error.message || 'Tracking unavailable').slice(0, 300);
    await shipment.save();
    return { shipment, updated: false, error: shipment.lastSyncError };
  }
}

const LIVE_REFRESH_MS = 10 * 60 * 1000;
const liveInFlight = new Map();

/**
 * Public page refresh: when the stored data is older than 10 minutes, ask
 * M&P's public CNTracking for this one CN. Failures are silent — the last
 * known data is shown with its timestamp.
 */
async function refreshForPublic(shipment) {
  if (!shipment || shipment.bookingState !== 'booked' || TERMINAL_STATUSES.has(shipment.status)) return shipment;
  // Only the public read-only service is used here (MNP_TRACKING_ENABLED).
  if (!readConfig().trackingEnabled) return shipment;
  const last = Math.max(new Date(shipment.lastSyncAt || 0).getTime(), new Date(shipment.lastLiveRefreshAt || 0).getTime());
  if (Date.now() - last < LIVE_REFRESH_MS) return shipment;
  const cn = shipment.consignmentNumber;
  if (!liveInFlight.has(cn)) {
    liveInFlight.set(cn, (async () => {
      const fresh = await Shipment.findById(shipment._id);
      fresh.lastLiveRefreshAt = new Date();
      try {
        const record = await client.trackSingle(cn);
        if (record && record.consignmentNumber === cn) await applyRecord(fresh, record, 'single', await getSettings());
        else await fresh.save();
      } catch {
        await Shipment.updateOne({ _id: fresh._id }, { $set: { lastLiveRefreshAt: new Date() } });
      }
    })().finally(() => liveInFlight.delete(cn)));
  }
  try { await liveInFlight.get(cn); } catch { /* keep last known data */ }
  return (await Shipment.findById(shipment._id)) || shipment;
}

/** Sorted events for display (newest first). */
function timeline(shipment) {
  return [...(shipment.events || [])].map((event, index) => ({ event, index })).sort((a, b) => {
    const ta = a.event.at ? new Date(a.event.at).getTime() : null;
    const tb = b.event.at ? new Date(b.event.at).getTime() : null;
    if (ta !== null && tb !== null && ta !== tb) return tb - ta;
    return b.index - a.index;
  }).map(({ event }) => event);
}

/** Safe view for customers: no names, phones, addresses, COD or payment data. */
function publicShipmentView(shipment, order = null) {
  const events = timeline(shipment);
  const delivered = events.find((event) => event.status === 'delivered');
  return {
    courier: PROVIDER_NAME,
    consignmentNumber: shipment.consignmentNumber,
    orderNumber: order ? order.orderNumber : undefined,
    status: shipment.status,
    statusLabel: STATUS_LABELS[shipment.status] || shipment.status,
    courierStatus: shipment.courierStatus || '',
    originCity: shipment.originCity || '',
    destinationCity: shipment.destinationCity || '',
    bookedAt: shipment.bookedAt,
    deliveredAt: shipment.deliveredAt || (delivered ? delivered.at : null),
    latestUpdateAt: events[0]?.at || shipment.courierStatusAt || null,
    lastCheckedAt: shipment.lastLiveRefreshAt && shipment.lastLiveRefreshAt > (shipment.lastSyncAt || 0) ? shipment.lastLiveRefreshAt : shipment.lastSyncAt,
    events: events.slice(0, 60).map((event) => ({ at: event.at, time: event.at ? null : event.rawTime, status: event.status, statusLabel: event.status ? STATUS_LABELS[event.status] : '', courierStatus: event.courierStatus, location: event.location, description: event.narration })),
  };
}

let timer = null;
let running = false;

/** Checks every minute whether an automatic sync is due. */
function startCourierScheduler() {
  if (timer || process.env.NODE_ENV === 'test') return;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const config = readConfig();
      const transport = trackingTransport(config);
      if (!transport) return;
      const settings = await getSettings();
      const state = courierState(settings, config);
      // Merchant bulk tracking also needs the admin's M&P switch; public
      // single tracking (manually attached CNs) only needs MNP_TRACKING_ENABLED.
      if (settings.autoSync === false || (transport === 'bulk' && !settings.enabled)) return;
      const last = settings.sync?.lastRunAt ? new Date(settings.sync.lastRunAt).getTime() : 0;
      if (Date.now() - last < state.syncIntervalMinutes * 60 * 1000) return;
      const result = await syncShipments({ trigger: 'schedule' });
      if (!result.skipped && (result.errors || result.statusChanges)) console.log(`[courier] M&P sync: ${result.checked} checked, ${result.statusChanges} status changes, ${result.errors} errors`);
    } catch (error) {
      console.error('[courier] scheduled sync failed:', error.message);
    } finally {
      running = false;
    }
  };
  timer = setInterval(tick, 60 * 1000);
  timer.unref?.();
  setTimeout(tick, 15 * 1000).unref?.();
}

function stopCourierScheduler() { if (timer) clearInterval(timer); timer = null; }

module.exports = { eventKey, mergeRecord, applyRecord, syncShipments, syncOne, trackingTransport, fetchRecords, refreshForPublic, publicShipmentView, timeline, startCourierScheduler, stopCourierScheduler, syncFilter };
