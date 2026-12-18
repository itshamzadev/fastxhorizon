/**
 * M&P bookings. Bookings are only ever made by an administrator action
 * (single or bulk); nothing books automatically.
 *
 * Duplicate prevention, in order:
 *   1. A Shipment is created FIRST with activeOrderKey = order id (unique
 *      index) — a second click or a second admin gets a conflict.
 *   2. The booking call is never retried.
 *   3. A timeout/network error leaves the shipment in "unknown" (still
 *      holding the key). The admin reconciles it with M&P's
 *      CN_Detail_Customer_Order_No lookup (by our order number) before any
 *      new booking is possible.
 */
const mongoose = require('mongoose');
const Order = require('../../models/order');
const Shipment = require('../../models/shipment');
const client = require('./mnp/client');
const { readConfig, PROVIDER_NAME } = require('./mnp/config');
const { CourierError, getSettings, courierState, serviceOptions } = require('./settings');
const { deliveryCities, detectCity, findDeliveryCity } = require('./cities');
const { STATUS_LABELS } = require('./statuses');

const FRAGILE_PATTERN = /\b(mugs?|glass(es|ware)?|ceramic|porcelain|crockery|perfumes?|fragrance|bottles?|vases?|mirrors?|frames?|fragile)\b/i;
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

function clean(value, max) {
  return String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
}

/** Pakistani mobile in the 03001234567 format M&P requires, or ''. */
function normalizePhone(value) {
  let digits = String(value || '').replace(/\D/g, '');
  if (digits.startsWith('0092')) digits = digits.slice(2);
  if (digits.length === 12 && digits.startsWith('92')) digits = `0${digits.slice(2)}`;
  if (digits.length === 10 && digits.startsWith('3')) digits = `0${digits}`;
  return /^03\d{9}$/.test(digits) ? digits : '';
}

function paymentTypeOf(order) { return order.paymentMethod === 'cod' ? 'cod' : 'prepaid'; }

function productSummary(order, max) {
  const text = (order.items || []).map((item) => `${clean(item.name, 80)} x${item.quantity}`).join(', ');
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}

/** Why an order cannot be booked right now ([] when it can). */
function eligibilityReasons(order, settings, activeShipment = null) {
  const reasons = [];
  if (!order) return ['Order not found.'];
  if (order.marketplace) reasons.push('Marketplace orders are shipped per seller sub-order.');
  if (order.statusIndex < 0) reasons.push('The order is cancelled.');
  if (order.availabilityStatus && order.availabilityStatus !== 'CONFIRMED') reasons.push(order.availabilityStatus === 'UNAVAILABLE' ? 'Items were marked unavailable.' : 'Item availability is not confirmed yet.');
  if (['refunded', 'failed'].includes(order.paymentStatus)) reasons.push(`Payment is ${order.paymentStatus}.`);
  if (paymentTypeOf(order) === 'prepaid') {
    if (order.paymentStatus !== 'verified') reasons.push('Prepaid order: the payment is not verified yet.');
    if (!settings?.allowPrepaidBooking) reasons.push('Prepaid (non-COD) bookings are off until M&P confirms how zero-COD consignments are handled on this account.');
  }
  if (activeShipment) {
    const labels = { booking: 'A booking is already in progress.', booked: `Already booked with M&P (CN ${activeShipment.consignmentNumber}).`, unknown: 'A previous booking attempt has an unknown outcome — reconcile it first.' };
    reasons.push(labels[activeShipment.bookingState] || 'This order already has an active shipment.');
  }
  return reasons;
}

