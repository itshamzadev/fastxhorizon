const express = require('express');
const mongoose = require('mongoose');
const Order = require('../models/order');
const Shipment = require('../models/shipment');
const AdminAuditLog = require('../models/adminAuditLog');
const { requireAdminSession, requireAdminPermission } = require('../middleware/adminAuth');
const client = require('../services/courier/mnp/client');
const { readConfig, missingSettings, PORTAL_URL } = require('../services/courier/mnp/config');
const { CourierError, getSettings, courierState, settingsView, serviceOptions } = require('../services/courier/settings');
const cities = require('../services/courier/cities');
const booking = require('../services/courier/booking');
const tracking = require('../services/courier/tracking');
const finance = require('../services/courier/finance');
const { renderLabel } = require('../services/courier/label');
const { SHIPMENT_STATUSES, STATUS_LABELS, ACTIVE_COURIER_STATUSES } = require('../services/courier/statuses');

/**
 * Admin → Courier Management (/api/admin/courier). Every M&P call is made
 * here on the server; credentials never leave it. Reads need orders.read,
 * actions need orders.manage, settings need a Super Admin. Every action is
 * written to the admin audit log.
 */
const router = express.Router();
router.use(requireAdminSession);

const read = requireAdminPermission('orders.read');
const manage = requireAdminPermission('orders.manage');
const superAdmin = (req, res, next) => (req.admin?.role === 'super_admin' ? next() : res.status(403).json({ code: 'admin_forbidden', message: 'Super Admin access is required.' }));
const valid = (id) => mongoose.isValidObjectId(id);
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const csvCell = (value) => { const text = String(value ?? ''); const safe = /^[=+\-@\t\r]/.test(text) ? `'${text}` : text; return /[",\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe; };

async function audit(req, action, success = true, metadata = {}) {
  try {
    await AdminAuditLog.create({ adminId: req.admin._id, email: req.admin.email, action, success, ip: req.ip, userAgent: req.get('user-agent'), metadata });
  } catch (error) { console.error('Admin audit write failed:', error.message); }
}

function fail(res, error, next) {
  if (error instanceof CourierError) return res.status(error.status).json({ code: error.code, message: error.message, ...(error.fields ? { fields: error.fields } : {}) });
  if (error instanceof client.MnpError) {
    const status = error.kind === 'config' ? 409 : error.kind === 'timeout' ? 504 : 502;
    return res.status(status).json({ code: `mnp_${error.kind}`, message: error.message });
  }
  if (error?.status === 502) return res.status(502).json({ code: 'mnp_error', message: error.message });
  return next(error);
}

/** Admin view of a shipment (admins may see consignee details). */
function shipmentView(shipment, { full = false } = {}) {
  const view = {
    id: String(shipment._id),
    orderId: String(shipment.orderId),
    orderNumber: shipment.orderNumber,
    consignmentNumber: shipment.consignmentNumber || '',
    detachedConsignmentNumber: shipment.detachedConsignmentNumber || '',
    bookingState: shipment.bookingState,
    bookingMode: shipment.bookingMode,
    bookingError: shipment.bookingError || '',
    status: shipment.status,
    statusLabel: STATUS_LABELS[shipment.status],
    courierStatus: shipment.courierStatus || '',
    courierStatusAt: shipment.courierStatusAt,
    paymentType: shipment.paymentType,
    codAmount: shipment.booking?.codAmount ?? 0,
    consigneeName: shipment.booking?.consigneeName || '',
    destinationCity: shipment.destinationCity || shipment.booking?.destinationCity || '',
    originCity: shipment.originCity || '',
    service: shipment.booking?.service || '',
    bookedAt: shipment.bookedAt,
    bookedBy: shipment.bookedBy || '',
    deliveredAt: shipment.deliveredAt,
    lastSyncAt: shipment.lastSyncAt,
    lastSyncError: shipment.lastSyncError || '',
    settlement: shipment.settlement || { state: 'not_applicable' },
    exception: shipment.exception || {},
    createdAt: shipment.createdAt,
    updatedAt: shipment.updatedAt,
  };
  if (!full) return view;
  return {
    ...view,
    booking: shipment.booking || {},
    events: tracking.timeline(shipment).map((event) => ({ at: event.at, rawTime: event.rawTime, courierStatus: event.courierStatus, status: event.status, statusLabel: event.status ? STATUS_LABELS[event.status] : '', location: event.location, narration: event.narration, source: event.source })),
    lastReconcile: shipment.lastReconcile || null,
    cancellation: shipment.cancellation || null,
    advices: shipment.advices || [],
    proofOfDelivery: shipment.proofOfDelivery || null,
    activity: [...(shipment.activity || [])].reverse(),
    returnedAt: shipment.returnedAt,
    portalUrl: PORTAL_URL,
    canVoid: shipment.bookingState === 'booked' && shipment.status === 'shipment_booked' && shipment.bookingMode !== 'manual',
    canDetach: shipment.bookingState === 'booked' && shipment.bookingMode === 'manual',
    canReconcile: shipment.bookingState === 'unknown' || (shipment.bookingState === 'booking' && Date.now() - new Date(shipment.updatedAt).getTime() > 2 * 60 * 1000),
  };
}

/* ================================ settings ================================ */

router.get('/settings', read, async (req, res, next) => {
  try { return res.json({ data: settingsView(await getSettings()) }); } catch (error) { return fail(res, error, next); }
});

router.patch('/settings', superAdmin, async (req, res, next) => {
  try {
    const settings = await getSettings();
    const body = req.body || {};
    const fields = {};
    const changes = {};
    if (body.enabled !== undefined) {
      const enabled = body.enabled === true;
      if (enabled) {
        const config = readConfig();
        const missing = missingSettings(config);
        if (!config.envEnabled) fields.enabled = 'Set MNP_ENABLED=true on the server first.';
        else if (missing.length) fields.enabled = `Missing server settings: ${missing.join(', ')}.`;
        else if (!settings.connection?.ok) fields.enabled = 'Run a successful connection test first.';
        else if (!settings.cityCount) fields.enabled = 'Sync the M&P city list first.';
      }
      changes.enabled = enabled;
    }
    if (body.defaultService !== undefined) {
      const service = String(body.defaultService || '').trim();
      if (service && !serviceOptions().includes(service)) fields.defaultService = 'Choose a listed service.'; else changes.defaultService = service;
    }
    if (body.autoSync !== undefined) changes.autoSync = body.autoSync === true;
    if (body.syncIntervalMinutes !== undefined) {
      const minutes = body.syncIntervalMinutes === null || body.syncIntervalMinutes === '' ? null : Number(body.syncIntervalMinutes);
      if (minutes !== null && (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440)) fields.syncIntervalMinutes = 'Use 5 to 1440 minutes.'; else changes.syncIntervalMinutes = minutes;
    }
    if (body.allowPrepaidBooking !== undefined) changes.allowPrepaidBooking = body.allowPrepaidBooking === true;
    if (body.applyMilestonesToOrders !== undefined) changes.applyMilestonesToOrders = body.applyMilestonesToOrders === true;
    if (body.defaultWeightKg !== undefined) {
      const weight = Number(body.defaultWeightKg);
      if (!Number.isFinite(weight) || weight <= 0 || weight > 99) fields.defaultWeightKg = 'Use a weight from 0.01 to 99 kg.'; else changes.defaultWeightKg = Math.round(weight * 100) / 100;
    }
    if (Object.keys(fields).length) return res.status(400).json({ code: 'validation_error', message: 'Some settings need attention.', fields });
    Object.assign(settings, changes, { updatedBy: req.admin.email });
    await settings.save();
    await audit(req, 'courier_settings_updated', true, changes);
    return res.json({ data: settingsView(settings) });
  } catch (error) { return fail(res, error, next); }
});

/** Connection test: GetAccounts with the server credentials. Makes no booking. */
router.post('/settings/test-connection', manage, async (req, res, next) => {
  try {
    const settings = await getSettings();
    const config = readConfig();
    const missing = missingSettings(config);
    let ok = false;
    let message = '';
    let accounts = [];
    let accountFound = false;
    if (!config.envEnabled) {
      message = 'MNP_ENABLED is not true on the server, so no request was sent to M&P.';
      if (missing.length) message += ` Missing server settings: ${missing.join(', ')}.`;
    } else if (!config.username || !config.password || !config.accountNo) {
      message = `Missing server settings: ${missing.join(', ')}.`;
    } else {
      try {
        accounts = await client.getAccounts();
        accountFound = accounts.some((account) => account.accountNo === config.accountNo);
        ok = accountFound;
        message = accountFound ? `Connected. Account ${config.accountNo} found${accounts.find((a) => a.accountNo === config.accountNo)?.isCod ? ' (COD enabled)' : ''}.` : `Connected, but account ${config.accountNo} is not in this login's account list.`;
        if (ok && missing.length) message += ` Still missing for booking: ${missing.join(', ')}.`;
      } catch (error) {
        message = error instanceof client.MnpError ? error.message : 'Connection test failed.';
      }
    }
    settings.connection = { ok, testedAt: new Date(), message: message.slice(0, 300), accounts: accounts.slice(0, 20), accountFound };
    if (!ok && settings.enabled) settings.enabled = false;
    await settings.save();
    await audit(req, 'courier_connection_tested', ok, { message: message.slice(0, 200) });
    return res.json({ data: settingsView(settings) });
  } catch (error) { return fail(res, error, next); }
});

/** Sub-accounts and pickup locations registered with M&P (read-only). */
router.get('/settings/account-info', manage, async (req, res, next) => {
  try {
    const [subAccounts, locations] = await Promise.all([
      client.getSubAccounts().catch((error) => ({ error: error.message })),
      client.getLocations().catch((error) => ({ error: error.message })),
    ]);
    await audit(req, 'courier_account_info_viewed', true, {});
    return res.json({ data: { subAccounts, locations } });
  } catch (error) { return fail(res, error, next); }
});

/* ================================= cities ================================= */

router.post('/cities/sync', manage, async (req, res, next) => {
  try {
    const result = await cities.syncCities();
    await audit(req, 'courier_cities_synced', true, result);
    return res.json({ data: result });
  } catch (error) { await audit(req, 'courier_cities_synced', false, { message: String(error.message).slice(0, 200) }); return fail(res, error, next); }
});

router.get('/cities', read, async (req, res, next) => {
  try {
    const list = await cities.searchCities(String(req.query.q || ''), Number(req.query.limit) || 30);
    return res.json({ data: list.map((city) => city.name) });
  } catch (error) { return fail(res, error, next); }
});

/* ================================ overview ================================ */

router.get('/overview', read, async (req, res, next) => {
  try {
    const settings = await getSettings();
    const [byStatus, byBooking, pendingOrders, cod, recent] = await Promise.all([
      Shipment.aggregate([{ $match: { bookingState: { $in: ['booked', 'voided'] } } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      Shipment.aggregate([{ $group: { _id: '$bookingState', n: { $sum: 1 } } }]),
      Order.countDocuments(pendingOrdersFilter(await activeOrderIds())),
      finance.codSummary(),
      Shipment.find({}).sort({ updatedAt: -1 }).limit(8).lean(),
    ]);
    const statusCounts = Object.fromEntries(byStatus.map((row) => [row._id, row.n]));
    const bookingCounts = Object.fromEntries(byBooking.map((row) => [row._id, row.n]));
    return res.json({
      data: {
        state: courierState(settings),
        statuses: SHIPMENT_STATUSES.map((status) => ({ ...status, count: statusCounts[status.code] || 0 })),
        booking: { booked: bookingCounts.booked || 0, unknown: bookingCounts.unknown || 0, failed: bookingCounts.failed || 0, voided: bookingCounts.voided || 0, inProgress: bookingCounts.booking || 0 },
        pendingOrders,
        cod,
        sync: settingsView(settings).sync,
        recent: recent.map((item) => shipmentView(item)),
      },
    });
  } catch (error) { return fail(res, error, next); }
});

/* ================================ shipments =============================== */

const VIEWS = {
  all: {},
  booked: { bookingState: 'booked', status: 'shipment_booked' },
  in_transit: { bookingState: 'booked', status: { $in: ['handed_over', 'in_transit', 'reached_destination'] } },
  out_for_delivery: { bookingState: 'booked', status: 'out_for_delivery' },
  delivered: { bookingState: 'booked', status: 'delivered' },
  failed: { bookingState: 'booked', status: { $in: ['delivery_failed', 'delivery_rescheduled'] } },
  returned: { bookingState: 'booked', status: { $in: ['return_in_process', 'returned'] } },
  cancelled: { status: 'cancelled' },
  attention: { $or: [{ bookingState: 'unknown' }, { bookingState: 'booking', updatedAt: { $lt: new Date(Date.now() - 2 * 60 * 1000) } }, { bookingState: 'failed' }] },
  active: { bookingState: 'booked', status: { $in: ACTIVE_COURIER_STATUSES } },
};

function shipmentFilter(query) {
  const view = VIEWS[String(query.view || 'all')] ? String(query.view || 'all') : 'all';
  const filter = { ...(view === 'attention' ? { $or: [{ bookingState: 'unknown' }, { bookingState: 'booking', updatedAt: { $lt: new Date(Date.now() - 2 * 60 * 1000) } }, { bookingState: 'failed' }] } : VIEWS[view]) };
  const and = [];
  if (query.q) {
    const q = escapeRegex(String(query.q).trim().slice(0, 60));
    and.push({ $or: [{ consignmentNumber: { $regex: `^${q}`, $options: 'i' } }, { orderNumber: { $regex: q, $options: 'i' } }, { 'booking.consigneeName': { $regex: q, $options: 'i' } }, { destinationCity: { $regex: `^${q}`, $options: 'i' } }] });
  }
  if (query.status && STATUS_LABELS[query.status]) filter.status = String(query.status);
  if (['cod', 'prepaid'].includes(query.paymentType)) filter.paymentType = query.paymentType;
  if (['pending', 'settled', 'not_applicable'].includes(query.settlement)) filter['settlement.state'] = query.settlement;
  if (['booking', 'booked', 'failed', 'unknown', 'voided'].includes(query.bookingState)) filter.bookingState = query.bookingState;
  const from = query.from ? new Date(String(query.from)) : null;
  const to = query.to ? new Date(String(query.to)) : null;
  if ((from && !Number.isNaN(from.getTime())) || (to && !Number.isNaN(to.getTime()))) {
    filter.createdAt = {};
    if (from && !Number.isNaN(from.getTime())) filter.createdAt.$gte = from;
    if (to && !Number.isNaN(to.getTime())) filter.createdAt.$lte = new Date(to.getTime() + 24 * 60 * 60 * 1000 - 1);
  }
  if (and.length) filter.$and = and;
  return filter;
}

router.get('/shipments', read, async (req, res, next) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 25));
    const filter = shipmentFilter(req.query);
    const [items, total] = await Promise.all([
      Shipment.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Shipment.countDocuments(filter),
    ]);
    return res.json({ data: items.map((item) => shipmentView(item)), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } });
  } catch (error) { return fail(res, error, next); }
});

