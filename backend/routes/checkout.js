const express = require('express');
const { randomInt } = require('crypto');
const mongoose = require('mongoose');
const Product = require('../models/product');
const Order = require('../models/order');
const PaymentConfiguration = require('../models/paymentConfiguration');
const PaymentSubmission = require('../models/paymentSubmission');
const { enqueueAdminNotification } = require('../services/adminNotifications');
const auth = require('../middleware/auth');
const { sendTikTokEvent } = require('../services/tiktokEventsApi');
const { sendMetaEvent } = require('../services/metaConversionsApi');
const { enqueueOrderStockEvents, markOrderStockSyncFailed } = require('../services/stockManagerOutbox');
const { PaymentValidationError, publicMethod, validateProof, isMethodLive } = require('../services/manualPayments');
const emailEvents = require('../services/email/events');

const router = express.Router();

const STATUS_FLOW = Order.STATUS_FLOW || [];

const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function generateOrderNumber() {
  for (let attempt = 0; attempt < 6; attempt += 1) {
    const candidate = `FE-${randomInt(100000, 999999)}`;
    // eslint-disable-next-line no-await-in-loop
    const exists = await Order.exists({ orderNumber: candidate });
    if (!exists) {
      return candidate;
    }
  }
  return `FE-${Date.now()}`;
}

/**
 * Prices the requested lines from the database (never from client prices),
 * clamping numeric-stock items to what is available. Shared by the order
 * route and the payable-amount quote so both always agree.
 */
async function priceOrderLines(items) {
  if (!Array.isArray(items) || !items.length || items.length > 50) return { status: 400, error: 'Missing required fields' };
  const normalizedItems = [];
  for (const item of items) {
    const productId = item?.productId || item?.id;
    const quantity = Number.isInteger(item?.quantity) && item.quantity > 0 ? item.quantity : 1;

    if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
      return { status: 400, error: 'Invalid product reference in order payload.' };
    }

    normalizedItems.push({
      productId: String(productId),
      variantId: item?.variantId && mongoose.Types.ObjectId.isValid(item.variantId) ? String(item.variantId) : null,
      quantity,
    });
  }

  const mergedItems = new Map();
  normalizedItems.forEach(item => { const key = `${item.productId}:${item.variantId || 'default'}`; const current = mergedItems.get(key); mergedItems.set(key, { productId: item.productId, variantId: item.variantId, quantity: (current?.quantity || 0) + item.quantity }); });
  const requestedItems = [...mergedItems.values()];
  const productIds = [...new Set(requestedItems.map(item => item.productId))];
  const products = await Product.find({ _id: { $in: productIds }, status: { $ne: 'archived' } }).lean();

  if (products.length !== productIds.length) {
    return { status: 400, error: 'One or more products are no longer available.' };
  }

  const productMap = new Map(products.map(product => [String(product._id), product]));
  const quantityAdjustments = [];
  const fulfillableItems = requestedItems.map(item => {
    const product = productMap.get(item.productId);
    const availabilityMode = ['AVAILABILITY_BASED', 'AVAILABILITY'].includes(product?.inventoryMode);
    const availableToOrder = product?.availabilityStatus === 'AVAILABLE_TO_ORDER';
    const supplierBased = product?.inventoryMode === 'SUPPLIER_BASED' || availableToOrder;
    if (availabilityMode || supplierBased) return item;

    const available = Math.max(0, Number(product?.stock) || 0);
    const quantity = Math.min(item.quantity, available);
    if (quantity !== item.quantity) quantityAdjustments.push({ productId: item.productId, requested: item.quantity, fulfilled: quantity });
    return { ...item, quantity };
  });
  if (fulfillableItems.some(item => item.quantity < 1)) {
    return { status: 409, error: 'One or more products are out of stock.' };
  }

  const orderItems = fulfillableItems.map(item => {
    const product = productMap.get(item.productId);
    const variant = item.variantId ? product?.variants?.find(entry => String(entry._id) === String(item.variantId)) : null;
    return {
      productId: product._id,
      variantId: variant?._id || null,
      variantOptions: variant?.options || null,
      name: product.name,
      sku: variant?.sku || product.sku || '',
      price: variant?.price ?? product.price,
      quantity: item.quantity,
      image: variant?.images?.[0] || product.image,
    };
  });

  const orderTotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return { productMap, quantityAdjustments, fulfillableItems, orderItems, orderTotal };
}