/** Pre-filled booking form for an order. Everything is editable by the admin. */
async function buildDraft(order, settings, cities = null) {
  const config = readConfig();
  const paymentType = paymentTypeOf(order);
  const city = await detectCity(order, cities);
  const phone = normalizePhone(order.phone);
  const fragileSuggested = (order.items || []).some((item) => FRAGILE_PATTERN.test(item.name || ''));
  return {
    consigneeName: clean(order.name, 50),
    consigneePhone: phone || clean(order.phone, 20),
    consigneeEmail: EMAIL_PATTERN.test(order.email || '') && String(order.email).length <= 50 ? order.email : '',
    consigneeAddress: clean(order.shippingAddress, 255),
    destinationCity: city?.name || '',
    citySource: city?.source || '',
    pieces: 1,
    weight: Number(settings?.defaultWeightKg) || 0.5,
    productDetails: productSummary(order, 50),
    codAmount: paymentType === 'cod' ? Math.round(Number(order.total) || 0) : 0,
    service: settings?.defaultService || config.defaultService,
    fragile: fragileSuggested,
    fragileSuggested,
    insuranceValue: 0,
    remarks: '',
    custRefNo: order.orderNumber,
    paymentType,
    orderTotal: order.total,
    warnings: [
      ...(phone ? [] : ['The phone number is not a valid Pakistani mobile (03XXXXXXXXX). Correct it before booking.']),
      ...(city ? [] : ['No M&P city matched the address. Choose the destination city.']),
      ...(city?.source === 'address' ? [`City "${city.name}" was detected from the address text — please confirm.`] : []),
    ],
  };
}

/**
 * Validates and normalises the admin-reviewed booking fields. custRefNo is
 * always the FASTXHORIZON order number; prepaid orders always have COD 0.
 */
async function validateInput(order, raw, { bulk = false } = {}) {
  const fields = {};
  const paymentType = paymentTypeOf(order);
  const input = {
    consigneeName: clean(raw.consigneeName, 60),
    consigneeMobNo: normalizePhone(raw.consigneePhone ?? raw.consigneeMobNo),
    consigneeEmail: clean(raw.consigneeEmail, 60).toLowerCase(),
    consigneeAddress: clean(raw.consigneeAddress, 300),
    destinationCityName: clean(raw.destinationCity ?? raw.destinationCityName, 60),
    pieces: Number(raw.pieces),
    weight: Number(raw.weight),
    codAmount: paymentType === 'cod' ? Number(raw.codAmount) : 0,
    productDetails: clean(raw.productDetails, bulk ? 600 : 50),
    service: clean(raw.service, 50),
    fragile: raw.fragile === true || raw.fragile === 'true',
    insuranceValue: Number(raw.insuranceValue || 0),
    remarks: clean(raw.remarks, bulk ? 199 : 400),
    custRefNo: order.orderNumber,
  };
  if (input.consigneeName.length < 2 || input.consigneeName.length > 50) fields.consigneeName = 'Consignee name is required (max 50 characters).';
  if (!input.consigneeMobNo) fields.consigneePhone = 'Enter a Pakistani mobile number like 03001234567.';
  if (input.consigneeEmail && (!EMAIL_PATTERN.test(input.consigneeEmail) || input.consigneeEmail.length > 50)) fields.consigneeEmail = 'Enter a valid email (max 50 characters) or leave it empty.';
  if (input.consigneeAddress.length < 8 || input.consigneeAddress.length > 255) fields.consigneeAddress = 'Delivery address is required (8–255 characters).';
  if (!Number.isInteger(input.pieces) || input.pieces < 1 || input.pieces > 99) fields.pieces = 'Pieces must be a whole number from 1 to 99.';
  if (!Number.isFinite(input.weight) || input.weight <= 0 || input.weight > 99) fields.weight = 'Weight must be more than 0 and at most 99 kg.';
  else input.weight = Math.round(input.weight * 100) / 100;
  if (paymentType === 'cod') {
    if (!Number.isFinite(input.codAmount) || input.codAmount < 1 || input.codAmount > 99999) fields.codAmount = 'COD amount must be from Rs 1 to Rs 99,999 (M&P limit).';
    else input.codAmount = Math.round(input.codAmount);
  }
  if (!serviceOptions().includes(input.service)) fields.service = `Choose a service: ${serviceOptions().join(', ')}.`;
  if (!Number.isFinite(input.insuranceValue) || input.insuranceValue < 0 || input.insuranceValue > 10_000_000) fields.insuranceValue = 'Insurance value must be 0 or a positive amount.';
  else input.insuranceValue = Math.round(input.insuranceValue);
  const city = await findDeliveryCity(input.destinationCityName);
  if (!city) fields.destinationCity = 'Choose a destination city from the M&P city list (sync cities in Courier Settings if the list is empty).';
  else input.destinationCityName = city.name;
  if (Object.keys(fields).length) throw new CourierError(400, 'validation_error', 'Some booking details need attention.', fields);
  return input;
}

