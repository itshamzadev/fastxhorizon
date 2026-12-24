const crypto = require('crypto');
const mongoose = require('mongoose');
const LedgerEntry = require('../../models/ledgerEntry');
const SellerOrder = require('../../models/sellerOrder');
const Merchant = require('../../models/merchant');
const Product = require('../../models/product');
const { releaseLine } = require('../stockReservation');
const { commissionOf, proportional, assertMinor } = require('./money');
const { getSettings, isEnabled } = require('./settings');

class FinanceError extends Error {
  constructor(message, status = 409, code = 'finance_conflict') { super(message); this.status = status; this.code = code; }
}

/**
 * Inserts ledger entries. Each entry's idempotencyKey is unique: an entry that
 * already exists is skipped, so replaying an event never double-posts.
 * Returns the number of entries actually inserted.
 */
async function post(entries) {
  let inserted = 0;
  for (const entry of entries) {
    assertMinor(entry.amountMinor);
    if (entry.amountMinor === 0) continue;
    try {
      // eslint-disable-next-line no-await-in-loop
      await LedgerEntry.create(entry);
      inserted += 1;
    } catch (error) {
      if (error?.code !== 11000) throw error;
    }
  }
  return inserted;
}

async function balances(merchantId) {
  const rows = await LedgerEntry.aggregate([
    { $match: { merchantId: new mongoose.Types.ObjectId(String(merchantId)) } },
    { $group: { _id: '$bucket', total: { $sum: '$amountMinor' } } },
  ]);
  const result = { pending: 0, available: 0, reserved: 0, paid_out: 0 };
  for (const row of rows) result[row._id] = row.total;
  return result;
}

/** Summary figures for dashboards (gross, commission, refunds, tax, net). */
async function totalsByType(merchantId, { from, to } = {}) {
  const match = { merchantId: new mongoose.Types.ObjectId(String(merchantId)) };
  if (from || to) match.createdAt = { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) };
  const rows = await LedgerEntry.aggregate([{ $match: match }, { $group: { _id: '$type', total: { $sum: '$amountMinor' } } }]);
  const byType = Object.fromEntries(rows.map((row) => [row._id, row.total]));
  const gross = byType.sale || 0;
  const commission = -(byType.commission || 0) - (byType.commission_reversal || 0);
  const refunds = -(byType.refund || 0);
  const tax = -(byType.withholding_tax || 0) - (byType.withholding_reversal || 0);
  return { grossSalesMinor: gross, commissionMinor: commission, refundsMinor: refunds, taxDeductionsMinor: tax, adjustmentsMinor: byType.adjustment || 0, netEarningsMinor: gross - commission - refunds - tax + (byType.adjustment || 0), withdrawnMinor: byType.withdrawal_paid ? (await LedgerEntry.aggregate([{ $match: { ...match, type: 'withdrawal_paid', bucket: 'paid_out' } }, { $group: { _id: null, t: { $sum: '$amountMinor' } } }]))[0]?.t || 0 : 0 };
}

/** Applicable statutory deductions (only rules an admin enabled and confirmed). */
async function withholdingRules(merchant) {
  const settings = await getSettings();
  const registered = merchant.badge === 'verified_business';
  return (settings.taxRules || []).filter((rule) => rule.enabled && rule.confirmedAt
    && (rule.appliesTo === 'all_third_party' || (rule.appliesTo === 'registered_only' && registered) || (rule.appliesTo === 'unregistered_only' && !registered)));
}

/** Ledger entries for one refund (same keys from every code path). */
function refundEntries(order, line, log, rules, actor = {}) {
  const bucket = order.releasedAt ? 'available' : 'pending';
  const base = { merchantId: order.merchantId, sellerOrderId: order._id, parentOrderNumber: order.parentOrderNumber, lineId: line._id, bucket, createdByType: actor.type || 'system', createdByEmail: actor.email || '' };
  const entries = [
    { ...base, type: 'refund', amountMinor: -log.amountMinor, idempotencyKey: `refund:${log.key}:amount`, description: `Refund ${line.name}` },
    { ...base, type: 'commission_reversal', amountMinor: log.commissionMinor, idempotencyKey: `refund:${log.key}:commission`, description: 'Commission reversed on refund' },
  ];
  for (const rule of rules) {
    entries.push({ ...base, type: 'withholding_reversal', amountMinor: commissionOf(log.amountMinor, rule.rateBps), idempotencyKey: `refund:${log.key}:wht:${rule.key}`, description: `${rule.label} reversed` });
  }
  return entries;
}

/**
 * Records a delivered third-party sub-order's earnings into "pending":
 * + sale, - commission, - configured withholding, then every refund already
 * logged on its lines. The sub-order is claimed first (earningsRecordedAt),
 * so a refund racing with this either sees the claim and posts its own
 * entries, or is in refundLog when the lines are re-read here; both paths use
 * the same idempotency keys, so nothing is lost or counted twice.
 */
