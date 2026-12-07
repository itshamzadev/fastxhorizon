/**
 * Scheduled business reports (Asia/Karachi by default).
 *
 * Definitions (printed in every report):
 *   Gross sales        value of orders placed in the period, excluding cancelled orders
 *   Payments collected manual payments verified by staff in the period (amount received)
 *   Refunds completed  refunds marked completed (with a real reference) in the period
 *   Net collected      payments collected − refunds completed
 * Profit is never shown: there are no reliable cost and expense records.
 *
 * Each report is queued with an idempotency key per period, so a restart or a
 * second server never sends the same scheduled report twice.
 */
const Order = require('../../models/order');
const PaymentSubmission = require('../../models/paymentSubmission');
const Refund = require('../../models/refund');
const User = require('../../models/user');
const Product = require('../../models/product');
const EmailJob = require('../../models/emailJob');
const { timezone } = require('./config');
const { money } = require('./templates/layout');
const { getSettings } = require('./settingsStore');
const { safeEnqueue } = require('./emailService');
const { recipientsFor, adminUrl } = require('./internalNotifier');

const PERIODS = ['daily', 'weekly', 'monthly'];

/** Wall-clock parts of `date` in the report timezone. */
function zonedParts(date = new Date()) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: timezone(), year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', weekday: 'short', hour12: false }).formatToParts(date).map((p) => [p.type, p.value]));
  return { year: Number(parts.year), month: Number(parts.month), day: Number(parts.day), hour: Number(parts.hour) % 24, minute: Number(parts.minute), weekday: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday) };
}

/** UTC instant of local midnight (or a local time) on a calendar date. */
function zonedTime(year, month, day, hour = 0, minute = 0) {
  const guess = Date.UTC(year, month - 1, day, hour, minute);
  const p = zonedParts(new Date(guess));
  const asLocal = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
  return new Date(guess - (asLocal - guess));
}