function bookingSnapshot(input) {
  return {
    consigneeName: input.consigneeName, consigneePhone: input.consigneeMobNo, consigneeEmail: input.consigneeEmail, consigneeAddress: input.consigneeAddress,
    destinationCity: input.destinationCityName, pieces: input.pieces, weight: input.weight, codAmount: input.codAmount, productDetails: input.productDetails,
    service: input.service, fragile: input.fragile, insuranceValue: input.insuranceValue, remarks: input.remarks, custRefNo: input.custRefNo,
  };
}

async function assertBookingEnabled() {
  const settings = await getSettings();
  const state = courierState(settings);
  if (!state.bookingEnabled) throw new CourierError(409, 'courier_disabled', `M&P booking is not active. ${state.reasons.join(' ')}`);
  return settings;
}

async function loadOrder(orderId) {
  if (!mongoose.Types.ObjectId.isValid(orderId)) throw new CourierError(404, 'not_found', 'Order not found.');
  const order = await Order.findById(orderId);
  if (!order) throw new CourierError(404, 'not_found', 'Order not found.');
  return order;
}

async function activeShipmentFor(orderId) {
  return Shipment.findOne({ activeOrderKey: String(orderId) }).lean();
}

/** Creates the locking shipment row; a concurrent attempt hits the unique index. */
async function createLock(order, input, admin, mode) {
  try {
    return await Shipment.create({
      orderId: order._id, orderNumber: order.orderNumber, provider: 'mnp', activeOrderKey: String(order._id),
      bookingState: 'booking', bookingMode: mode, status: 'pending_booking', paymentType: paymentTypeOf(order),
      booking: bookingSnapshot(input), destinationCity: input.destinationCityName,
      settlement: { state: paymentTypeOf(order) === 'cod' ? 'pending' : 'not_applicable' },
      activity: [{ by: admin, action: 'booking_requested', note: `${mode === 'bulk' ? 'Bulk' : 'Single'} booking sent to M&P.` }],
    });
  } catch (error) {
    if (error?.code === 11000) throw new CourierError(409, 'duplicate_booking', `Order ${order.orderNumber} already has an active M&P shipment.`);
    throw error;
  }
}

/** Copies the consignment onto the order (staff-visible courier fields) and queues the tracking email. */
async function linkOrder(shipment, admin) {
  const { siteUrl } = require('../email/config');
  const order = await Order.findById(shipment.orderId);
  if (!order) return;
  order.courierName = PROVIDER_NAME;
  order.trackingNumber = shipment.consignmentNumber;
  const base = String(siteUrl() || '').replace(/\/+$/, '');
  order.trackingUrl = /^https:\/\//i.test(base) ? `${base}/track-order?cn=${encodeURIComponent(shipment.consignmentNumber)}` : '';
  order.fulfillmentEvents.push({ code: 'courier_booked', note: `${PROVIDER_NAME} CN ${shipment.consignmentNumber}`, by: admin, at: new Date() });
  order.updatedAt = new Date();
  await order.save();
  const key = `booked:${shipment.consignmentNumber}`;
  if (!shipment.notified.includes(key)) {
    const emailEvents = require('../email/events');
    void emailEvents.trackingUpdated(order.toObject(), {});
    await Shipment.updateOne({ _id: shipment._id }, { $addToSet: { notified: key }, $push: { activity: { by: 'system', action: 'customer_notification_queued', note: 'Tracking-number email queued (delivered only while email sending is active).' } } });
  }
}

