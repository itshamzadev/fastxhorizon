const Merchant = require('../../models/merchant');
const SellerOrder = require('../../models/sellerOrder');
const Order = require('../../models/order');
const { toMinor, commissionOf } = require('./money');
const { commissionBps } = require('./settings');
const { getOfficialMerchantId } = require('./officialStore');
const ledger = require('./ledger');
const notify = require('./notify');
const wallet = require('../wallet');
const { DISPATCH_DAYS } = require('./policies');
// Lazy: avoids a load-order cycle between the email and marketplace modules.
const sellerEmails = () => require('../email/sellerEvents');

const dispatchDeadline = () => new Date(Date.now() + DISPATCH_DAYS * 86400000);

class MarketplaceOrderError extends Error {
  constructor(message, status = 409, code = 'marketplace_unavailable') { super(message); this.status = status; this.code = code; }
}

/**
 * Loads the merchants of the products in a cart and checks every
 * third-party product can be sold right now. Official products (no
 * merchantId, or the official merchant) are never affected. An approved
 * product of an active store can always be ordered: there is no separate
 * checkout switch (the marketplace master switch hides the products).
 */
async function loadCartMerchants(productMap, { paymentMethod } = {}) {
  const officialId = await getOfficialMerchantId();
  const thirdPartyIds = [...new Set([...productMap.values()]
    .map((product) => (product.merchantId ? String(product.merchantId) : null))
    .filter((id) => id && (!officialId || id !== String(officialId))))];
  if (!thirdPartyIds.length) return { officialId, merchants: new Map(), hasThirdParty: false };

  const merchants = await Merchant.find({ _id: { $in: thirdPartyIds } }).lean();
  const byId = new Map(merchants.map((merchant) => [String(merchant._id), merchant]));
  for (const product of productMap.values()) {
    const id = product.merchantId ? String(product.merchantId) : null;
    if (!id || id === String(officialId)) continue;
    const merchant = byId.get(id);
    if (!merchant || merchant.kind !== 'third_party' || merchant.status !== 'active') throw new MarketplaceOrderError(`"${product.name}" is no longer available from its seller.`);
    if (product.approvalStatus !== 'published' || product.merchantHidden === true) throw new MarketplaceOrderError(`"${product.name}" is no longer available.`);
  }
  if (paymentMethod === 'automatic') throw new MarketplaceOrderError('Online payment is not available for marketplace seller products.');
  return { officialId, merchants: byId, hasThirdParty: true };
}

/**
 * Adds the marketplace snapshot to each priced order line: merchant, gross in
 * paisa, commission rate (0 for the official store, global rate for third
 * parties) and commission amount. Snapshotted values never change later.
 */
async function snapshotLines(orderItems, productMap, cart) {
  const rate = cart.hasThirdParty ? await commissionBps() : 0;
  return orderItems.map((item) => {
    const product = productMap.get(String(item.productId));
    const merchantId = product?.merchantId && cart.merchants.has(String(product.merchantId)) ? product.merchantId : cart.officialId;
    const thirdParty = Boolean(product?.merchantId && cart.merchants.has(String(product.merchantId)));
    const grossMinor = toMinor(item.price) * item.quantity;
    const bps = thirdParty ? rate : 0;
    return { ...item, merchantId: merchantId || undefined, merchantKind: thirdParty ? 'third_party' : 'official', grossMinor, commissionBps: bps, commissionMinor: commissionOf(grossMinor, bps) };
  });
}

/**
 * Creates one SellerOrder per merchant for a marketplace order. Idempotent:
 * (parentOrderId, merchantId) is unique, so a retry never duplicates.
 */