async function recordDeliveredEarnings(sellerOrderId, { now = new Date() } = {}) {
  const current = await SellerOrder.findById(sellerOrderId).lean();
  if (!current || current.merchantKind !== 'third_party') return { recorded: 0 };
  if (current.status !== 'delivered' || !current.deliveredAt) throw new FinanceError('Earnings are recorded only after delivery.');
  const settings = await getSettings();
  const holdUntil = new Date(new Date(current.deliveredAt).getTime() + (Number(settings.settlementHoldDays) || 0) * 86400000);
  await SellerOrder.updateOne({ _id: current._id, earningsRecordedAt: null }, { $set: { earningsRecordedAt: now, holdUntil } });
  const order = await SellerOrder.findById(sellerOrderId).lean();
  const merchant = await Merchant.findById(order.merchantId).lean();
  const rules = await withholdingRules(merchant);
  const entries = [];
  for (const line of order.lines) {
    const base = { merchantId: order.merchantId, sellerOrderId: order._id, parentOrderNumber: order.parentOrderNumber, lineId: line._id, bucket: 'pending' };
    const key = `so:${order._id}:line:${line._id}`;
    entries.push({ ...base, type: 'sale', amountMinor: line.grossMinor, idempotencyKey: `${key}:sale`, description: `${line.quantity} × ${line.name}` });
    entries.push({ ...base, type: 'commission', amountMinor: -line.commissionMinor, idempotencyKey: `${key}:commission`, description: `Marketplace commission ${line.commissionBps / 100}%` });
    for (const rule of rules) {
      entries.push({ ...base, type: 'withholding_tax', amountMinor: -commissionOf(line.grossMinor, rule.rateBps), idempotencyKey: `${key}:wht:${rule.key}`, description: rule.label });
    }
    for (const log of line.refundLog || []) entries.push(...refundEntries({ ...order, releasedAt: null }, line, log, rules));
  }
  const recorded = await post(entries);
  if (recorded) void require('../email/sellerEvents').earningsRecorded(order._id);
  return { recorded, holdUntil: order.holdUntil };
}

/**
 * Moves pending earnings of eligible sub-orders to "available": delivered,
 * payment verified (or COD cash received), hold period over, no open return.
 */
async function releaseDueEarnings({ now = new Date(), limit = 200 } = {}) {
  if (!(await isEnabled('settlementProcessingEnabled'))) return { released: 0, skipped: 'settlement processing is switched off' };
  const due = await SellerOrder.find({
    merchantKind: 'third_party', status: 'delivered', paymentVerified: true, openReturn: { $ne: true },
    earningsRecordedAt: { $ne: null }, releasedAt: null, holdUntil: { $lte: now },
  }).limit(limit).lean();
  let released = 0;
  for (const order of due) {
    // eslint-disable-next-line no-await-in-loop
    const [row] = await LedgerEntry.aggregate([{ $match: { sellerOrderId: order._id, bucket: 'pending' } }, { $group: { _id: null, total: { $sum: '$amountMinor' } } }]);
    const pending = row?.total || 0;
    const base = { merchantId: order.merchantId, sellerOrderId: order._id, parentOrderNumber: order.parentOrderNumber, type: 'release' };
    // eslint-disable-next-line no-await-in-loop
    await post([
      { ...base, bucket: 'pending', amountMinor: -pending, idempotencyKey: `so:${order._id}:release:out`, description: 'Released after hold period' },
      { ...base, bucket: 'available', amountMinor: pending, idempotencyKey: `so:${order._id}:release:in`, description: 'Released after hold period' },
    ]);
    // eslint-disable-next-line no-await-in-loop
    const result = await SellerOrder.updateOne({ _id: order._id, releasedAt: null }, { $set: { releasedAt: now } });
    released += result.modifiedCount;
    if (result.modifiedCount && pending > 0) void require('../email/sellerEvents').earningsReleased(order, pending, now);
  }
  return { released };
}

/**
 * Refunds part or all of one sub-order line. Guards (atomic, on the
 * sub-order document) prevent refunding more than was paid and restocking
 * more than was sold. Commission is reversed proportionally; ledger entries
 * are posted now when earnings were already recorded; otherwise
 * recordDeliveredEarnings posts them from refundLog (same idempotency keys).
 */