const dateKey = (p) => `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;

function longDate(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone(), weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(date);
}

/** Period boundaries for a report sent at `now`. */
function periodFor(period, now = new Date()) {
  const p = zonedParts(now);
  if (period === 'daily') {
    const start = zonedTime(p.year, p.month, p.day);
    return { start, end: now, key: dateKey(p), label: `${longDate(now)} (until ${String(p.hour).padStart(2, '0')}:${String(p.minute).padStart(2, '0')}, ${timezone()})`, short: dateKey(p) };
  }
  if (period === 'weekly') {
    const daysSinceMonday = (p.weekday + 6) % 7;
    const startDay = new Date(zonedTime(p.year, p.month, p.day).getTime() - daysSinceMonday * 86_400_000);
    const s = zonedParts(new Date(startDay.getTime() + 3600_000));
    const start = zonedTime(s.year, s.month, s.day);
    return { start, end: now, key: `${dateKey(s)}-week`, label: `Week from ${longDate(start)} to ${longDate(now)} (${timezone()})`, short: `week of ${dateKey(s)}` };
  }
  // monthly: the previous calendar month
  const firstThisMonth = zonedTime(p.year, p.month, 1);
  const prevYear = p.month === 1 ? p.year - 1 : p.year;
  const prevMonth = p.month === 1 ? 12 : p.month - 1;
  const start = zonedTime(prevYear, prevMonth, 1);
  const label = new Intl.DateTimeFormat('en-GB', { timeZone: timezone(), month: 'long', year: 'numeric' }).format(new Date(start.getTime() + 86_400_000));
  return { start, end: firstThisMonth, key: `${prevYear}-${String(prevMonth).padStart(2, '0')}`, label: `${label} (${timezone()})`, short: label };
}

async function sum(model, match, field) {
  const [row] = await model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: { $ifNull: [field, 0] } }, count: { $sum: 1 } } }]);
  return { total: row?.total || 0, count: row?.count || 0 };
}

/** Builds the report variables for a period. Read-only. */
async function computeReport(period, now = new Date()) {
  if (!PERIODS.includes(period)) throw new Error('Unknown report period.');
  const settings = await getSettings();
  const range = periodFor(period, now);
  const inRange = { $gte: range.start, $lt: range.end };
  const placed = { createdAt: inRange };

  const [ordersPlaced, cancelled, verifiedOrders, pendingOrders, delivered, gross, collected, refunded, pendingPayments, newCustomers, bestSellers, lowStock] = await Promise.all([
    Order.countDocuments(placed),
    Order.countDocuments({ ...placed, statusIndex: { $lt: 0 } }),
    Order.countDocuments({ ...placed, paymentStatus: 'verified', statusIndex: { $gte: 0 } }),
    Order.countDocuments({ ...placed, paymentStatus: 'pending', statusIndex: { $gte: 0 } }),
    Order.countDocuments({ ...placed, statusIndex: { $gte: 9 } }),
    sum(Order, { ...placed, statusIndex: { $gte: 0 } }, '$total'),
    sum(PaymentSubmission, { state: 'VERIFIED', decidedAt: inRange }, '$receivedAmount'),
    sum(Refund, { state: 'REFUNDED', completedAt: inRange }, '$amount'),
    sum(PaymentSubmission, { state: 'PENDING_VERIFICATION' }, '$amount'),
    User.countDocuments({ date: inRange }),
    Order.aggregate([
      { $match: { ...placed, statusIndex: { $gte: 0 } } }, { $unwind: '$items' },
      { $group: { _id: { $ifNull: ['$items.sku', '$items.name'] }, name: { $first: '$items.name' }, quantity: { $sum: '$items.quantity' }, value: { $sum: { $multiply: ['$items.price', '$items.quantity'] } } } },
      { $sort: { quantity: -1, value: -1 } }, { $limit: 10 },
    ]),
    Product.find({ status: 'active', inventoryMode: { $nin: ['AVAILABILITY_BASED', 'AVAILABILITY', 'SUPPLIER_BASED'] }, stock: { $lte: Number(settings.lowStockThreshold ?? 2) } }).select('name sku stock').sort({ stock: 1, name: 1 }).limit(25).lean(),
  ]);

  const outOfStock = lowStock.filter((item) => Number(item.stock || 0) <= 0);
  const titles = { daily: 'Daily sales report', weekly: 'Weekly business report', monthly: 'Monthly business report' };
  return {
    period, periodKey: range.key, title: titles[period], periodLabel: range.label, periodShort: range.short,
    metrics: [
      ['Orders placed', String(ordersPlaced)],
      ['Payment verified', String(verifiedOrders), 'of orders placed'],
      ['Awaiting payment', String(pendingOrders), 'of orders placed'],
      ['Delivered', String(delivered), 'of orders placed'],
      ['Cancelled', String(cancelled)],
      ['New customers', String(newCustomers)],
      ['Gross sales', money(gross.total), 'excl. cancelled'],
      ['Payments collected', money(collected.total), `${collected.count} verified`],
      ['Refunds completed', money(refunded.total), `${refunded.count} refund(s)`],
      ['Net collected', money(collected.total - refunded.total), 'collected − refunds'],
      ['Pending verification', money(pendingPayments.total), `${pendingPayments.count} submission(s), all dates`],
      ['Out of stock', String(outOfStock.length), `low stock: ${lowStock.length - outOfStock.length}`],
    ],
    sections: [
      { title: 'Best-selling products', columns: ['Product', 'Qty', 'Value'], rows: bestSellers.map((row) => [`${row.name}${row._id && row._id !== row.name ? ` (${row._id})` : ''}`, String(row.quantity), money(row.value)]), empty: 'No sales in this period.' },
      { title: `Low and out-of-stock products (stock ≤ ${settings.lowStockThreshold ?? 2})`, columns: ['Product', 'SKU', 'Stock'], rows: lowStock.map((item) => [item.name, item.sku || '', String(item.stock ?? 0)]), empty: 'No products at or below the threshold.' },
    ],
    notes: [
      'Gross sales = value of orders placed in the period, excluding cancelled orders. Payments collected = manual payments verified by staff in the period. Net collected = payments collected minus refunds completed.',
      'Profit is not shown: reliable cost and expense records are not available. Revenue figures are not profit.',
      'Cash-on-delivery amounts are not counted as collected until recorded as verified.',
    ],
    link: adminUrl('/dashboard'),
  };
}

/** Queues a report for every management recipient. */
async function sendReport(period, { now = new Date(), manual = false, createdBy = '', recipients = null } = {}) {
  const settings = await getSettings();
  const to = recipients || await recipientsFor('reports');
  if (!to.length) return { status: 'skipped', reason: 'no_recipients' };
  const vars = await computeReport(period, now);
  const schedule = settings.reports?.[period];
  const suffix = manual ? `manual:${now.getTime()}` : vars.periodKey;
  const results = [];
  for (const address of to) {
    // eslint-disable-next-line no-await-in-loop
    results.push(await safeEnqueue({
      templateId: 'report.business', automationKey: `report.${period}`, to: address, createdBy,
      idempotencyKey: `report:${period}:${suffix}:${address}`, vars,
      attachments: schedule?.attachCsv !== false ? [{ kind: 'report_csv', ref: vars.periodKey }] : [],
    }));
  }
  return { status: 'processed', results, vars };
}

/** Whether a schedule is due at `now` (after its local time, once per period). */
function isDue(period, schedule, now = new Date()) {
  if (!schedule?.enabled) return false;
  const p = zonedParts(now);
  const minutesNow = p.hour * 60 + p.minute;
  const minutesAt = (schedule.hour ?? 21) * 60 + (schedule.minute ?? 0);
  if (minutesNow < minutesAt) return false;
  if (period === 'weekly') return p.weekday === (schedule.weekday ?? 0);
  if (period === 'monthly') return p.day === (schedule.dayOfMonth ?? 1);
  return true;
}

let schedulerTimer = null;

async function runDueReports(now = new Date()) {
  const settings = await getSettings();
  if (!settings.active) return [];
  const sent = [];
  for (const period of PERIODS) {
    if (!isDue(period, settings.reports?.[period], now)) continue;
    // Already queued for this period: skip the (read-only) aggregation.
    const key = periodFor(period, now).key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // eslint-disable-next-line no-await-in-loop
    if (await EmailJob.exists({ idempotencyKey: { $regex: `^report:${period}:${key}:` } })) continue;
    // Idempotency keys (per period and recipient) make this safe to repeat.
    // eslint-disable-next-line no-await-in-loop
    const result = await sendReport(period, { now });
    sent.push({ period, status: result.status });
  }
  return sent;
}

function startReportScheduler({ intervalMs = 60_000 } = {}) {
  if (schedulerTimer || process.env.EMAIL_WORKER_ENABLED === 'false') return false;
  schedulerTimer = setInterval(() => runDueReports().catch((error) => console.error('Report scheduler failed:', error.message)), intervalMs);
  schedulerTimer.unref();
  return true;
}

function stopReportScheduler() { if (schedulerTimer) clearInterval(schedulerTimer); schedulerTimer = null; }

module.exports = { PERIODS, computeReport, sendReport, runDueReports, isDue, periodFor, zonedParts, zonedTime, startReportScheduler, stopReportScheduler };
