/**
 * Email system bootstrap: worker, campaign dispatcher, report scheduler and
 * the reconciler. Started once from index.js after MongoDB connects.
 *
 * The reconciler closes the small gap between a business write and the
 * email record (standalone MongoDB has no multi-document transactions): it
 * re-emits recent order, payment and refund events. Idempotency keys make
 * that harmless, and the activation cutoff keeps old records out.
 */
const Order = require('../../models/order');
const PaymentSubmission = require('../../models/paymentSubmission');
const Refund = require('../../models/refund');
const EmailJob = require('../../models/emailJob');
const { startWorker, stopWorker, workerStatus } = require('./queue/worker');
const { startReportScheduler, stopReportScheduler } = require('./reports');
const { startCampaignDispatcher, stopCampaignDispatcher } = require('./campaigns');
const { getSettings } = require('./settingsStore');
const events = require('./events');

const WINDOW_MS = 48 * 3600_000;
let reconcileTimer = null;

async function missingKeys(keys) {
  if (!keys.length) return new Set();
  const found = await EmailJob.find({ idempotencyKey: { $in: keys } }).select('idempotencyKey').lean();
  const have = new Set(found.map((item) => item.idempotencyKey));
  return new Set(keys.filter((key) => !have.has(key)));
}

async function reconcile(now = new Date()) {
  const settings = await getSettings();
  if (!settings.active || !settings.activationCutoffAt) return { orders: 0, payments: 0, refunds: 0 };
  const since = new Date(Math.max(settings.activationCutoffAt.getTime(), now.getTime() - WINDOW_MS));
  // Leave a minute for the request that created the record to emit it itself.
  const until = new Date(now.getTime() - 60_000);
  const result = { orders: 0, payments: 0, refunds: 0 };

  const orders = await Order.find({ createdAt: { $gte: since, $lt: until } }).limit(500).lean();
  const missingOrders = await missingKeys(orders.map((order) => `order:${order._id}:placed`));
  for (const order of orders) {
    if (!missingOrders.has(`order:${order._id}:placed`)) continue;
    // eslint-disable-next-line no-await-in-loop
    await events.orderPlaced(order);
    result.orders += 1;
  }

  const submissions = await PaymentSubmission.find({ state: { $in: ['VERIFIED', 'REJECTED'] }, decidedAt: { $gte: since, $lt: until } }).select('-evidence').limit(500).lean();
  const missingPayments = await missingKeys(submissions.map((item) => `payment:${item._id}:${item.state === 'VERIFIED' ? 'verified' : 'rejected'}`));
  for (const submission of submissions) {
    if (!missingPayments.has(`payment:${submission._id}:${submission.state === 'VERIFIED' ? 'verified' : 'rejected'}`)) continue;
    // eslint-disable-next-line no-await-in-loop
    const order = await Order.findById(submission.orderId).lean();
    if (!order) continue;
    // eslint-disable-next-line no-await-in-loop
    await events.paymentDecided(submission, order, submission.state);
    result.payments += 1;
  }

  const refunds = await Refund.find({ state: 'REFUNDED', completedAt: { $gte: since, $lt: until } }).limit(200).lean();
  const missingRefunds = await missingKeys(refunds.map((item) => `refund:${item._id}:completed`));
  for (const refund of refunds) {
    if (!missingRefunds.has(`refund:${refund._id}:completed`)) continue;
    // eslint-disable-next-line no-await-in-loop
    const order = await Order.findById(refund.orderId).lean();
    if (!order) continue;
    // eslint-disable-next-line no-await-in-loop
    await events.refundCompleted(refund, order);
    result.refunds += 1;
  }
  return result;
}

function startEmailSystem() {
  if (process.env.EMAIL_WORKER_ENABLED === 'false') {
    console.log('Email worker disabled (EMAIL_WORKER_ENABLED=false).');
    return false;
  }
  startWorker();
  startCampaignDispatcher();
  startReportScheduler();
  if (!reconcileTimer) {
    reconcileTimer = setInterval(() => reconcile().catch((error) => console.error('Email reconciler failed:', error.message)), 5 * 60_000);
    reconcileTimer.unref();
  }
  return true;
}

function stopEmailSystem() {
  stopWorker();
  stopCampaignDispatcher();
  stopReportScheduler();
  if (reconcileTimer) clearInterval(reconcileTimer);
  reconcileTimer = null;
}

module.exports = { startEmailSystem, stopEmailSystem, reconcile, workerStatus, events };