router.get('/shipments/export.csv', read, async (req, res, next) => {
  try {
    const items = await Shipment.find(shipmentFilter(req.query)).sort({ createdAt: -1 }).limit(10000).lean();
    const header = ['Order', 'CN', 'Booking state', 'Status', 'M&P status', 'Payment', 'COD amount', 'Settlement', 'M&P payment ID', 'Amount paid', 'Destination', 'Service', 'Booked at', 'Delivered at', 'Last sync'];
    const lines = items.map((item) => [item.orderNumber, item.consignmentNumber || '', item.bookingState, STATUS_LABELS[item.status], item.courierStatus || '', item.paymentType, item.booking?.codAmount ?? 0, item.settlement?.state || '', item.settlement?.paymentId || '', item.settlement?.amountPaid ?? '', item.destinationCity || '', item.booking?.service || '', item.bookedAt ? new Date(item.bookedAt).toISOString() : '', item.deliveredAt ? new Date(item.deliveredAt).toISOString() : '', item.lastSyncAt ? new Date(item.lastSyncAt).toISOString() : ''].map(csvCell).join(','));
    await audit(req, 'courier_shipments_exported', true, { rows: items.length, view: String(req.query.view || 'all') });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', `attachment; filename="mnp-shipments-${new Date().toISOString().slice(0, 10)}.csv"`);
    return res.send(`﻿${[header.join(','), ...lines].join('\n')}`);
  } catch (error) { return fail(res, error, next); }
});

