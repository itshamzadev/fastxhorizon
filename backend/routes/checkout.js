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
const marketplaceOrders = require('../services/marketplace/orders');
const customDesigns = require('../services/customDesigns');
const stockReservation = require('../services/stockReservation');
const wallet = require('../services/wallet');
const { chargesFor, orderBreakdown } = require('../utils/orderCharges');
const { PUBLIC_MERCHANT_CONDITION } = require('../services/marketplace/visibility');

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
async function priceOrderLines(items, { withDesigns = false } = {}) {
  if (!Array.isArray(items) || !items.length || items.length > 50) return { status: 400, error: 'Missing required fields' };
  const normalizedItems = [];
  for (const item of items) {
    const productId = item?.productId || item?.id;
    const quantity = Number.isInteger(item?.quantity) && item.quantity > 0 ? item.quantity : 1;

    if (!productId || !mongoose.Types.ObjectId.isValid(productId)) {
      return { status: 400, error: 'Invalid product reference in order payload.' };
    }

    let design = null;
    if (withDesigns) {
      try { design = customDesigns.normalizeLineDesign(item?.customDesign); } catch (designError) { return { status: designError.status || 400, error: designError.message }; }
    }

    normalizedItems.push({
      productId: String(productId),
      variantId: item?.variantId && mongoose.Types.ObjectId.isValid(item.variantId) ? String(item.variantId) : null,
      quantity,
      design,
    });
  }

  // Lines with different customer artwork stay separate order lines.
  const mergedItems = new Map();
  normalizedItems.forEach(item => { const key = `${item.productId}:${item.variantId || 'default'}:${item.design ? item.design.token || item.design.method : 'none'}`; const current = mergedItems.get(key); mergedItems.set(key, { productId: item.productId, variantId: item.variantId, design: item.design, quantity: (current?.quantity || 0) + item.quantity }); });
  const requestedItems = [...mergedItems.values()];
  const productIds = [...new Set(requestedItems.map(item => item.productId))];
  const products = await Product.find({ _id: { $in: productIds }, status: 'active', price: { $gt: 0 }, ...PUBLIC_MERCHANT_CONDITION }).lean();

  if (products.length !== productIds.length) {
    return { status: 400, error: 'One or more products are no longer available.' };
  }

  const productMap = new Map(products.map(product => [String(product._id), product]));

  // Customer artwork: required for customizable products, dropped elsewhere.
  let uploads = new Map();
  if (withDesigns) {
    for (const item of requestedItems) {
      const settings = productMap.get(item.productId)?.customDesign;
      if (!settings?.enabled) { item.design = null; continue; }
      if (!item.design) return { status: 400, error: `Please add your design for ${productMap.get(item.productId).name}.`, code: 'design_required' };
      if (item.design.method === 'whatsapp' && settings.allowWhatsApp === false) return { status: 400, error: `Please upload your design for ${productMap.get(item.productId).name}.`, code: 'design_upload_required' };
    }
    try {
      uploads = await customDesigns.loadUploads(requestedItems.filter(item => item.design?.method === 'upload').map(item => item.design.token));
    } catch (designError) {
      if (designError instanceof customDesigns.CustomDesignError) return { status: designError.status, error: designError.message, code: designError.code };
      throw designError;
    }
  }

  // An option that was removed or switched off must not quietly turn into the
  // base product at another price. With one option the line stays sellable.
  for (const item of requestedItems) {
    if (!item.variantId) continue;
    const product = productMap.get(item.productId);
    const options = stockReservation.enabledVariants(product);
    if (options.some(variant => String(variant._id) === item.variantId)) continue;
    if (options.length > 1) return { status: 409, error: `The option you chose for ${product.name} is no longer available. Please remove it from your bag and choose again.`, code: 'option_unavailable' };
    item.variantId = options[0] ? String(options[0]._id) : null;
  }

  const quantityAdjustments = [];
  const fulfillableItems = requestedItems.map(item => {
    const product = productMap.get(item.productId);
    const quantity = Math.min(item.quantity, stockReservation.availableQuantity(product, item.variantId));
    if (quantity !== item.quantity) quantityAdjustments.push({ productId: item.productId, requested: item.quantity, fulfilled: quantity });
    return { ...item, quantity };
  });
  const soldOut = fulfillableItems.filter(item => item.quantity < 1).map(item => productMap.get(item.productId).name);
  if (soldOut.length) {
    return { status: 409, error: `Sold out: ${[...new Set(soldOut)].join(', ')}. Please remove it from your bag to continue.`, code: 'out_of_stock' };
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
      ...(item.design ? { customDesign: customDesigns.lineSnapshot(item.design, uploads.get(item.design.token)) } : {}),
    };
  });

  const subtotal = orderItems.reduce((sum, item) => sum + item.price * item.quantity, 0);
  return { productMap, quantityAdjustments, fulfillableItems, orderItems, subtotal };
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
/** Orders need a customer account; the storefront offers sign-up and sign-in on the checkout page. */
function requireCustomer(req, res, next) {
  if (req.header('x-auth-token')) return auth(req, res, next);
  return res.status(401).json({ error: 'Please sign in or create an account to place your order.', code: 'sign_in_required' });
}