/**
 * @swagger
 * /api/checkout/create-order:
 *   post:
 *     summary: Create a new order
 *     description: Creates a new order with the provided details such as items, customer information, and payment details.
 *     tags:
 *       - Orders
 *     requestBody:
 *       required: true
 *       content:
 *         application/json:
 *           schema:
 *             type: object
 *             properties:
 *               items:
 *                 type: array
 *                 items:
 *                   type: object
 *                   properties:
 *                     productId:
 *                       type: string
 *                       description: The unique identifier of the product.
 *                     quantity:
 *                       type: integer
 *                       description: The number of items for this product.
 *               name:
 *                 type: string
 *                 description: Customer's name.
 *               email:
 *                 type: string
 *                 description: Customer's email address.
 *               shippingAddress:
 *                 type: string
 *                 description: Customer's shipping address.
 *               cardNumber:
 *                 type: string
 *                 description: Customer's card number.
 *               cardName:
 *                 type: string
 *                 description: Name on the customer's card.
 *               expiry:
 *                 type: string
 *                 description: Card expiry date in MM/YY format.
 *               cvc:
 *                 type: string
 *                 description: Card CVC.
 *     responses:
 *       201:
 *         description: Order created successfully
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 message:
 *                   type: string
 *                 orderNumber:
 *                   type: string
 *                   example: FE-482913
 *                 estimatedDelivery:
 *                   type: string
 *                   format: date-time
 *                 statusHistory:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/OrderStatus'
 *                 statusFlow:
 *                   type: array
 *                   items:
 *                     $ref: '#/components/schemas/OrderStatus'
 *                 items:
 *                   type: array
 *                   items:
 *                     type: object
 *                     properties:
 *                       productId:
 *                         type: string
 *                       name:
 *                         type: string
 *                       price:
 *                         type: number
 *                       quantity:
 *                         type: integer
 *                 total:
 *                   type: number
 *                   format: float
 *       400:
 *         description: Bad request - Missing or invalid fields
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                   description: Description of the error.
 *       500:
 *         description: Internal server error
 *         content:
 *           application/json:
 *             schema:
 *               type: object
 *               properties:
 *                 error:
 *                   type: string
 *                   description: Description of the server error.
 */