router.get('/shipments/:id', read, async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Shipment not found.' });
    const shipment = await Shipment.findById(req.params.id).lean();
    if (!shipment) return res.status(404).json({ code: 'not_found', message: 'Shipment not found.' });
    return res.json({ data: shipmentView(shipment, { full: true }) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/shipments/:id/sync', manage, async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Shipment not found.' });
    const result = await tracking.syncOne(req.params.id);
    if (!result.shipment) return res.status(404).json({ code: 'not_found', message: 'Shipment not found.' });
    await audit(req, 'courier_shipment_synced', !result.error, { shipmentId: req.params.id, error: result.error || '' });
    return res.json({ data: shipmentView(result.shipment.toObject(), { full: true }), message: result.error ? `M&P tracking could not be refreshed: ${result.error}` : '' });
  } catch (error) { return fail(res, error, next); }
});

router.post('/shipments/:id/void', manage, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Confirm that the M&P consignment should be cancelled.' });
    const shipment = await booking.voidShipment(req.params.id, req.admin.email, req.body?.reason);
    await audit(req, 'courier_consignment_voided', true, { shipmentId: req.params.id, consignmentNumber: shipment.consignmentNumber, orderNumber: shipment.orderNumber });
    return res.json({ data: shipmentView(shipment.toObject(), { full: true }), message: 'The M&P consignment was cancelled. The order itself, its stock and any refund were not changed.' });
  } catch (error) {
    await audit(req, 'courier_consignment_voided', false, { shipmentId: req.params.id, message: String(error.message).slice(0, 200) });
    return fail(res, error, next);
  }
});