router.post('/create-order', requireCustomer, async (req, res) => {
  try {
    const { items, name, email, phone, shippingAddress } = req.body;
    const paymentMethod = req.body?.paymentMethod;
    const idempotencyKey = String(req.body?.idempotencyKey || req.get('Idempotency-Key') || '').trim();

    if (!Array.isArray(items) || !items.length || !name || !email || !phone || !shippingAddress || !['automatic', 'manual', 'cod', 'wallet'].includes(paymentMethod)) {
      return res.status(400).json({ error: 'Missing required fields' });
    }

    const trimmedEmail = String(email).trim();
    const trimmedPhone = String(phone).trim();
    const trimmedName = String(name).trim();
    const trimmedAddress = String(shippingAddress).trim();
    // Optional delivery city (from the M&P city list when synced). Free text
    // is accepted so checkout never depends on the courier API.
    const shippingCity = String(req.body?.shippingCity || '').replace(/[^\p{L}\p{N} .,'()-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 60);

    if (!trimmedName || !trimmedPhone || !trimmedAddress) {
      return res.status(400).json({ error: 'Name, phone number and shipping address are required.' });
    }

    if (idempotencyKey.length > 120) return res.status(400).json({ error: 'Invalid checkout idempotency key.' });
    if (idempotencyKey) {
      const previous = await Order.findOne({ idempotencyKey }).lean();
      if (previous) return res.status(200).json({ message: 'Order already created.', orderNumber: previous.orderNumber, paymentStatus: previous.paymentStatus, paymentLifecycle: previous.paymentLifecycle, availabilityStatus: previous.availabilityStatus, items: previous.items, ...orderBreakdown(previous), statusHistory: previous.statusHistory, statusFlow: STATUS_FLOW, idempotent: true });
    }

    if (!emailRegex.test(trimmedEmail)) {
      return res.status(400).json({ error: 'Invalid email format' });
    }

    const config = await PaymentConfiguration.findOne({ key: 'v1' }).lean();
    const enabled = paymentMethod === 'wallet' ? true : paymentMethod === 'automatic' ? config?.automaticEnabled : paymentMethod === 'cod' ? config?.codEnabled : config?.manualEnabled;
    const method = paymentMethod === 'manual' ? (config?.manualMethods || []).find(item => item.key === req.body?.methodKey && isMethodLive(item)) : null;
    if (!enabled || (paymentMethod === 'manual' && !method)) return res.status(400).json({ error: 'Selected payment type is currently unavailable.' });
    // The admin on/off ordering switch no longer blocks checkout.
    if (paymentMethod === 'automatic') return res.status(400).json({ error: 'Automatic payment is not operational yet.' });
    // The transaction ID and sender name are required; the receipt is optional.
    if (paymentMethod === 'manual' && !req.body?.paymentValues) return res.status(400).json({ error: 'Enter the transaction ID and the sender account name.' });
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

    const priced = await priceOrderLines(items, { withDesigns: true });
    if (priced.error) return res.status(priced.status).json({ error: priced.error, ...(priced.code ? { code: priced.code } : {}) });
    const { productMap, quantityAdjustments, fulfillableItems } = priced;
    const { subtotal, shipping, tax, total: fullTotal } = chargesFor(priced.subtotal, paymentMethod);
    // Wallet money is taken first; `orderTotal` is what the customer still pays.
    const walletAmount = req.body?.useWallet === true || paymentMethod === 'wallet' ? Math.min(await wallet.balanceOf(req.user.id), fullTotal) : 0;
    const orderTotal = fullTotal - walletAmount;
    const expected = req.body?.walletAmount;
    if ((paymentMethod === 'wallet') !== (orderTotal === 0) || (walletAmount && expected !== undefined && Number(expected) !== walletAmount)) return res.status(409).json({ error: 'Your wallet balance has changed. Please choose how to pay again.', code: 'wallet_changed' });

    // Marketplace: every third-party line must be sellable now (feature flags,
    // seller active, product published). Official-only carts pass unchanged.
    let cart;
    try {
      cart = await marketplaceOrders.loadCartMerchants(productMap, { paymentMethod });
    } catch (marketplaceError) {
      if (marketplaceError instanceof marketplaceOrders.MarketplaceOrderError) return res.status(marketplaceError.status).json({ error: marketplaceError.message, code: marketplaceError.code });
      throw marketplaceError;
    }
    // Merchant + commission snapshot per line (0 % for the Official Store).
    const orderItems = await marketplaceOrders.snapshotLines(priced.orderItems, productMap, cart);

    // Reserve inventory using an atomic conditional update. Roll back any
    // earlier reservations if a later line cannot be fulfilled.
    const reserved = [];
    const stockAfterSale = [];
    const releaseReserved = () => Promise.all(reserved.filter(item => item.tracked).map(item => stockReservation.releaseLine(item)));
    try {
      for (const item of fulfillableItems) {
        // eslint-disable-next-line no-await-in-loop
        const taken = await stockReservation.reserveLine(item);
        if (!taken) throw new Error('INSUFFICIENT_STOCK');
        if (taken.tracked) stockAfterSale.push(taken.product);
        reserved.push({ ...item, tracked: taken.tracked, variantTracked: taken.variantTracked });
      }
    } catch (reservationError) {
      await releaseReserved();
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
        await releaseReserved();
        if (submissionError?.code === 11000) return res.status(409).json({ error: 'This transaction reference has already been submitted.', code: 'duplicate_reference' });
        throw submissionError;
      }
    }
    if (walletAmount) {
      try {
        await wallet.spend(req.user.id, walletAmount, { _id: orderId, orderNumber });
      } catch (walletError) {
        await releaseReserved();
        if (paymentSubmission) await PaymentSubmission.deleteOne({ _id: paymentSubmission._id }).catch(() => {});
        if (walletError instanceof wallet.WalletError) return res.status(409).json({ error: 'Your wallet balance has changed. Please choose how to pay again.', code: 'wallet_changed' });
        throw walletError;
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
      ...(shippingCity ? { shippingCity } : {}),
      items: orderItems,
      subtotal,
      shippingFee: shipping,
      taxAmount: tax,
      ...(walletAmount ? { walletAmount } : {}),
      total: orderTotal,
      currency: 'PKR',
      paymentMethod,
      paymentStatus: paymentMethod === 'wallet' ? 'verified' : 'pending',
      paymentLifecycle: paymentMethod === 'wallet' ? 'VERIFIED' : 'PENDING_PAYMENT_VERIFICATION',
      availabilityStatus: orderItems.some(item => productMap.get(String(item.productId))?.inventoryMode === 'AVAILABILITY_BASED') ? 'PENDING_CONFIRMATION' : 'CONFIRMED',
      marketingConsent: req.body?.marketingConsent === true,
      marketplace: cart.hasThirdParty ? true : undefined,
    });

    order.ensureInitialStatus();

    try {
      await order.save();
      // Lock the customer's uploaded artwork to this order (cannot be reused).
      try { await customDesigns.attachToOrder(order); } catch (attachError) { console.error('Custom design attach failed:', attachError.message); }
      try { await enqueueOrderStockEvents(order); } catch (eventError) { await markOrderStockSyncFailed(order, eventError); console.error('Stock Manager order outbox deferred:', eventError.message); }
      if (order.marketplace) {
        // Seller sub-orders (idempotent). A failure here does not lose the
        // order: admins can re-run the split from Marketplace → Orders.
        try {
          await marketplaceOrders.createSubOrders(order, { reservedLines: reserved });
          if (paymentMethod === 'wallet') await marketplaceOrders.markPaymentVerified(order._id);
        } catch (splitError) { console.error('Marketplace sub-order split failed:', splitError.message); }
      }
    } catch (saveError) {
      await releaseReserved();
      if (walletAmount) await wallet.returnForOrder(order);
      if (paymentSubmission) await PaymentSubmission.deleteOne({ _id: paymentSubmission._id }).catch(() => {});
      if (saveError?.code === 11000 && idempotencyKey) {
        const previous = await Order.findOne({ idempotencyKey }).lean();
        if (previous) return res.status(200).json({ message: 'Order already created.', orderNumber: previous.orderNumber, paymentStatus: previous.paymentStatus, paymentLifecycle: previous.paymentLifecycle, availabilityStatus: previous.availabilityStatus, items: previous.items, ...orderBreakdown(previous), statusHistory: previous.statusHistory, statusFlow: STATUS_FLOW, idempotent: true });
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
      subtotal,
      shipping,
      tax,
      wallet: walletAmount,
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
    let marketplaceError = null;
    let sellers = [];
    try {
      const cart = await marketplaceOrders.loadCartMerchants(priced.productMap, { paymentMethod: req.body?.paymentMethod });
      sellers = cart.hasThirdParty ? [...cart.merchants.values()].map(merchant => ({ id: String(merchant._id), slug: merchant.slug, name: merchant.displayName, badge: merchant.badge })) : [];
    } catch (error) {
      if (!(error instanceof marketplaceOrders.MarketplaceOrderError)) throw error;
      marketplaceError = { message: error.message, code: error.code };
    }
    return res.json({ data: { ...chargesFor(priced.subtotal, req.body?.paymentMethod), currency: 'PKR', items: priced.orderItems.map(item => { const product = priced.productMap.get(String(item.productId)); return { productId: String(item.productId), variantId: item.variantId ? String(item.variantId) : null, name: item.name, price: item.price, quantity: item.quantity, merchantId: product?.merchantId ? String(product.merchantId) : null }; }), sellers, marketplaceError, quantityAdjustments: priced.quantityAdjustments } });
  } catch (error) {
    console.error('Error quoting order:', error);
    return res.status(500).json({ error: 'Unable to calculate the order amount.' });
  }
});

module.exports = router;