async function markBooked(shipment, consignmentNumber, admin, message, mode) {
  shipment.consignmentNumber = consignmentNumber;
  shipment.bookingState = 'booked';
  shipment.bookingMode = mode;
  shipment.bookingMessage = clean(message, 300);
  shipment.bookingError = '';
  shipment.status = 'shipment_booked';
  shipment.courierStatus = 'Booked';
  shipment.bookedAt = new Date();
  shipment.bookedBy = admin;
  shipment.activity.push({ by: admin, action: 'booked', note: `M&P consignment ${consignmentNumber}.` });
  try {
    await shipment.save();
  } catch (error) {
    if (error?.code === 11000) {
      shipment.consignmentNumber = undefined;
      shipment.bookingState = 'unknown';
      shipment.bookingError = `M&P returned CN ${consignmentNumber}, which is already linked to another shipment. Check the M&P portal.`;
      await shipment.save();
      return shipment;
    }
    throw error;
  }
  await linkOrder(shipment, admin);
  return shipment;
}

async function markFailed(shipment, message, admin) {
  shipment.bookingState = 'failed';
  shipment.activeOrderKey = undefined;
  shipment.bookingError = clean(message, 400);
  shipment.activity.push({ by: admin, action: 'booking_failed', note: clean(message, 300) });
  await shipment.save();
  return shipment;
}

async function markUnknown(shipment, message, admin) {
  shipment.bookingState = 'unknown';
  shipment.bookingError = clean(message, 400);
  shipment.activity.push({ by: admin, action: 'booking_outcome_unknown', note: `${clean(message, 200)} Reconcile before booking again.` });
  await shipment.save();
  return shipment;
}

async function handleBookingError(shipment, error, admin) {
  if (error instanceof client.MnpError && (error.outcomeUnknown || error.kind === 'invalid_response')) return markUnknown(shipment, error.message, admin);
  if (error instanceof client.MnpError) return markFailed(shipment, error.message, admin);
  return markUnknown(shipment, 'Unexpected error while booking; the result at M&P is unknown.', admin);
}

/** Single booking from the admin order page. */
async function bookOrder(orderId, rawInput, admin) {
  const settings = await assertBookingEnabled();
  const order = await loadOrder(orderId);
  const reasons = eligibilityReasons(order, settings, await activeShipmentFor(order._id));
  if (reasons.length) throw new CourierError(409, 'not_eligible', reasons.join(' '));
  const input = await validateInput(order, rawInput || {});
  const shipment = await createLock(order, input, admin, 'single');
  try {
    const result = await client.insertBooking(input);
    return markBooked(shipment, result.consignmentNumber, admin, result.message, 'single');
  } catch (error) {
    return handleBookingError(shipment, error, admin);
  }
}

/**
 * Bulk booking. Each order is checked and validated on its own; orders that
 * fail checks are reported and skipped. Results from M&P are matched per
 * order number — one failure never marks another order as booked.
 */
async function bulkBook(requests, admin) {
  const settings = await assertBookingEnabled();
  if (!Array.isArray(requests) || !requests.length) throw new CourierError(400, 'validation_error', 'Select at least one order.');
  if (requests.length > 100) throw new CourierError(400, 'validation_error', 'Book at most 100 orders at a time.');
  const cities = await deliveryCities();
  const results = [];
  const ready = [];
  for (const request of requests) {
    const orderId = String(request?.orderId || '');
    try {
      const order = await loadOrder(orderId);
      const reasons = eligibilityReasons(order, settings, await activeShipmentFor(order._id));
      if (reasons.length) { results.push({ orderId, orderNumber: order.orderNumber, outcome: 'skipped', message: reasons.join(' ') }); continue; }
      const draft = await buildDraft(order, settings, cities);
      const input = await validateInput(order, { ...draft, ...(request.overrides || {}), consigneePhone: request.overrides?.consigneePhone ?? draft.consigneePhone }, { bulk: true });
      const shipment = await createLock(order, input, admin, 'bulk');
      ready.push({ order, input, shipment });
    } catch (error) {
      results.push({ orderId, orderNumber: '', outcome: 'skipped', message: error.fields ? Object.values(error.fields).join(' ') : error.message });
    }
  }
  for (let index = 0; index < ready.length; index += 50) {
    const chunk = ready.slice(index, index + 50);
    let rows;
    try {
      rows = await client.insertBulkBooking(chunk.map((entry) => entry.input));
    } catch (error) {
      for (const entry of chunk) {
        const saved = await handleBookingError(entry.shipment, error, admin);
        results.push({ orderId: String(entry.order._id), orderNumber: entry.order.orderNumber, outcome: saved.bookingState, message: saved.bookingError });
      }
      continue;
    }
    const byRef = new Map(rows.map((row) => [row.custRefNo, row]));
    for (const entry of chunk) {
      const row = byRef.get(entry.order.orderNumber);
      let saved;
      if (row?.success && row.consignmentNumber) saved = await markBooked(entry.shipment, row.consignmentNumber, admin, 'Bulk booking', 'bulk');
      else if (row && !row.success) saved = await markFailed(entry.shipment, `M&P rejected this order: ${row.message || 'no reason given'}`, admin);
      else saved = await markUnknown(entry.shipment, 'M&P did not report a result for this order in the bulk response.', admin);
      results.push({ orderId: String(entry.order._id), orderNumber: entry.order.orderNumber, outcome: saved.bookingState, consignmentNumber: saved.consignmentNumber || '', message: saved.bookingState === 'booked' ? '' : saved.bookingError });
    }
  }
  const count = (outcome) => results.filter((result) => result.outcome === outcome).length;
  return { results, summary: { booked: count('booked'), failed: count('failed'), unknown: count('unknown'), skipped: count('skipped') } };
}