async function refundLine({ sellerOrderId, lineId, quantity = 0, amountMinor, restock = false, refundKey, actor = {} }) {
  if (!refundKey) throw new FinanceError('A refund reference is required.', 400, 'validation_error');
  assertMinor(amountMinor);
  if (amountMinor <= 0) throw new FinanceError('Refund amount must be positive.', 400, 'validation_error');
  const order = await SellerOrder.findById(sellerOrderId);
  const line = order?.lines?.id(lineId);
  if (!order || !line) throw new FinanceError('Order line not found.', 404, 'not_found');
  if (!Number.isInteger(quantity) || quantity < 0) throw new FinanceError('Invalid quantity.', 400, 'validation_error');

  // Replays of the same refund do nothing (the key is recorded atomically
  // together with the amounts below).
  if ((line.refundKeys || []).includes(refundKey)) {
    const log = (line.refundLog || []).find((entry) => entry.key === refundKey);
    if (log) await postRefundIfRecorded(order._id, line._id, log, actor);
    return { replay: true };
  }

  const remaining = line.grossMinor - line.refundedMinor;
  if (amountMinor > remaining) throw new FinanceError('Refund exceeds the amount still refundable on this line.');
  if (line.refundedQuantity + quantity > line.quantity) throw new FinanceError('Refund quantity exceeds the quantity sold.');
  const commissionBack = Math.min(proportional(line.commissionMinor, amountMinor, line.grossMinor), line.commissionMinor - line.commissionReversedMinor);

  // Optimistic guard: the update applies only if nobody refunded this line in
  // the meantime and this refund key was never used.
  const log = { key: refundKey, amountMinor, quantity, commissionMinor: commissionBack, at: new Date() };
  const guarded = await SellerOrder.findOneAndUpdate(
    { _id: order._id, lines: { $elemMatch: { _id: line._id, refundedMinor: line.refundedMinor, refundedQuantity: line.refundedQuantity, refundKeys: { $ne: refundKey } } } },
    { $inc: { 'lines.$.refundedMinor': amountMinor, 'lines.$.refundedQuantity': quantity, 'lines.$.commissionReversedMinor': commissionBack }, $push: { 'lines.$.refundKeys': refundKey, 'lines.$.refundLog': log } },
    { new: true },
  );
  if (!guarded) {
    const fresh = await SellerOrder.findById(order._id).lean();
    const freshLine = fresh?.lines?.find((entry) => String(entry._id) === String(line._id));
    if ((freshLine?.refundKeys || []).includes(refundKey)) return { replay: true }; // concurrent duplicate
    throw new FinanceError('The line changed while refunding. Reload and try again.');
  }

  await postRefundIfRecorded(order._id, line._id, log, actor);

  let restocked = 0;
  if (restock && quantity > 0 && line.stockReserved) restocked = await restockLine(order._id, line._id, quantity);
  return { commissionReversedMinor: commissionBack, restocked };
}

async function postRefundIfRecorded(sellerOrderId, lineId, log, actor) {
  const fresh = await SellerOrder.findById(sellerOrderId).lean();
  if (!fresh || fresh.merchantKind !== 'third_party' || !fresh.earningsRecordedAt) return 0;
  const line = fresh.lines.find((entry) => String(entry._id) === String(lineId));
  const merchant = await Merchant.findById(fresh.merchantId).lean();
  return post(refundEntries(fresh, line, log, await withholdingRules(merchant), actor));
}

/** Returns stock for a line at most once per unit (guarded counter). */
async function restockLine(sellerOrderId, lineId, quantity) {
  const order = await SellerOrder.findById(sellerOrderId).lean();
  const line = order?.lines?.find((entry) => String(entry._id) === String(lineId));
  if (!line || !line.stockReserved) return 0;
  const allowed = Math.min(quantity, line.quantity - line.restockedQuantity);
  if (allowed <= 0) return 0;
  const guarded = await SellerOrder.updateOne(
    { _id: sellerOrderId, lines: { $elemMatch: { _id: line._id, restockedQuantity: line.restockedQuantity } } },
    { $inc: { 'lines.$.restockedQuantity': allowed } },
  );
  if (!guarded.modifiedCount) return 0;
  await releaseLine({ productId: line.productId, variantId: line.variantId, quantity: allowed, variantTracked: line.variantStockReserved === true });
  return allowed;
}

/** Authorised manual correction (finance admins only; reason mandatory). */
async function adjustment({ merchantId, amountMinor, bucket, reason, admin, key }) {
  assertMinor(amountMinor);
  if (!['pending', 'available'].includes(bucket)) throw new FinanceError('Adjustments may only change pending or available balances.', 400, 'validation_error');
  if (!reason || String(reason).trim().length < 10) throw new FinanceError('A reason of at least 10 characters is required.', 400, 'validation_error');
  const idempotencyKey = `adj:${key || crypto.randomUUID()}`;
  const inserted = await post([{ merchantId, type: 'adjustment', bucket, amountMinor, idempotencyKey, reason: String(reason).trim().slice(0, 1000), description: 'Manual adjustment', createdByType: 'admin', createdById: admin?._id || null, createdByEmail: admin?.email || '' }]);
  return { inserted, idempotencyKey };
}

module.exports = { FinanceError, post, balances, totalsByType, recordDeliveredEarnings, releaseDueEarnings, refundLine, restockLine, adjustment, withholdingRules };