router.post('/create-order', auth, async (req, res) => {
  try {
    const { items, name, email, phone, shippingAddress } = req.body;
    const paymentMethod = req.body?.paymentMethod;
    const idempotencyKey = String(req.body?.idempotencyKey || req.get('Idempotency-Key') || '').trim();

    if (!Array.isArray(items) || !items.length || !name || !email || !phone || !shippingAddress || !['automatic', 'manual', 'cod'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const trimmedEmail = String(email).trim();
    const trimmedPhone = String(phone).trim();
    const trimmedName = String(name).trim();
    const trimmedAddress = String(shippingAddress).trim();

    if (!trimmedName || !trimmedPhone || !trimmedAddress) {
      return res.status(400).json({ error: 'Name, phone number and shipping address are required.' });
    }

    if (idempotencyKey.length > 120) return res.status(400).json({ error: 'Invalid checkout idempotency key.' });
    if (idempotencyKey) {
      const previous = await Order.findOne({ idempotencyKey }).lean();
      if (previous) return res.status(200).json({ message: 'Order already created.', orderNumber: previous.orderNumber, paymentStatus: previous.paymentStatus, paymentLifecycle: previous.paymentLifecycle, availabilityStatus: previous.availabilityStatus, items: previous.items, total: previous.total, statusHistory: previous.statusHistory, statusFlow: STATUS_FLOW, idempotent: true });
    }

    if (!emailRegex.test(trimmedEmail)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    const config = await PaymentConfiguration.findOne({ key: 'v1' }).lean();
    const enabled = paymentMethod === 'automatic' ? config?.automaticEnabled : paymentMethod === 'cod' ? config?.codEnabled : config?.manualEnabled;
    const method = paymentMethod === 'manual' ? (config?.manualMethods || []).find(item => item.key === req.body?.methodKey && isMethodLive(item)) : null;
    if (!enabled || (paymentMethod === 'manual' && !method)) return res.status(400).json({ error: 'Selected payment type is currently unavailable.' });
    // The admin on/off ordering switch no longer blocks checkout.
    if (paymentMethod === 'automatic') return res.status(400).json({ error: 'Automatic payment is not operational yet.' });
    if (paymentMethod === 'manual' && (!req.body?.paymentValues || !req.body?.paymentEvidence)) return res.status(400).json({ error: 'Manual payment details are required.' });
    // Manual proof is validated on the server (fields, transaction reference,
    // real file type and size) before any stock is reserved.
    let proof = null;
    if (paymentMethod === 'manual') {
      try {
        proof = validateProof(method, req.body.paymentValues, req.body.paymentEvidence);
      } catch (validationError) {
        if (validationError instanceof PaymentValidationError) return res.status(400).json({ error: validationError.message });
        throw validationError;
      }
      if (proof.fingerprint && await PaymentSubmission.exists({ activeReference: proof.fingerprint })) return res.status(409).json({ error: 'This transaction reference has already been submitted.', code: 'duplicate_reference' });
    }

    const priced = await priceOrderLines(items);
    if (priced.error) return res.status(priced.status).json({ error: priced.error });
    const { productMap, quantityAdjustments, fulfillableItems, orderItems, orderTotal } = priced;

    // Reserve inventory using an atomic conditional update. Roll back any
    // earlier reservations if a later line cannot be fulfilled.
    const reserved = [];
    const stockAfterSale = [];
    try {
      for (const item of fulfillableItems) {
        const candidate = await Product.findById(item.productId).select('stock status inventoryMode availabilityStatus');
        const availabilityMode = ['AVAILABILITY_BASED', 'AVAILABILITY'].includes(candidate?.inventoryMode) || candidate?.availabilityStatus === 'AVAILABLE_TO_ORDER';
        // Supplier-based catalog items are available to order without a local
        // numeric stock reservation. Numeric inventory modes still require an
        // atomic stock check and decrement below.
        const supplierBased = candidate?.inventoryMode === 'SUPPLIER_BASED' || candidate?.availabilityStatus === 'AVAILABLE_TO_ORDER';
        const availabilityConfirmed = ['IN_STOCK', 'AVAILABLE_TO_ORDER'].includes(candidate?.availabilityStatus);
        const updated = candidate && candidate.status !== 'archived' && (supplierBased || (availabilityMode && availabilityConfirmed) || (!availabilityMode && candidate.stock >= item.quantity))
          ? (availabilityMode ? candidate : await Product.findOneAndUpdate({ _id: item.productId, stock: { $gte: item.quantity }, status: { $ne: 'archived' } }, { $inc: { stock: -item.quantity }, $set: { updatedAt: new Date() } }, { new: true }))
          : null;
        if (!updated) throw new Error('INSUFFICIENT_STOCK');
        if (!availabilityMode && !supplierBased) stockAfterSale.push(updated);
        if (!availabilityMode && !supplierBased && Number(updated.stock) === 0) {
          await Product.updateOne({ _id: updated._id, stock: 0 }, { $set: { availabilityStatus: 'OUT_OF_STOCK', updatedAt: new Date() } });
        } else if (!availabilityMode && !supplierBased && Number(updated.stock) > 0) {
          await Product.updateOne({ _id: updated._id, stock: { $gt: 0 } }, { $set: { availabilityStatus: 'IN_STOCK', updatedAt: new Date() } });
        }
        reserved.push({ ...item, availabilityMode });
      }
    } catch (reservationError) {
      await Promise.all(reserved.filter(item => !item.availabilityMode).map(item => Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } })));
      return res.status(409).json({ error: reservationError.message === 'INSUFFICIENT_STOCK' ? 'One or more products do not have enough stock.' : 'Unable to reserve inventory.' });
    }

    const orderNumber = await generateOrderNumber();
    const orderId = new mongoose.Types.ObjectId();
    let paymentSubmission = null;
    if (paymentMethod === 'manual') {
      // Created before the order so a duplicate transaction reference (unique
      // index) is caught while the stock reservation can still be released.
      try {
        paymentSubmission = await PaymentSubmission.create({ orderId, orderNumber, email: trimmedEmail.toLowerCase(), methodKey: method.key, amount: orderTotal, currency: 'PKR', state: 'PENDING_VERIFICATION', methodSnapshot: publicMethod(method), values: proof.values, evidence: proof.evidence, referenceFingerprint: proof.fingerprint, activeReference: proof.fingerprint, attempt: 1, history: [{ action: 'submitted', actor: 'customer' }] });
      } catch (submissionError) {
        await Promise.all(reserved.filter(item => !item.availabilityMode).map(item => Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } })));
        if (submissionError?.code === 11000) return res.status(409).json({ error: 'This transaction reference has already been submitted.', code: 'duplicate_reference' });
        throw submissionError;
      }
    }
    const order = new Order({
      _id: orderId,
      orderNumber,
      userId: mongoose.Types.ObjectId.isValid(req.user?.id) ? req.user.id : null,
      paymentSubmissionId: paymentSubmission?._id || null,
      idempotencyKey: idempotencyKey || undefined,
      email: trimmedEmail.toLowerCase(),
      name: trimmedName,
      phone: trimmedPhone,
      shippingAddress: trimmedAddress,
      items: orderItems,
      total: orderTotal,
      currency: 'PKR',
      paymentMethod,
      paymentStatus: 'pending',
      paymentLifecycle: 'PENDING_PAYMENT_VERIFICATION',
      availabilityStatus: orderItems.some(item => productMap.get(String(item.productId))?.inventoryMode === 'AVAILABILITY_BASED') ? 'PENDING_CONFIRMATION' : 'CONFIRMED',
      marketingConsent: req.body?.marketingConsent === true,
    });

    order.ensureInitialStatus();

    try {
      await order.save();
      try { await enqueueOrderStockEvents(order); } catch (eventError) { await markOrderStockSyncFailed(order, eventError); console.error('Stock Manager order outbox deferred:', eventError.message); }
    } catch (saveError) {
      await Promise.all(reserved.filter(item => !item.availabilityMode).map(item => Product.updateOne({ _id: item.productId }, { $inc: { stock: item.quantity } })));
      if (paymentSubmission) await PaymentSubmission.deleteOne({ _id: paymentSubmission._id }).catch(() => {});
      if (saveError?.code === 11000 && idempotencyKey) {
        const previous = await Order.findOne({ idempotencyKey }).lean();
        if (previous) return res.status(200).json({ message: 'Order already created.', orderNumber: previous.orderNumber, paymentStatus: previous.paymentStatus, paymentLifecycle: previous.paymentLifecycle, availabilityStatus: previous.availabilityStatus, items: previous.items, total: previous.total, statusHistory: previous.statusHistory, statusFlow: STATUS_FLOW, idempotent: true });
      }
      throw saveError;
    }


    void enqueueAdminNotification({
      type: 'new_order',
      title: 'New FASTXHORIZON Order!',
      body: `Order #${orderNumber} received — PKR ${orderTotal.toLocaleString('en-PK')}`,
      orderId: order._id,
      data: { orderId: String(order._id), orderNumber },
      dedupeKey: `order:${orderNumber}:created`,
    }).catch((error) => console.error('New-order notification enqueue failed:', error.message));

    // Customer + management emails are recorded after the order is saved and
    // sent by the background worker; they can never fail the order.
    void emailEvents.orderPlaced(order.toObject(), { methodName: method?.name || '' });
    for (const product of stockAfterSale) void emailEvents.stockLevelChanged(product.toObject ? product.toObject() : product);

    void sendTikTokEvent({
      eventName: 'PlaceAnOrder',
      eventId: `order:${orderNumber}`,
      properties: { contents: orderItems.map(item => ({ content_id: String(item.productId), content_type: 'product', content_name: item.name, quantity: item.quantity })), value: orderTotal, currency: 'PKR' },
    }).catch(() => {});

    void sendMetaEvent({
      eventName: 'OrderPlaced',
      eventId: `order:${orderNumber}`,
      consent: order.marketingConsent,
      userData: { email: order.email },
      customData: { content_ids: orderItems.map(item => String(item.productId)), contents: orderItems.map(item => ({ content_id: String(item.productId), content_name: item.name, quantity: item.quantity })), value: orderTotal, order_id: orderNumber },
    }).catch(() => {});

    await new Promise(resolve => setTimeout(resolve, 1200));

    res.status(201).json({
      message: 'Order created successfully!',
      orderNumber,
      paymentStatus: order.paymentStatus,
      paymentLifecycle: order.paymentLifecycle,
      availabilityStatus: order.availabilityStatus,
      paymentSubmissionState: paymentSubmission?.state || null,
      quantityAdjustments,
      statusHistory: order.statusHistory,
      statusFlow: STATUS_FLOW,
      items: orderItems,
      total: orderTotal,
    });
  } catch (error) {
    console.error('Error creating order:', error);
    res.status(500).json({ error: 'Failed to create order' });
  }
});

/** Server-calculated payable amount for the current cart (read-only). */
router.post('/quote', async (req, res) => {
  try {
    const priced = await priceOrderLines(req.body?.items);
    if (priced.error) return res.status(priced.status).json({ error: priced.error });
    return res.json({ data: { total: priced.orderTotal, currency: 'PKR', items: priced.orderItems.map(item => ({ productId: String(item.productId), variantId: item.variantId ? String(item.variantId) : null, name: item.name, price: item.price, quantity: item.quantity })), quantityAdjustments: priced.quantityAdjustments } });
  } catch (error) {
    console.error('Error quoting order:', error);
    return res.status(500).json({ error: 'Unable to calculate the order amount.' });
  }
});

module.exports = router;