router.post('/shipments/:id/detach', manage, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Confirm that the consignment should be removed from this order.' });
    const shipment = await booking.detachManual(req.params.id, req.admin.email, req.body?.reason);
    await audit(req, 'courier_consignment_detached', true, { shipmentId: req.params.id, consignmentNumber: shipment.detachedConsignmentNumber, orderNumber: shipment.orderNumber });
    return res.json({ data: shipmentView(shipment.toObject(), { full: true }), message: 'The consignment was removed from the order. Nothing was sent to M&P; cancel a real parcel in the M&P portal.' });
  } catch (error) { return fail(res, error, next); }
});

router.post('/shipments/:id/reconcile', manage, async (req, res, next) => {
  try {
    const chosen = String(req.body?.consignmentNumber || '').trim().slice(0, 30);
    const result = await booking.reconcile(req.params.id, req.admin.email, chosen);
    await audit(req, 'courier_booking_reconciled', true, { shipmentId: req.params.id, outcome: result.outcome, candidates: result.candidates });
    const messages = { booked: `Linked M&P consignment ${result.shipment.consignmentNumber}.`, choose: 'M&P has more than one consignment for this order. Choose the right one.', not_found: 'M&P has no consignment for this order. You can release it and book again.' };
    return res.json({ data: { outcome: result.outcome, candidates: result.candidates, shipment: shipmentView(result.shipment.toObject(), { full: true }) }, message: messages[result.outcome] });
  } catch (error) { return fail(res, error, next); }
});

