/**
 * M&P courier end-to-end tests against an isolated local MongoDB. Every M&P
 * call is answered by a mock — nothing reaches the real courier.
 *
 *   COURIER_TEST_MONGO_URI=mongodb://127.0.0.1:27017/fastxhorizon_courier_test npx jest courier.integration
 *
 * The suite refuses any other database name and drops only that database.
 */
const crypto = require('crypto');

const URI = process.env.COURIER_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_courier_test';
const run = URI ? describe : describe.skip;

Object.assign(process.env, {
  NODE_ENV: 'test', JWT_SECRET: 'courier-test-secret', ADMIN_TOTP_ENCRYPTION_KEY: 'courier-test-totp', EMAIL_ENABLED: 'false',
  PINECONE_API_KEY: '', PINECONE_HOST: '', TIKTOK_EVENTS_API_ACCESS_TOKEN: '', TIKTOK_PIXEL_ID: '', META_CAPI_ENABLED: 'false', FIREBASE_NOTIFICATIONS_ENABLED: 'false',
  MNP_ENABLED: 'true', MNP_TRACKING_ENABLED: 'true', MNP_USERNAME: 'fxh_test_user', MNP_PASSWORD: 'fxh-test-pass', MNP_ACCOUNT_NO: '4T154', MNP_SUB_ACCOUNT_ID: '0', MNP_LOCATION_ID: '29609', MNP_RETURN_LOCATION: '29609', MNP_TIMEOUT_MS: '3000',
});

const express = require('express');
const request = require('supertest');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');

const Admin = require('../models/admin');
const AdminSession = require('../models/adminSession');
const AdminAuditLog = require('../models/adminAuditLog');
const User = require('../models/user');
const Order = require('../models/order');
const Shipment = require('../models/shipment');
const { hashToken } = require('../middleware/adminAuth');
const client = require('../services/courier/mnp/client');

const ok = (res, status = 200) => { if (res.status !== status) throw new Error(`Expected ${status}, got ${res.status}: ${JSON.stringify(res.body).slice(0, 600)}`); return res; };

/* ------------------------------ mock M&P -------------------------------- */
const mnp = { calls: [], bookingMode: 'ok', nextCn: 18000000100, reconcileRows: [], tracking: {} };
const respond = (data) => ({ status: 200, data });
function timeout() { const error = new Error('timeout of 3000ms exceeded'); error.code = 'ECONNABORTED'; throw error; }
const fake = {
  request: async (config) => {
    const path = config.url.replace(/^https:\/\/[^/]+\/(mycodapi\/api\/|api\/)?/, '');
    mnp.calls.push({ path, data: config.data, params: config.params });
    if (path === 'UserManagement/GetAccounts') return respond([{ isSuccess: 'true', message: 'ok', locationList: [{ AccountNo: '4T154', IsCod: 'True' }] }]);
    if (path === 'Branches/Get_Cities_All') return respond([{ isSuccess: 'true', City: ['Lahore', 'Karachi', 'Islamabad', 'D.I. Khan'] }]);
    if (path === 'Branches/Get_Cities') return respond([{ isSuccess: 'true', City: ['Lahore', 'Karachi'] }]);
    if (path === 'Booking/InsertBookingData') {
      if (mnp.bookingMode === 'timeout') return timeout();
      if (mnp.bookingMode === 'reject') return respond([{ isSuccess: 'false', message: 'Invalid consignee mobile', orderReferenceId: '' }]);
      mnp.nextCn += 1;
      return respond([{ isSuccess: 'true', message: 'Booking created', orderReferenceId: String(mnp.nextCn) }]);
    }
    if (path === 'Booking/InsertBulkBookingData') {
      const list = config.data.BulkConsignmentList;
      return respond([{ isSuccess: 'true', message: 'ok', orderReferenceIdList: list.map((item, i) => (i === 1 ? { orderRefNum: item.custRefNo, success: 'false', message: 'Invalid city' } : { orderRefNum: item.custRefNo, success: 'true', message: String((mnp.nextCn += 1)) })) }]);
    }
    if (path === 'Booking/VoidConsignment') return respond([{ isSuccess: 'true', message: 'ok', orderReferenceIdList: config.data.consignmentNumberList.map((cn) => ({ consignmentNumber: cn, success: 'true', message: 'CN marked void' })) }]);
    if (path === 'Reports/CN_Detail_Customer_Order_No') return respond([{ isSuccess: 'true', Details: mnp.reconcileRows }]);
    if (path === 'Tracking/Bulk_Consignment_Tracking_New') {
      return respond([{ isSuccess: 'true', tracking_Details: config.data.Consignments.filter((cn) => mnp.tracking[cn]).map((cn) => ({ ConsignmentNumber: cn, OriginCity: 'Karachi', DestinationCity: 'Lahore', ...mnp.tracking[cn] })) }]);
    }
    if (/^CNTracking/.test(path)) {
      const cn = config.params?.consignment;
      if (!/\/4$/.test(path)) throw new Error('CNTracking must use id 4');
      if (!mnp.tracking[cn]) return respond([{ isSuccess: 'false', message: 'not found' }]);
      return respond([{ isSuccess: 'true', tracking_Details: [{ ConsignmentNumber: cn, OriginCity: 'Karachi', DestinationCity: 'Lahore', BookingDate: '06/10/2025 09:00:00', ...mnp.tracking[cn] }] }]);
    }
    throw new Error(`Unexpected M&P call in test: ${path}`);
  },
};