async function loadShipment(id) {
  if (!mongoose.Types.ObjectId.isValid(id)) throw new CourierError(404, 'not_found', 'Shipment not found.');
  const shipment = await Shipment.findById(id);
  if (!shipment) throw new CourierError(404, 'not_found', 'Shipment not found.');
  return shipment;
}

/**
 * Resolves a booking whose outcome is unknown by asking M&P which
 * consignments exist for our order number. CNs already linked to another
 * shipment (e.g. an earlier voided booking) are ignored.
 */
async function reconcile(shipmentId, admin, chosenCn = '') {
  const shipment = await loadShipment(shipmentId);
  const staleBooking = shipment.bookingState === 'booking' && Date.now() - new Date(shipment.updatedAt).getTime() > 2 * 60 * 1000;
  if (shipment.bookingState !== 'unknown' && !staleBooking) throw new CourierError(409, 'conflict', 'Only bookings with an unknown outcome can be reconciled.');
  const rows = await client.cnDetailByOrderRef(shipment.orderNumber);
  const known = new Set((await Shipment.find({ orderNumber: shipment.orderNumber, consignmentNumber: { $exists: true }, _id: { $ne: shipment._id } }).select('consignmentNumber').lean()).map((item) => item.consignmentNumber));
  const candidates = [...new Set(rows.filter((row) => row.customerOrderNo === shipment.orderNumber || !row.customerOrderNo).map((row) => row.consignmentNumber))].filter((cn) => !known.has(cn));
  shipment.lastReconcile = { at: new Date(), found: candidates.length, candidates };
  shipment.activity.push({ by: admin, action: 'reconcile_checked', note: candidates.length ? `M&P has ${candidates.length} consignment(s) for ${shipment.orderNumber}: ${candidates.join(', ')}.` : `M&P has no new consignment for ${shipment.orderNumber}.` });
  await shipment.save();
  if (candidates.length === 1 || (chosenCn && candidates.includes(chosenCn))) {
    const cn = candidates.length === 1 ? candidates[0] : chosenCn;
    shipment.activity.push({ by: admin, action: 'reconciled', note: `Linked existing M&P consignment ${cn}; no new booking was made.` });
    const saved = await markBooked(shipment, cn, admin, 'Found by reconciliation', 'reconciled');
    return { outcome: 'booked', shipment: saved, candidates };
  }
  return { outcome: candidates.length ? 'choose' : 'not_found', shipment, candidates };
}

/** After a reconciliation found nothing, the admin may release the order for a new booking. */
async function releaseUnknown(shipmentId, admin) {
  const shipment = await loadShipment(shipmentId);
  if (shipment.bookingState !== 'unknown') throw new CourierError(409, 'conflict', 'Only bookings with an unknown outcome can be released.');
  if (!shipment.lastReconcile?.at || shipment.lastReconcile.found !== 0 || Date.now() - new Date(shipment.lastReconcile.at).getTime() > 30 * 60 * 1000) {
    throw new CourierError(409, 'reconcile_first', 'Run "Check with M&P" first. Release is allowed only when M&P reported no consignment for this order in the last 30 minutes.');
  }
  return markFailed(shipment, 'Released by admin after M&P reported no consignment for this order.', admin);
}