router.post('/shipments/:id/release', manage, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Confirm the release.' });
    const shipment = await booking.releaseUnknown(req.params.id, req.admin.email);
    await audit(req, 'courier_booking_released', true, { shipmentId: req.params.id, orderNumber: shipment.orderNumber });
    return res.json({ data: shipmentView(shipment.toObject(), { full: true }) });
  } catch (error) { return fail(res, error, next); }
});

router.get('/shipments/:id/label.pdf', read, async (req, res, next) => {
  try {
    const shipment = await booking.loadShipment(req.params.id);
    if (shipment.bookingState !== 'booked') return res.status(409).json({ code: 'conflict', message: 'Labels are available for booked consignments only.' });
    const pdf = await renderLabel(shipment.toObject(), { size: req.query.size === 'thermal' ? 'thermal' : 'a4' });
    await audit(req, 'courier_label_printed', true, { shipmentId: req.params.id, size: req.query.size === 'thermal' ? 'thermal' : 'a4' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename="label-${shipment.orderNumber}.pdf"`);
    return res.send(pdf);
  } catch (error) { return fail(res, error, next); }
});

router.post('/shipments/:id/pod', manage, async (req, res, next) => {
  try {
    const shipment = await booking.loadShipment(req.params.id);
    if (!shipment.consignmentNumber) return res.status(409).json({ code: 'conflict', message: 'This shipment has no consignment number.' });
    const pod = await client.proofOfDelivery(shipment.consignmentNumber);
    if (pod) { shipment.proofOfDelivery = { ...pod, fetchedAt: new Date() }; await shipment.save(); }
    await audit(req, 'courier_pod_fetched', Boolean(pod), { shipmentId: req.params.id });
    return res.json({ data: shipmentView(shipment.toObject(), { full: true }), message: pod ? '' : 'M&P has no proof of delivery for this consignment yet.' });
  } catch (error) { return fail(res, error, next); }
});

router.get('/shipments/:id/tickets', read, async (req, res, next) => {
  try {
    const shipment = await booking.loadShipment(req.params.id);
    if (!shipment.consignmentNumber) return res.json({ data: [] });
    return res.json({ data: await client.ticketDetails(shipment.consignmentNumber) });
  } catch (error) { return fail(res, error, next); }
});

/* ============================ exceptions / advice ========================= */

router.get('/advices', read, async (req, res, next) => {
  try {
    const state = courierState(await getSettings());
    if (!state.merchantApiEnabled) return res.json({ data: [], notice: 'The M&P merchant API is not connected on the server yet (MNP_ENABLED and credentials), so shipper advices cannot be loaded. Public tracking does not include advices.' });
    const rows = await client.getShipperAdvices({ closed: req.query.closed === '1', consignmentNumber: String(req.query.cn || '').replace(/[^0-9A-Za-z]/g, '').slice(0, 30), startDate: /^\d{4}-\d{2}-\d{2}$/.test(req.query.from || '') ? req.query.from : '', endDate: /^\d{4}-\d{2}-\d{2}$/.test(req.query.to || '') ? req.query.to : '' });
    const shipments = await Shipment.find({ consignmentNumber: { $in: rows.map((row) => row.consignmentNumber) } }).select('consignmentNumber orderNumber orderId status').lean();
    const byCn = new Map(shipments.map((item) => [item.consignmentNumber, item]));
    const now = new Date();
    for (const row of rows) {
      const shipment = byCn.get(row.consignmentNumber);
      if (shipment && req.query.closed !== '1') await Shipment.updateOne({ _id: shipment._id }, { $set: { exception: { reason: row.pendingReason.slice(0, 200), ticketNo: row.ticketNo.slice(0, 40), callStatus: row.callStatus.slice(0, 80), updatedAt: now } } });
    }
    return res.json({ data: rows.map((row) => { const shipment = byCn.get(row.consignmentNumber); return { ...row, shipmentId: shipment ? String(shipment._id) : '', orderNumber: shipment?.orderNumber || row.orderRefNo || '', orderId: shipment ? String(shipment.orderId) : '', ours: Boolean(shipment) }; }) });
  } catch (error) { return fail(res, error, next); }
});

router.post('/shipments/:id/advice', manage, async (req, res, next) => {
  try {
    const shipment = await booking.loadShipment(req.params.id);
    if (!shipment.consignmentNumber || shipment.bookingState !== 'booked') return res.status(409).json({ code: 'conflict', message: 'This shipment is not booked with M&P.' });
    const advice = String(req.body?.advice || '');
    const reattempt = String(req.body?.reattempt || '');
    const remarks = String(req.body?.remarks || '').replace(/[\u0000-\u001F<>]/g, ' ').trim().slice(0, 300);
    const consigneeAddress = String(req.body?.consigneeAddress || '').replace(/[\u0000-\u001F<>]/g, ' ').trim().slice(0, 255);
    const consigneePhone = booking.normalizePhone(req.body?.consigneePhone || '');
    if (!client.ADVICE_OPTIONS[advice]) return res.status(400).json({ code: 'validation_error', message: 'Choose hold, return or re-attempt.' });
    if (advice === 'reattempt' && !client.REATTEMPT_OPTIONS[reattempt]) return res.status(400).json({ code: 'validation_error', message: 'Choose how M&P should re-attempt.' });
    if (advice === 'reattempt' && reattempt === 'new_address' && (consigneeAddress.length < 8 || !consigneePhone)) return res.status(400).json({ code: 'validation_error', message: 'A new address and a valid mobile number are required.' });
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Confirm the instruction to M&P.' });
    const result = await client.closeShipperAdvice({ consignmentNumber: shipment.consignmentNumber, advice, reattempt, remarks, consigneeAddress, consigneePhone });
    shipment.advices.push({ by: req.admin.email, advice, reattempt, remarks, courierMessage: String(result.message).slice(0, 200) });
    shipment.activity.push({ by: req.admin.email, action: 'shipper_advice_sent', note: `${advice}${reattempt ? ` (${reattempt})` : ''} — M&P: ${String(result.message).slice(0, 120)}` });
    await shipment.save();
    await audit(req, 'courier_shipper_advice', true, { shipmentId: req.params.id, advice, reattempt });
    return res.json({ data: shipmentView(shipment.toObject(), { full: true }), message: `M&P accepted the instruction: ${result.message}` });
  } catch (error) {
    await audit(req, 'courier_shipper_advice', false, { shipmentId: req.params.id, message: String(error.message).slice(0, 200) });
    return fail(res, error, next);
  }
});

/* ================================ bookings ================================ */

async function activeOrderIds() {
  return (await Shipment.find({ activeOrderKey: { $exists: true } }).select('orderId').lean()).map((item) => item.orderId);
}

function pendingOrdersFilter(excluded) {
  return {
    _id: { $nin: excluded },
    marketplace: { $ne: true },
    statusIndex: { $gte: 0, $lt: 9 },
    availabilityStatus: { $in: ['CONFIRMED', null] },
    paymentStatus: { $nin: ['refunded', 'failed'] },
    $or: [{ paymentMethod: 'cod' }, { paymentStatus: 'verified' }],
    trackingNumber: { $in: ['', null] },
  };
}

/** Confirmed orders without an active M&P shipment or manual tracking number. */
router.get('/pending-orders', read, async (req, res, next) => {
  try {
    const settings = await getSettings();
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const pageSize = Math.min(100, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 25));
    const filter = pendingOrdersFilter(await activeOrderIds());
    if (req.query.q) filter.$and = [{ $or: [{ orderNumber: { $regex: escapeRegex(String(req.query.q).slice(0, 40)), $options: 'i' } }, { name: { $regex: escapeRegex(String(req.query.q).slice(0, 40)), $options: 'i' } }] }];
    const [orders, total, cityList] = await Promise.all([
      Order.find(filter).sort({ createdAt: 1 }).skip((page - 1) * pageSize).limit(pageSize).lean(),
      Order.countDocuments(filter),
      cities.deliveryCities(),
    ]);
    const data = [];
    for (const order of orders) {
      const draft = await booking.buildDraft(order, settings, cityList);
      data.push({ orderId: String(order._id), orderNumber: order.orderNumber, placedAt: order.createdAt, customerName: order.name, paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus, total: order.total, items: (order.items || []).reduce((sum, item) => sum + item.quantity, 0), blockers: booking.eligibilityReasons(order, settings, null), draft });
    }
    return res.json({ data, meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) }, state: courierState(settings) });
  } catch (error) { return fail(res, error, next); }
});

/** Everything the "Book with M&P" card needs for one order. */
router.get('/orders/:id/booking', read, async (req, res, next) => {
  try {
    const order = await booking.loadOrder(req.params.id);
    const settings = await getSettings();
    const shipments = await Shipment.find({ orderId: order._id }).sort({ createdAt: -1 }).lean();
    const active = shipments.find((item) => item.activeOrderKey);
    return res.json({
      data: {
        state: courierState(settings),
        eligible: booking.eligibilityReasons(order, settings, active).length === 0,
        blockers: booking.eligibilityReasons(order, settings, active),
        draft: active ? null : await booking.buildDraft(order, settings),
        active: active ? shipmentView(active, { full: true }) : null,
        history: shipments.filter((item) => item !== active).map((item) => shipmentView(item)),
        manualTracking: order.trackingNumber && !shipments.some((item) => item.consignmentNumber === order.trackingNumber) ? { courierName: order.courierName, trackingNumber: order.trackingNumber } : null,
      },
    });
  } catch (error) { return fail(res, error, next); }
});

/**
 * Attach an M&P consignment that was booked outside this system (M&P portal
 * or branch). No booking request is sent to M&P; works while booking is off.
 */
router.post('/orders/:id/attach', manage, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Confirm that this consignment belongs to this order.' });
    const shipment = await booking.attachExisting(req.params.id, req.body?.consignmentNumber, req.admin.email, { note: req.body?.note });
    await audit(req, 'courier_consignment_attached', true, { orderId: req.params.id, orderNumber: shipment.orderNumber, consignmentNumber: shipment.consignmentNumber });
    let message = `Consignment ${shipment.consignmentNumber} attached. Customers can now track it.`;
    let view = shipment;
    if (tracking.trackingTransport()) {
      const synced = await tracking.syncOne(shipment._id);
      view = synced.shipment || shipment;
      message += synced.updated ? ' Tracking was loaded from M&P.' : ` M&P has no tracking for it yet${synced.error ? ` (${synced.error})` : ''}; it will be checked again automatically.`;
    } else {
      message += ' Tracking will load once M&P tracking is switched on on the server (MNP_TRACKING_ENABLED).';
    }
    return res.status(201).json({ data: shipmentView(view.toObject ? view.toObject() : view, { full: true }), message });
  } catch (error) {
    if (!(error instanceof CourierError && error.code === 'validation_error')) await audit(req, 'courier_consignment_attached', false, { orderId: req.params.id, message: String(error.message).slice(0, 200) });
    return fail(res, error, next);
  }
});

router.post('/orders/:id/book', manage, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Review the details and confirm the booking.' });
    const shipment = await booking.bookOrder(req.params.id, req.body?.booking || {}, req.admin.email);
    const ok = shipment.bookingState === 'booked';
    await audit(req, 'courier_booking_created', ok, { orderId: req.params.id, orderNumber: shipment.orderNumber, bookingState: shipment.bookingState, consignmentNumber: shipment.consignmentNumber || '' });
    const status = ok ? 201 : shipment.bookingState === 'unknown' ? 202 : 422;
    const message = ok ? `Booked with M&P. CN ${shipment.consignmentNumber}.` : shipment.bookingState === 'unknown' ? 'M&P did not answer clearly. The booking may or may not exist — use "Check with M&P" before trying again.' : `M&P did not accept the booking: ${shipment.bookingError}`;
    return res.status(status).json({ data: shipmentView(shipment.toObject(), { full: true }), message });
  } catch (error) {
    if (!(error instanceof CourierError && error.code === 'validation_error')) await audit(req, 'courier_booking_created', false, { orderId: req.params.id, message: String(error.message).slice(0, 200) });
    return fail(res, error, next);
  }
});

router.post('/bulk-book', manage, async (req, res, next) => {
  try {
    if (req.body?.confirm !== true) return res.status(400).json({ code: 'confirmation_required', message: 'Confirm the bulk booking.' });
    const requests = Array.isArray(req.body?.orders) ? req.body.orders.filter((item) => valid(item?.orderId)) : [];
    const result = await booking.bulkBook(requests, req.admin.email);
    await audit(req, 'courier_bulk_booking', true, { requested: requests.length, ...result.summary });
    return res.json({ data: result });
  } catch (error) { return fail(res, error, next); }
});

router.post('/sync', manage, async (req, res, next) => {
  try {
    const state = courierState(await getSettings());
    if (!state.trackingEnabled) return res.status(409).json({ code: 'courier_disabled', message: 'M&P tracking is switched off on the server (set MNP_TRACKING_ENABLED=true for public tracking, or MNP_ENABLED=true with credentials).' });
    const result = await tracking.syncShipments({ trigger: `manual:${req.admin.email}` });
    await audit(req, 'courier_sync_run', !result.skipped, result);
    if (result.skipped) return res.status(409).json({ code: 'sync_running', message: 'A tracking sync is already running. Try again in a few minutes.' });
    return res.json({ data: result });
  } catch (error) { return fail(res, error, next); }
});

/* =================================== COD ================================== */

router.get('/cod/summary', read, async (req, res, next) => {
  try { return res.json({ data: await finance.codSummary() }); } catch (error) { return fail(res, error, next); }
});

router.get('/cod/payments', read, async (req, res, next) => {
  try { return res.json({ data: await finance.listPayments({ from: req.query.from, to: req.query.to, page: req.query.page, limit: req.query.pageSize }) }); } catch (error) { return fail(res, error, next); }
});

router.post('/cod/payment-report', manage, async (req, res, next) => {
  try {
    const result = await finance.importPaymentReport(req.body?.from, req.body?.to);
    await audit(req, 'courier_payment_report_imported', true, { from: req.body?.from, to: req.body?.to, rows: result.rowCount });
    return res.json({ data: result });
  } catch (error) { return fail(res, error, next); }
});

router.get('/cod/qsr', read, async (req, res, next) => {
  try {
    const rows = await finance.qsr(req.query.month, req.query.year);
    await audit(req, 'courier_qsr_viewed', true, { month: req.query.month, year: req.query.year, rows: rows.length });
    return res.json({ data: rows });
  } catch (error) { return fail(res, error, next); }
});

module.exports = router;
module.exports.shipmentView = shipmentView;