/* -------------------------------- app ----------------------------------- */
function buildApp() {
  const a = express();
  a.use(express.json());
  a.use('/api/track', require('../routes/courierPublic'));
  a.use('/api/orders', require('../routes/orders'));
  a.use('/api/admin/courier', require('../routes/courierAdmin'));
  a.use((error, req, res, next) => { console.error(error); res.status(500).json({ error: error.message }); }); // eslint-disable-line no-unused-vars
  return a;
}

async function adminSession(role, permissions = []) {
  const admin = await Admin.create({ name: `${role} admin`, email: `${role}-${crypto.randomUUID()}@fxh.test`, passwordHash: 'x', role, permissions });
  const token = crypto.randomBytes(24).toString('hex');
  await AdminSession.create({ tokenHash: hashToken(token), adminId: admin._id, state: 'authenticated', expiresAt: new Date(Date.now() + 3600_000) });
  return `fxh_admin_session=${token}`;
}

let seq = 10000000;
async function order(extra = {}) {
  seq += 1;
  return Order.create({ orderNumber: `FE-${seq}`, email: 'buyer@fxh.test', name: 'Ayesha Test', phone: '0300 1234567', shippingAddress: 'House 12, Street 4, Model Town, Lahore', items: [{ productId: new mongoose.Types.ObjectId(), name: 'Ceramic Coffee Mug', quantity: 2, price: 1250 }], total: 2500, paymentMethod: 'cod', paymentStatus: 'pending', availabilityStatus: 'CONFIRMED', statusIndex: 1, ...extra });
}