/**
 * Voids a consignment at M&P. Allowed only while the shipment is still just
 * "booked" (M&P allows voiding before a load sheet exists; we cannot see
 * load sheets, so M&P's answer decides). Inventory, refunds and the order's
 * own status are NOT touched — cancelling the e-commerce order is separate.
 */
async function voidShipment(shipmentId, admin, reason) {
  const shipment = await loadShipment(shipmentId);
  const note = clean(reason, 300);
  if (note.length < 3) throw new CourierError(400, 'validation_error', 'Write a short reason for cancelling the consignment.');
  if (shipment.bookingState !== 'booked' || !shipment.consignmentNumber) throw new CourierError(409, 'conflict', 'Only booked consignments can be cancelled.');
  if (shipment.bookingMode === 'manual') throw new CourierError(409, 'manual_consignment', 'This consignment was booked outside FASTXHORIZON. Cancel it in the M&P portal, then use "Remove from order" here.');
  if (shipment.status !== 'shipment_booked') throw new CourierError(409, 'conflict', `This consignment is already "${STATUS_LABELS[shipment.status]}" and can no longer be voided online. Contact M&P.`);
  const rows = await client.voidConsignments([shipment.consignmentNumber]);
  const row = rows.find((item) => item.consignmentNumber === shipment.consignmentNumber) || (rows.length === 1 ? rows[0] : null);
  if (!row?.success) {
    shipment.activity.push({ by: admin, action: 'void_rejected', note: clean(row?.message || 'M&P did not confirm the cancellation.', 300) });
    await shipment.save();
    throw new CourierError(409, 'void_rejected', `M&P did not cancel the consignment: ${row?.message || 'no confirmation returned'}. Nothing was changed.`);
  }
  shipment.bookingState = 'voided';
  shipment.activeOrderKey = undefined;
  shipment.status = 'cancelled';
  shipment.courierStatus = clean(row.message || 'CN marked void', 120);
  shipment.cancellation = { at: new Date(), by: admin, reason: note, courierMessage: clean(row.message, 200) };
  shipment.settlement.state = 'not_applicable';
  shipment.activity.push({ by: admin, action: 'voided', note: `${note} — M&P: ${clean(row.message, 120)}` });
  await shipment.save();
  const order = await Order.findById(shipment.orderId);
  if (order && order.trackingNumber === shipment.consignmentNumber) {
    order.trackingNumber = '';
    order.trackingUrl = '';
    order.courierName = '';
    order.fulfillmentEvents.push({ code: 'courier_cancelled', note: `${PROVIDER_NAME} CN ${shipment.consignmentNumber} cancelled`, by: admin, at: new Date() });
    await order.save();
  }
  return shipment;
}

const CN_PATTERN = /^[0-9A-Z]{6,30}$/;
const normalizeCn = (value) => String(value || '').replace(/[\s-]+/g, '').toUpperCase();

/**
 * Attaches a consignment that was booked OUTSIDE this system (M&P portal or
 * a branch) to an order. No booking request is sent to M&P. The CN becomes a
 * FASTXHORIZON shipment, so public tracking accepts it, and tracking sync
 * (public CNTracking or merchant bulk tracking) keeps it up to date.
 * Nothing is invented: status and events come only from M&P tracking later.
 */
