const { orderBreakdown } = require('../utils/orderCharges');
const express = require('express');
const Order = require('../models/order');
const { validLinkSignature } = require('../services/email/secureVars');
const { FULFILLMENT_EVENTS, orderStatusKey, emailImageUrl } = require('../services/email/events');
const { PAYMENT_STATUS_LABELS } = require('../services/email/templates/catalog');

const router = express.Router();
const sharedRateLimit = require('../services/sharedRateLimit');

const STATUS_LABELS = { cancelled: 'Cancelled', pending: 'Order placed', processing: 'Processing', shipped: 'Dispatched', delivered: 'Delivered' };
const AVAILABILITY_LABELS = { PENDING_CONFIRMATION: 'Waiting for supplier confirmation', CONFIRMED: 'Confirmed', UNAVAILABLE: 'Unavailable' };

// Shared across server instances (MongoDB counters, per-process fallback).
const limited = (key, max = 30, windowMs = 15 * 60 * 1000) => sharedRateLimit.limited(`orders:${key}`, max, windowMs);

/**
 * @swagger
 * /api/orders/track:
 *   get:
 *     summary: Order status from the signed link in order emails
 *     description: Requires the order number and the signature from the email link. Returns status, items and tracking only; never the address, phone or payment proof.
 *     tags: [Orders]
 *     parameters:
 *       - in: query
 *         name: n
 *         required: true
 *         schema: { type: string }
 *       - in: query
 *         name: t
 *         required: true
 *         schema: { type: string }
 *     responses:
 *       200: { description: Order status }
 *       404: { description: Link invalid or order not found }
 */
router.get('/track', async (req, res, next) => {
  try {
    const orderNumber = String(req.query.n || '').trim().slice(0, 40);
    const signature = String(req.query.t || '').trim();
    if (await limited(`track:${req.ip}`)) return res.status(429).json({ code: 'rate_limited', message: 'Too many requests. Please try again later.' });
    const notFound = () => res.status(404).json({ code: 'not_found', message: 'This order link is invalid. Open the link from your order email, or sign in to see your orders.' });
    if (!/^[A-Za-z0-9-]{3,40}$/.test(orderNumber) || !/^[a-f0-9]{40}$/.test(signature)) return notFound();
    const order = await Order.findOne({ orderNumber })
      .select('orderNumber createdAt items subtotal shippingFee taxAmount walletAmount total currency paymentMethod paymentStatus availabilityStatus statusIndex statusHistory courierName trackingNumber trackingUrl fulfillmentEvents estimatedDelivery')
      .lean();
    if (!order || !validLinkSignature('order-view', String(order._id), signature)) return notFound();
    res.set('Cache-Control', 'no-store');
    res.set('X-Robots-Tag', 'noindex');
    const statusKey = orderStatusKey(order);
    const Shipment = require('../models/shipment');
    const { publicShipmentView } = require('../services/courier/tracking');
    const shipment = await Shipment.findOne({ orderId: order._id, bookingState: 'booked', consignmentNumber: { $exists: true } }).sort({ bookedAt: -1 }).lean();
    return res.json({
      data: {
        orderNumber: order.orderNumber,
        placedAt: order.createdAt,
        status: statusKey,
        statusLabel: STATUS_LABELS[statusKey],
        statusIndex: order.statusIndex,
        paymentMethod: order.paymentMethod,
        paymentStatusLabel: PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus,
        availabilityLabel: AVAILABILITY_LABELS[order.availabilityStatus] || '',
        items: (order.items || []).map((item) => ({ name: item.name, sku: item.sku || '', quantity: item.quantity, price: item.price, lineTotal: item.price * item.quantity, imageUrl: emailImageUrl(item.image) })),
        ...orderBreakdown(order),
        currency: order.currency || 'PKR',
        courierName: order.courierName || '',
        trackingNumber: order.trackingNumber || '',
        trackingUrl: /^https:\/\//i.test(order.trackingUrl || '') ? order.trackingUrl : '',
        estimatedDelivery: order.estimatedDelivery || null,
        // M&P shipment booked from Courier Management (sanitised, no customer data).
        shipment: shipment ? publicShipmentView(shipment) : null,
        // Staff notes are internal: only the step and its time are shown.
        timeline: [
          ...(order.statusHistory || []).map((entry) => ({ label: entry.label, at: entry.enteredAt })),
          ...(order.fulfillmentEvents || []).filter((event) => FULFILLMENT_EVENTS[event.code]).map((event) => ({ label: FULFILLMENT_EVENTS[event.code].label, at: event.at })),
        ].sort((a, b) => new Date(a.at) - new Date(b.at)),
      },
    });
  } catch (error) { return next(error); }
});

module.exports = router;