/** M&P tracking time ("MM/DD/YYYY HH:mm:ss", Pakistan time) `hours` ago. */
function mnpTime(hours) {
  const d = new Date(Date.now() - hours * 3600_000 + 5 * 3600_000);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getUTCMonth() + 1)}/${p(d.getUTCDate())}/${d.getUTCFullYear()} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`;
}

const draftOf = async (app, cookie, id) => (ok(await request(app).get(`/api/admin/courier/orders/${id}/booking`).set('Cookie', cookie))).body.data.draft;

run('M&P courier (integration)', () => {
  let app;
  let superCookie;
  let staffCookie;
  let readerCookie;

  beforeAll(async () => {
    if (new URL(URI).pathname.replace('/', '') !== TEST_DB) throw new Error(`Refusing to run: database must be ${TEST_DB}`);
    await mongoose.connect(URI);
    await mongoose.connection.db.dropDatabase();
    await Promise.all([Shipment.init(), Order.init()]);
    client.setHttp(fake);
    app = buildApp();
    superCookie = await adminSession('super_admin');
    staffCookie = await adminSession('admin', ['orders.read', 'orders.manage']);
    readerCookie = await adminSession('admin', ['orders.read']);
  });

  afterAll(async () => {
    client.setHttp(null);
    if (mongoose.connection.readyState === 1) { await mongoose.connection.db.dropDatabase(); await mongoose.disconnect(); }
  });

  beforeEach(() => { client.resetPacing(); mnp.bookingMode = 'ok'; });

  test('booking stays off until connection test, cities and the admin switch', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    let res = await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('courier_disabled');

    res = await request(app).patch('/api/admin/courier/settings').set('Cookie', superCookie).send({ enabled: true });
    expect(res.status).toBe(400);
    ok(await request(app).patch('/api/admin/courier/settings').set('Cookie', staffCookie).send({ enabled: true }), 403);

    res = ok(await request(app).post('/api/admin/courier/settings/test-connection').set('Cookie', staffCookie));
    expect(res.body.data.connection.ok).toBe(true);
    expect(JSON.stringify(res.body)).not.toMatch(/fxh-test-pass|fxh_test_user/);
    ok(await request(app).post('/api/admin/courier/cities/sync').set('Cookie', staffCookie));
    res = ok(await request(app).patch('/api/admin/courier/settings').set('Cookie', superCookie).send({ enabled: true, defaultWeightKg: 0.8 }));
    expect(res.body.data.state.bookingEnabled).toBe(true);
  });

  test('draft is pre-filled: city from address, fragile, COD, order number as reference', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    expect(draft).toMatchObject({ destinationCity: 'Lahore', citySource: 'address', fragile: true, codAmount: 2500, custRefNo: o.orderNumber, consigneePhone: '03001234567', weight: 0.8 });
  });

  test('single booking: CN saved, order linked, duplicates refused, reader cannot book', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', readerCookie).send({ confirm: true, booking: draft }), 403);
    ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ booking: draft }), 400);
    const res = ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: { ...draft, custRefNo: 'HACKED' } }), 201);
    const cn = res.body.data.consignmentNumber;
    expect(cn).toMatch(/^1800/);
    const sent = mnp.calls.filter((c) => c.path === 'Booking/InsertBookingData').pop().data;
    expect(sent.custRefNo).toBe(o.orderNumber);
    const saved = await Order.findById(o._id).lean();
    expect(saved).toMatchObject({ courierName: 'M&P Express Logistics', trackingNumber: cn });
    const again = await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft });
    expect(again.status).toBe(409);
    expect(await Shipment.countDocuments({ orderId: o._id })).toBe(1);
    expect(await AdminAuditLog.countDocuments({ action: 'courier_booking_created', success: true })).toBeGreaterThan(0);
  });

  test('two simultaneous clicks create one booking', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    const before = mnp.calls.filter((c) => c.path === 'Booking/InsertBookingData').length;
    const results = await Promise.all([1, 2, 3].map(() => request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(mnp.calls.filter((c) => c.path === 'Booking/InsertBookingData').length - before).toBe(1);
  });

  test('validation: bad phone, unknown city, prepaid and unconfirmed orders', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    const res = await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: { ...draft, consigneePhone: '123', destinationCity: 'Atlantis' } });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.fields)).toEqual(expect.arrayContaining(['consigneePhone', 'destinationCity']));
    const prepaid = await order({ paymentMethod: 'manual', paymentStatus: 'pending' });
    expect((await request(app).post(`/api/admin/courier/orders/${prepaid._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft })).status).toBe(409);
    const unconfirmed = await order({ availabilityStatus: 'PENDING_CONFIRMATION' });
    expect((await request(app).post(`/api/admin/courier/orders/${unconfirmed._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft })).status).toBe(409);
  });

  test('a rejection frees the order; a timeout keeps it locked until reconciled', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    mnp.bookingMode = 'reject';
    let res = await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft });
    expect(res.status).toBe(422);
    expect(res.body.message).toMatch(/Invalid consignee mobile/);

    mnp.bookingMode = 'timeout';
    res = await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft });
    expect(res.status).toBe(202);
    expect(res.body.data.bookingState).toBe('unknown');
    const shipmentId = res.body.data.id;
    mnp.bookingMode = 'ok';
    expect((await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft })).status).toBe(409);
    expect((await request(app).post(`/api/admin/courier/shipments/${shipmentId}/release`).set('Cookie', staffCookie).send({ confirm: true })).status).toBe(409);

    // M&P actually created it: reconciliation links it without a new booking.
    mnp.reconcileRows = [{ consignmentNumber: '18000099999', CustomerOrderNo: o.orderNumber, CODAmount: 2500 }];
    res = ok(await request(app).post(`/api/admin/courier/shipments/${shipmentId}/reconcile`).set('Cookie', staffCookie).send({}));
    expect(res.body.data.outcome).toBe('booked');
    expect(res.body.data.shipment.consignmentNumber).toBe('18000099999');
  });

  test('timeout with nothing at M&P can be released after a reconcile check', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    mnp.bookingMode = 'timeout';
    const id = (await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft })).body.data.id;
    mnp.reconcileRows = [];
    expect(ok(await request(app).post(`/api/admin/courier/shipments/${id}/reconcile`).set('Cookie', staffCookie).send({})).body.data.outcome).toBe('not_found');
    ok(await request(app).post(`/api/admin/courier/shipments/${id}/release`).set('Cookie', staffCookie).send({ confirm: true }));
    mnp.bookingMode = 'ok';
    ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft }), 201);
  });

  test('bulk booking handles partial failure per order', async () => {
    const orders = [await order(), await order(), await order(), await order({ statusIndex: -1 })];
    const res = ok(await request(app).post('/api/admin/courier/bulk-book').set('Cookie', staffCookie).send({ confirm: true, orders: orders.map((o) => ({ orderId: String(o._id) })) }));
    expect(res.body.data.summary).toEqual({ booked: 2, failed: 1, unknown: 0, skipped: 1 });
    const failed = res.body.data.results.find((r) => r.outcome === 'failed');
    expect(failed.orderNumber).toBe(orders[1].orderNumber);
    expect(await Shipment.countDocuments({ orderId: orders[1]._id, activeOrderKey: { $exists: true } })).toBe(0);
  });

  test('tracking sync, order milestones, COD settlement only from payment data, public view', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    const cn = ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft }), 201).body.data.consignmentNumber;
    mnp.tracking[cn] = { CNTrackingDetail: [
      { TransactionTime: mnpTime(30), TrackingStatus: 'Booked', Location: 'Karachi', TrackingNarration: '' },
      { TransactionTime: mnpTime(20), TrackingStatus: 'In-Transit', Location: 'Karachi', TrackingNarration: '' },
      { TransactionTime: mnpTime(2), TrackingStatus: 'Delivered', Location: 'Lahore', TrackingNarration: 'Received by Ayesha' },
    ] };
    let res = ok(await request(app).post('/api/admin/courier/sync').set('Cookie', staffCookie));
    expect(res.body.data.checked).toBeGreaterThan(0);
    let shipment = await Shipment.findOne({ consignmentNumber: cn }).lean();
    expect(shipment.status).toBe('delivered');
    expect(shipment.events).toHaveLength(3);
    expect(shipment.settlement.state).toBe('pending');
    expect((await Order.findById(o._id).lean()).statusIndex).toBe(9);

    ok(await request(app).post('/api/admin/courier/sync').set('Cookie', staffCookie));
    expect((await Shipment.findOne({ consignmentNumber: cn }).lean()).events).toHaveLength(3);

    mnp.tracking[cn].PaymentID = 'PAY-1'; mnp.tracking[cn].AmountPaid = 2450;
    ok(await request(app).post('/api/admin/courier/sync').set('Cookie', staffCookie));
    shipment = await Shipment.findOne({ consignmentNumber: cn }).lean();
    expect(shipment.settlement).toMatchObject({ state: 'settled', paymentId: 'PAY-1', amountPaid: 2450 });

    res = ok(await request(app).get(`/api/track/cn/${cn}`));
    expect(res.body.data.status).toBe('delivered');
    expect(JSON.stringify(res.body)).not.toMatch(/Ayesha Test|1234567|Model Town|2450|PAY-1|codAmount/);
    expect((await request(app).get('/api/track/cn/99999999999')).status).toBe(404);

    expect((await request(app).post('/api/track/order').send({ orderNumber: o.orderNumber, contact: 'wrong@fxh.test' })).status).toBe(404);
    res = ok(await request(app).post('/api/track/order').send({ orderNumber: o.orderNumber, contact: '+92 300 1234567' }));
    expect(res.body.data.shipment.consignmentNumber).toBe(cn);
  });

  test('void: only while just booked; order status and stock untouched', async () => {
    const o = await order();
    const draft = await draftOf(app, staffCookie, o._id);
    const booked = ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft }), 201).body.data;
    expect((await request(app).post(`/api/admin/courier/shipments/${booked.id}/void`).set('Cookie', staffCookie).send({ reason: 'Customer asked' })).status).toBe(400);
    const res = ok(await request(app).post(`/api/admin/courier/shipments/${booked.id}/void`).set('Cookie', staffCookie).send({ confirm: true, reason: 'Customer changed address' }));
    expect(res.body.data).toMatchObject({ bookingState: 'voided', status: 'cancelled' });
    const after = await Order.findById(o._id).lean();
    expect(after.statusIndex).toBe(1);
    expect(after.trackingNumber).toBe('');
    // Voiding twice is refused; the order can be booked again.
    expect((await request(app).post(`/api/admin/courier/shipments/${booked.id}/void`).set('Cookie', staffCookie).send({ confirm: true, reason: 'again' })).status).toBe(409);
    ok(await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: draft }), 201);
  });

  test('delivered shipments cannot be voided', async () => {
    const shipment = await Shipment.findOne({ status: 'delivered' }).lean();
    const res = await request(app).post(`/api/admin/courier/shipments/${shipment._id}/void`).set('Cookie', staffCookie).send({ confirm: true, reason: 'test' });
    expect(res.status).toBe(409);
  });

  test('customers see only their own orders', async () => {
    const mine = await User.create({ name: 'Buyer', email: 'buyer@fxh.test', password: 'hashed-not-used' });
    const other = await User.create({ name: 'Other', email: 'other@fxh.test', password: 'hashed-not-used' });
    const token = (user) => jwt.sign({ user: { id: String(user._id) } }, process.env.JWT_SECRET);
    // Guest orders are matched by email only after the account's email is verified.
    expect(ok(await request(app).get('/api/track/mine').set('x-auth-token', token(mine))).body.data).toHaveLength(0);
    await User.updateOne({ _id: mine._id }, { $set: { emailVerifiedAt: new Date() } });
    const res = ok(await request(app).get('/api/track/mine').set('x-auth-token', token(mine)));
    expect(res.body.data.length).toBeGreaterThan(0);
    expect(res.body.data.some((item) => item.shipment)).toBe(true);
    expect(ok(await request(app).get('/api/track/mine').set('x-auth-token', token(other))).body.data).toHaveLength(0);
    expect((await request(app).get('/api/track/mine')).status).toBe(401);
  });

  test('manual CN: attach without booking, public tracking only (MNP_ENABLED=false), remove again', async () => {
    const saved = process.env.MNP_ENABLED;
    process.env.MNP_ENABLED = 'false';
    try {
      const o = await order({ shippingCity: 'Lahore' });
      const cn = '18099900001';
      mnp.tracking[cn] = { CNTrackingDetail: [
        { TransactionTime: mnpTime(10), TrackingStatus: 'Booked', Location: 'Karachi', TrackingNarration: '' },
        { TransactionTime: mnpTime(5), TrackingStatus: 'In-Transit', Location: 'Karachi', TrackingNarration: '' },
      ] };
      const before = mnp.calls.length;
      // Confirmation and permission are required; booking stays impossible.
      expect((await request(app).post(`/api/admin/courier/orders/${o._id}/attach`).set('Cookie', staffCookie).send({ consignmentNumber: cn })).status).toBe(400);
      expect((await request(app).post(`/api/admin/courier/orders/${o._id}/attach`).set('Cookie', readerCookie).send({ confirm: true, consignmentNumber: cn })).status).toBe(403);
      expect((await request(app).post(`/api/admin/courier/orders/${o._id}/attach`).set('Cookie', staffCookie).send({ confirm: true, consignmentNumber: 'ab' })).status).toBe(400);
      expect((await request(app).post(`/api/admin/courier/orders/${o._id}/book`).set('Cookie', staffCookie).send({ confirm: true, booking: {} })).status).toBe(409);

      const res = ok(await request(app).post(`/api/admin/courier/orders/${o._id}/attach`).set('Cookie', staffCookie).send({ confirm: true, consignmentNumber: ` ${cn} ` }), 201);
      expect(res.body.data).toMatchObject({ consignmentNumber: cn, bookingMode: 'manual', bookingState: 'booked', status: 'in_transit' });
      const calls = mnp.calls.slice(before);
      expect(calls.every((call) => /^CNTracking/.test(call.path))).toBe(true);
      expect(calls.some((call) => /Booking|Bulk_Consignment/.test(call.path))).toBe(false);
      expect(JSON.stringify(calls)).not.toMatch(/fxh-test-pass|fxh_test_user/);

      // Duplicates: the same CN on another order, and a second CN on this order.
      const o2 = await order();
      expect((await request(app).post(`/api/admin/courier/orders/${o2._id}/attach`).set('Cookie', staffCookie).send({ confirm: true, consignmentNumber: cn })).status).toBe(409);
      expect((await request(app).post(`/api/admin/courier/orders/${o._id}/attach`).set('Cookie', staffCookie).send({ confirm: true, consignmentNumber: '18099900002' })).status).toBe(409);

      const linked = await Order.findById(o._id).lean();
      expect(linked.trackingNumber).toBe(cn);
      expect(linked.statusIndex).toBe(6);

      // Public tracking works for the attached CN and shows no private data.
      let pub = ok(await request(app).get(`/api/track/cn/${cn}`));
      expect(pub.body.data).toMatchObject({ consignmentNumber: cn, status: 'in_transit' });
      expect(JSON.stringify(pub.body)).not.toMatch(/Ayesha|1234567|Model Town|2500/);

      // Scheduled-style sync uses single CNTracking while the merchant API is off.
      mnp.tracking[cn].CNTrackingDetail.push({ TransactionTime: mnpTime(1), TrackingStatus: 'Delivered', Location: 'Lahore', TrackingNarration: '' });
      const sync = ok(await request(app).post('/api/admin/courier/sync').set('Cookie', staffCookie)).body.data;
      expect(sync.transport).toBe('single');
      const delivered = await Shipment.findOne({ consignmentNumber: cn }).lean();
      expect(delivered.status).toBe('delivered');
      expect(delivered.settlement.state).toBe('pending');

      // Void (an M&P call) is refused for a manual CN; removing it sends nothing.
      const shipmentId = String(delivered._id);
      expect((await request(app).post(`/api/admin/courier/shipments/${shipmentId}/void`).set('Cookie', staffCookie).send({ confirm: true, reason: 'test' })).status).toBe(409);
      const callsBefore = mnp.calls.length;
      ok(await request(app).post(`/api/admin/courier/shipments/${shipmentId}/detach`).set('Cookie', staffCookie).send({ confirm: true, reason: 'Typed the wrong number' }));
      expect(mnp.calls.length).toBe(callsBefore);
      expect((await request(app).get(`/api/track/cn/${cn}`)).status).toBe(404);
      expect((await Order.findById(o._id).lean()).trackingNumber).toBe('');
      // The CN can now be attached to the right order.
      ok(await request(app).post(`/api/admin/courier/orders/${o2._id}/attach`).set('Cookie', staffCookie).send({ confirm: true, consignmentNumber: cn }), 201);
    } finally {
      process.env.MNP_ENABLED = saved;
    }
  });

  test('admin lists, export and label', async () => {
    let res = ok(await request(app).get('/api/admin/courier/shipments?view=delivered').set('Cookie', readerCookie));
    expect(res.body.data.every((item) => item.status === 'delivered')).toBe(true);
    res = ok(await request(app).get('/api/admin/courier/overview').set('Cookie', readerCookie));
    expect(res.body.data.cod.settled.count).toBeGreaterThan(0);
    res = ok(await request(app).get('/api/admin/courier/shipments/export.csv').set('Cookie', readerCookie));
    expect(res.text).toContain('Order,CN');
    const booked = await Shipment.findOne({ bookingState: 'booked' }).lean();
    res = ok(await request(app).get(`/api/admin/courier/shipments/${booked._id}/label.pdf?size=thermal`).set('Cookie', readerCookie).buffer(true).parse((r, cb) => { const chunks = []; r.on('data', (c) => chunks.push(c)); r.on('end', () => cb(null, Buffer.concat(chunks))); }));
    expect(res.body.slice(0, 4).toString()).toBe('%PDF');
    expect((await request(app).get('/api/admin/courier/overview')).status).toBe(401);
  });
});