async function createSubOrders(order, { reservedLines = [] } = {}) {
  if (!order.marketplace) return [];
  const reservationOf = (item) => reservedLines.find((line) => line.tracked && String(line.productId) === String(item.productId) && String(line.variantId || '') === String(item.variantId || ''));
  const groups = new Map();
  for (const item of order.items) {
    const key = String(item.merchantId);
    if (!groups.has(key)) groups.set(key, { merchantId: item.merchantId, kind: item.merchantKind, items: [] });
    groups.get(key).items.push(item);
  }
  const ordered = [...groups.values()].sort((a, b) => (a.kind === 'official' ? -1 : b.kind === 'official' ? 1 : 0));
  const created = [];
  let index = 0;
  for (const group of ordered) {
    index += 1;
    const lines = group.items.map((item) => ({
      productId: item.productId, variantId: item.variantId || null, variantOptions: item.variantOptions || null, name: item.name, sku: item.sku || '', image: item.image || '',
      quantity: item.quantity, unitPriceMinor: toMinor(item.price), grossMinor: item.grossMinor, commissionBps: item.commissionBps, commissionMinor: item.commissionMinor,
      sellerNetMinor: item.grossMinor - item.commissionMinor, stockReserved: Boolean(reservationOf(item)), variantStockReserved: reservationOf(item)?.variantTracked === true,
    }));
    const itemsGrossMinor = lines.reduce((sum, line) => sum + line.grossMinor, 0);
    const commissionMinor = lines.reduce((sum, line) => sum + line.commissionMinor, 0);
    const cod = order.paymentMethod === 'cod';
    try {
      // eslint-disable-next-line no-await-in-loop
      const doc = await SellerOrder.create({
        parentOrderId: order._id, parentOrderNumber: order.orderNumber, subOrderNumber: `${order.orderNumber}-${index}`,
        merchantId: group.merchantId, merchantKind: group.kind, status: cod ? 'confirmed' : 'pending_payment', ...(cod ? { dispatchBy: dispatchDeadline() } : {}), paymentMethod: order.paymentMethod,
        shipTo: { name: order.name, phone: order.phone, address: order.shippingAddress },
        lines, itemsGrossMinor, commissionMinor, sellerNetMinor: itemsGrossMinor - commissionMinor,
        history: [{ status: cod ? 'confirmed' : 'pending_payment', actor: 'system', note: 'Order placed' }],
      });
      created.push(doc);
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
  for (const sub of created) {
    if (sub.merchantKind !== 'third_party') continue;
    // eslint-disable-next-line no-await-in-loop
    const merchant = await Merchant.findById(sub.merchantId).select('ownerUserId').lean();
    void notify.toSeller({ userId: merchant?.ownerUserId, merchantId: sub.merchantId, type: 'new_order', title: `New order ${sub.subOrderNumber}`, body: `${sub.lines.length} item(s). Check the order and prepare it for dispatch.`, link: `/seller/orders/${sub._id}`, dedupeKey: `suborder:${sub._id}:created` });
    // Email only when the seller can act: COD orders now, paid orders after
    // the payment is verified (markPaymentVerified).
    void sellerEmails().newOrder(sub.toObject());
  }
  return created;
}

/** Parent payment verified (manual approval or COD cash received). */
async function markPaymentVerified(parentOrderId, { cod = false } = {}) {
  const set = { paymentVerified: true, ...(cod ? { codCollectedAt: new Date() } : {}) };
  await SellerOrder.updateMany({ parentOrderId, paymentVerified: { $ne: true } }, { $set: set });
  const waiting = await SellerOrder.find({ parentOrderId, status: 'pending_payment' }).select('_id').lean();
  await SellerOrder.updateMany({ parentOrderId, status: 'pending_payment' }, { $set: { status: 'confirmed', dispatchBy: dispatchDeadline() }, $push: { history: { status: 'confirmed', actor: 'system', note: 'Payment verified' } } });
  if (waiting.length) {
    const ready = await SellerOrder.find({ _id: { $in: waiting.map((sub) => sub._id) }, status: 'confirmed', merchantKind: 'third_party' }).lean();
    for (const sub of ready) void sellerEmails().newOrder(sub);
  }
}

// Seller-side fulfilment transitions. Delivery, cancellation after dispatch
// and returns also exist on the admin side, which has final authority.
const SELLER_TRANSITIONS = {
  processing: ['confirmed'],
  ready_to_dispatch: ['confirmed', 'processing'],
  shipped: ['confirmed', 'processing', 'ready_to_dispatch'],
  in_transit: ['shipped'],
  delivered: ['shipped', 'in_transit'],
  failed_delivery: ['shipped', 'in_transit'],
  cancelled: ['pending_payment', 'confirmed', 'processing', 'ready_to_dispatch'],
};
const ADMIN_EXTRA = {
  delivered: ['shipped', 'in_transit', 'failed_delivery'],
  cancelled: ['pending_payment', 'confirmed', 'processing', 'ready_to_dispatch', 'failed_delivery'],
  return_requested: ['delivered'],
  returned: ['return_requested', 'failed_delivery'],
  refunded: ['returned', 'cancelled', 'delivered'],
};

async function changeStatus({ sellerOrderId, merchantId = null, to, actor, note = '', shipment = null }) {
  const table = actor.type === 'admin' ? { ...SELLER_TRANSITIONS, ...ADMIN_EXTRA } : SELLER_TRANSITIONS;
  const from = table[to];
  if (!from) throw new MarketplaceOrderError('That status change is not allowed.', 400, 'invalid_transition');
  if (to === 'shipped' && !(shipment && String(shipment.trackingNumber || '').trim() && String(shipment.courierName || '').trim())) {
    throw new MarketplaceOrderError('Enter the courier and tracking number to mark the order shipped.', 400, 'validation_error');
  }
  if (['cancelled', 'failed_delivery', 'returned'].includes(to) && String(note || '').trim().length < 5) {
    throw new MarketplaceOrderError('Please give a reason.', 400, 'validation_error');
  }
  const query = { _id: sellerOrderId, status: { $in: from } };
  if (merchantId) query.merchantId = merchantId; // sellers can only touch their own sub-orders
  const now = new Date();
  const set = { status: to };
  if (to === 'delivered') set.deliveredAt = now;
  if (to === 'cancelled') { set.cancelledAt = now; set.cancelReason = String(note).slice(0, 500); }
  if (to === 'return_requested') set.openReturn = true;
  if (['returned', 'refunded'].includes(to)) set.openReturn = false;
  const update = { $set: set, $push: { history: { status: to, actor: actor.type, actorEmail: actor.email || '', note: String(note || '').slice(0, 500), at: now } } };
  if (to === 'shipped') {
    const merchant = await SellerOrder.findById(sellerOrderId).select('merchantId').lean().then((doc) => doc && Merchant.findById(doc.merchantId).select('shippingMode').lean());
    update.$push.shipments = { mode: merchant?.shippingMode || 'seller_managed', courierName: String(shipment.courierName).trim().slice(0, 60), trackingNumber: String(shipment.trackingNumber).trim().slice(0, 60), trackingUrl: /^https:\/\//.test(String(shipment.trackingUrl || '')) ? String(shipment.trackingUrl).slice(0, 500) : '', status: 'shipped', shippedAt: now, createdBy: actor.email || actor.type };
  }
  if (to === 'delivered') update.$set['shipments.$[open].status'] = 'delivered';
  const options = { new: true };
  if (to === 'delivered') options.arrayFilters = [{ 'open.status': { $in: ['shipped', 'in_transit', 'ready_to_dispatch'] } }];
  const updated = await SellerOrder.findOneAndUpdate(query, update, options);
  if (!updated) throw new MarketplaceOrderError('The order is not in a state that allows this change.', 409, 'invalid_state');

  if (to === 'cancelled') {
    for (const line of updated.lines) {
      // eslint-disable-next-line no-await-in-loop
      if (line.stockReserved) await ledger.restockLine(updated._id, line._id, line.quantity - line.refundedQuantity);
    }
    // Nothing of the order is left: give back what its wallet payment took.
    if (!(await SellerOrder.exists({ parentOrderId: updated.parentOrderId, status: { $ne: 'cancelled' } }))) await wallet.returnForOrder(await Order.findById(updated.parentOrderId).lean());
  }
  if (to === 'delivered' && updated.merchantKind === 'third_party') await ledger.recordDeliveredEarnings(updated._id);
  await syncParentFulfilment(updated.parentOrderId);
  void sellerEmails().orderStatusChanged(updated.toObject(), to, actor, note);
  return updated.toObject();
}

/** Tells the seller and our team once when a parcel was not sent in time. */
async function noticeLateDispatch({ now = new Date(), limit = 100 } = {}) {
  const late = await SellerOrder.find({ merchantKind: 'third_party', status: { $in: ['confirmed', 'processing', 'ready_to_dispatch'] }, dispatchBy: { $lte: now }, lateNoticeAt: null }).limit(limit).lean();
  for (const sub of late) {
    // eslint-disable-next-line no-await-in-loop
    const claimed = await SellerOrder.updateOne({ _id: sub._id, lateNoticeAt: null }, { $set: { lateNoticeAt: now } });
    if (!claimed.modifiedCount) continue;
    // eslint-disable-next-line no-await-in-loop
    const merchant = await Merchant.findById(sub.merchantId).select('ownerUserId displayName').lean();
    void notify.toSeller({ userId: merchant?.ownerUserId, merchantId: sub.merchantId, type: 'late_dispatch', title: `Order ${sub.subOrderNumber} is late`, body: `It had to be with the courier within ${DISPATCH_DAYS} days. Please send it today.`, link: `/seller/orders/${sub._id}`, dedupeKey: `late:${sub._id}` });
    void notify.toAdmins({ type: 'marketplace_late', title: 'Seller order is late', body: `${sub.subOrderNumber}: ${merchant?.displayName || 'seller'}`, dedupeKey: `late-admin:${sub._id}` });
  }
  return { late: late.length };
}

/** Mirrors the overall progress on the parent order for the customer. */
async function syncParentFulfilment(parentOrderId) {
  const subs = await SellerOrder.find({ parentOrderId }).select('status subOrderNumber shipments').lean();
  if (!subs.length) return;
  const events = subs.map((sub) => `${sub.subOrderNumber}: ${sub.status.replace(/_/g, ' ')}`).join(' · ');
  const last = subs.flatMap((sub) => sub.shipments || []).filter((s) => s.trackingNumber).pop();
  const set = { updatedAt: new Date() };
  if (last) { set.courierName = last.courierName; set.trackingNumber = last.trackingNumber; set.trackingUrl = last.trackingUrl || ''; }
  await Order.updateOne({ _id: parentOrderId }, { $set: set, $push: { fulfillmentEvents: { $each: [{ code: 'MARKETPLACE_UPDATE', note: events.slice(0, 500), by: 'system', at: new Date() }], $slice: -50 } } });
}

module.exports = { MarketplaceOrderError, loadCartMerchants, snapshotLines, createSubOrders, markPaymentVerified, noticeLateDispatch, changeStatus, SELLER_TRANSITIONS, ADMIN_EXTRA };
