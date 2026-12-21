const express = require('express');
const mongoose = require('mongoose');
const Order = require('../models/order');
const User = require('../models/user');
const Shipment = require('../models/shipment');
const auth = require('../middleware/auth');
const { customerOrderFilter } = require('../services/customerOrders');
const sharedRateLimit = require('../services/sharedRateLimit');
const tracking = require('../services/courier/tracking');
const cities = require('../services/courier/cities');
const { orderStatusKey } = require('../services/email/events');

/**
 * Public shipment tracking (/api/track). Only FASTXHORIZON consignments
 * (those in our Shipment collection) can be looked up; unknown numbers all
 * get the same answer. Responses never contain names, phone numbers,
 * addresses, COD amounts or payment data. Rate limited per IP.
 */
const router = express.Router();
// Shared across server instances (MongoDB counters, per-process fallback).
const limited = (key, max, windowMs) => sharedRateLimit.limited(`track:${key}`, max, windowMs);

const noStore = (res) => { res.set('Cache-Control', 'no-store'); res.set('X-Robots-Tag', 'noindex'); };
const tooMany = (res) => res.status(429).json({ code: 'rate_limited', message: 'Too many tracking requests. Please wait a few minutes and try again.' });
const ORDER_STATUS_LABELS = { cancelled: 'Cancelled', pending: 'Order placed', processing: 'Processing', shipped: 'Dispatched', delivered: 'Delivered' };

function trackableShipment(orderId) {
  return Shipment.findOne({ orderId, bookingState: 'booked', consignmentNumber: { $exists: true } }).sort({ bookedAt: -1 });
}

/** GET /api/track/cn/:cn — track by M&P consignment number. */
router.get('/cn/:cn', async (req, res, next) => {
  try {
    noStore(res);
    if (await limited(`cn:${req.ip}`, 40, 15 * 60 * 1000)) return tooMany(res);
    const cn = String(req.params.cn || '').trim();
    const notFound = () => res.status(404).json({ code: 'not_found', message: 'We could not find a FASTXHORIZON shipment with this tracking number. Check the number and try again.' });
    if (!/^[0-9A-Za-z]{6,30}$/.test(cn)) return notFound();
    // Failed lookups count extra so guessing numbers is slow.
    let shipment = await Shipment.findOne({ consignmentNumber: cn, bookingState: { $in: ['booked', 'voided'] } });
    if (!shipment) return (await limited(`cn-miss:${req.ip}`, 15, 15 * 60 * 1000)) ? tooMany(res) : notFound();
    shipment = await tracking.refreshForPublic(shipment);
    return res.json({ data: tracking.publicShipmentView(shipment) });
  } catch (error) { return next(error); }
});

/**
 * POST /api/track/order — order number plus the email address or phone
 * number used at checkout. The same message is returned for a wrong number
 * and a wrong contact detail.
 */
router.post('/order', async (req, res, next) => {
  try {
    noStore(res);
    if (await limited(`order:${req.ip}`, 15, 15 * 60 * 1000)) return tooMany(res);
    const orderNumber = String(req.body?.orderNumber || '').trim().toUpperCase();
    const contact = String(req.body?.contact || '').trim().toLowerCase().slice(0, 120);
    const mismatch = () => res.status(404).json({ code: 'not_found', message: 'The order number and email or phone number do not match our records.' });
    if (!/^FE-[0-9]{6,14}$/.test(orderNumber) || contact.length < 5) return mismatch();
    const order = await Order.findOne({ orderNumber }).select('orderNumber email phone statusIndex createdAt marketplace').lean();
    if (!order) return mismatch();
    const digits = (value) => String(value || '').replace(/\D/g, '').slice(-10);
    const emailOk = contact.includes('@') && String(order.email || '').toLowerCase() === contact;
    const phoneOk = !contact.includes('@') && digits(contact).length === 10 && digits(contact) === digits(order.phone);
    if (!emailOk && !phoneOk) return mismatch();
    const statusKey = orderStatusKey(order);
    let shipment = await trackableShipment(order._id);
    if (shipment) shipment = await tracking.refreshForPublic(shipment);
    return res.json({
      data: {
        orderNumber: order.orderNumber,
        placedAt: order.createdAt,
        orderStatus: statusKey,
        orderStatusLabel: ORDER_STATUS_LABELS[statusKey],
        shipment: shipment ? tracking.publicShipmentView(shipment) : null,
      },
    });
  } catch (error) { return next(error); }
});

/** GET /api/track/cities?q= — M&P delivery cities for the checkout field. Empty list when not synced. */
router.get('/cities', async (req, res, next) => {
  try {
    if (await limited(`cities:${req.ip}`, 300, 15 * 60 * 1000)) return tooMany(res);
    res.set('Cache-Control', 'public, max-age=600');
    const list = await cities.searchCities(String(req.query.q || '').slice(0, 40), 20);
    return res.json({ data: list.map((city) => city.name) });
  } catch (error) { return next(error); }
});

/** GET /api/track/mine — the signed-in customer's orders with shipment summaries. */
router.get('/mine', auth, async (req, res, next) => {
  try {
    noStore(res);
    const user = mongoose.isValidObjectId(req.user?.id) ? await User.findById(req.user.id).select('email emailVerifiedAt').lean() : null;
    if (!user) return res.status(401).json({ code: 'unauthorized', message: 'Please sign in again.' });
    const filter = customerOrderFilter(user, req.user.id);
    const orders = await Order.find(filter).sort({ createdAt: -1 }).limit(30).select('orderNumber total walletAmount marketplace currency createdAt statusIndex paymentMethod paymentStatus items.name items.quantity courierName trackingNumber').lean();
    const shipments = await Shipment.find({ orderId: { $in: orders.map((order) => order._id) }, bookingState: 'booked' }).sort({ bookedAt: -1 }).lean();
    const byOrder = new Map();
    for (const shipment of shipments) if (!byOrder.has(String(shipment.orderId))) byOrder.set(String(shipment.orderId), shipment);
    return res.json({
      data: orders.map((order) => {
        const shipment = byOrder.get(String(order._id));
        const statusKey = orderStatusKey(order);
        return {
          orderNumber: order.orderNumber,
          placedAt: order.createdAt,
          total: order.total + (order.walletAmount || 0), // what the order cost, wallet part included
          currency: order.currency || 'PKR',
          marketplace: order.marketplace === true,
          status: statusKey,
          statusLabel: ORDER_STATUS_LABELS[statusKey],
          paymentMethod: order.paymentMethod,
          itemCount: (order.items || []).reduce((sum, item) => sum + (item.quantity || 0), 0),
          itemNames: (order.items || []).slice(0, 3).map((item) => item.name),
          shipment: shipment ? tracking.publicShipmentView(shipment) : null,
          // A courier/tracking number staff entered by hand (not booked through M&P here).
          manualTracking: !shipment && order.trackingNumber ? { courierName: order.courierName || '', trackingNumber: order.trackingNumber } : null,
        };
      }),
    });
  } catch (error) { return next(error); }
});

module.exports = router;