async function attachExisting(orderId, rawCn, admin, { note = '' } = {}) {
  const order = await loadOrder(orderId);
  const consignmentNumber = normalizeCn(rawCn);
  if (!CN_PATTERN.test(consignmentNumber)) throw new CourierError(400, 'validation_error', 'Enter the M&P consignment (tracking) number: 6–30 letters or digits.', { consignmentNumber: 'Enter a valid M&P consignment number.' });
  if (order.statusIndex < 0) throw new CourierError(409, 'order_cancelled', 'This order is cancelled. A consignment cannot be attached to it.');
  const taken = await Shipment.findOne({ consignmentNumber }).select('orderNumber').lean();
  if (taken) throw new CourierError(409, 'duplicate_consignment', `Consignment ${consignmentNumber} is already linked to order ${taken.orderNumber}.`);
  const paymentType = paymentTypeOf(order);
  let shipment;
  try {
    shipment = await Shipment.create({
      orderId: order._id, orderNumber: order.orderNumber, provider: 'mnp', activeOrderKey: String(order._id),
      consignmentNumber, bookingState: 'booked', bookingMode: 'manual', status: 'shipment_booked', courierStatus: '',
      paymentType,
      booking: {
        consigneeName: clean(order.name, 100), consigneePhone: clean(order.phone, 20), consigneeEmail: clean(order.email, 120), consigneeAddress: clean(order.shippingAddress, 300),
        destinationCity: clean(order.shippingCity, 60), codAmount: paymentType === 'cod' ? Number(order.total) || 0 : 0, custRefNo: order.orderNumber,
        remarks: clean(note, 200),
      },
      destinationCity: clean(order.shippingCity, 60),
      bookedAt: new Date(), bookedBy: admin,
      settlement: { state: paymentType === 'cod' ? 'pending' : 'not_applicable' },
      activity: [{ by: admin, action: 'attached_manually', note: `Existing M&P consignment ${consignmentNumber} attached by hand. No booking request was sent to M&P.${note ? ` Note: ${clean(note, 150)}` : ''}` }],
    });
  } catch (error) {
    if (error?.code === 11000) {
      const active = await activeShipmentFor(order._id);
      throw new CourierError(409, active ? 'duplicate_booking' : 'duplicate_consignment', active ? `Order ${order.orderNumber} already has an active M&P shipment${active.consignmentNumber ? ` (${active.consignmentNumber})` : ''}.` : `Consignment ${consignmentNumber} is already linked to another order.`);
    }
    throw error;
  }
  await linkOrder(shipment, admin);
  return Shipment.findById(shipment._id);
}

/**
 * Removes a manually attached consignment from its order (for example a
 * typing mistake). Nothing is sent to M&P: a real parcel must be cancelled in
 * the M&P portal. Booked-through-API consignments use "Cancel consignment".
 */
async function detachManual(shipmentId, admin, reason) {
  const shipment = await loadShipment(shipmentId);
  const note = clean(reason, 300);
  if (note.length < 3) throw new CourierError(400, 'validation_error', 'Write a short reason for removing the consignment.');
  if (shipment.bookingMode !== 'manual' || shipment.bookingState !== 'booked') throw new CourierError(409, 'conflict', 'Only a manually attached consignment can be removed here.');
  const cn = shipment.consignmentNumber;
  shipment.bookingState = 'voided';
  shipment.activeOrderKey = undefined;
  shipment.detachedConsignmentNumber = cn;
  shipment.consignmentNumber = undefined;
  shipment.status = 'cancelled';
  shipment.cancellation = { at: new Date(), by: admin, reason: note, courierMessage: 'Removed from the order in FASTXHORIZON only; not cancelled at M&P.' };
  shipment.settlement.state = 'not_applicable';
  shipment.activity.push({ by: admin, action: 'detached', note: `CN ${cn} removed from the order: ${note}. Nothing was sent to M&P.` });
  await shipment.save();
  const order = await Order.findById(shipment.orderId);
  if (order && order.trackingNumber === cn) {
    order.trackingNumber = '';
    order.trackingUrl = '';
    order.courierName = '';
    order.fulfillmentEvents.push({ code: 'courier_detached', note: `${PROVIDER_NAME} CN ${cn} removed by staff`, by: admin, at: new Date() });
    order.updatedAt = new Date();
    await order.save();
  }
  return shipment;
}

module.exports = { normalizePhone, eligibilityReasons, buildDraft, validateInput, bookOrder, bulkBook, reconcile, releaseUnknown, voidShipment, attachExisting, detachManual, normalizeCn, loadShipment, loadOrder, activeShipmentFor, paymentTypeOf, FRAGILE_PATTERN };
