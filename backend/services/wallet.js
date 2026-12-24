const Wallet = require('../models/wallet');

const MAX_CREDIT = 500_000;
// One top-up the customer sends from a bank or mobile account. Wallet money is
// store credit only: it is spent on orders and never paid out as cash.
const TOPUP_MIN = 100;
const TOPUP_MAX = 50_000;
const MAX_PENDING_TOPUPS = 3;
const CREDIT_TYPES = new Set(['credit', 'topup', 'refund']);

class WalletError extends Error {
  constructor(status, message, code = 'wallet_error') { super(message); this.status = status; this.code = code; }
}

const whole = (value) => { const amount = Number(value); return Number.isInteger(amount) && amount > 0 && amount <= MAX_CREDIT ? amount : null; };

async function balanceOf(userId) {
  return userId ? (await Wallet.findOne({ userId }).select('balance').lean())?.balance || 0 : 0;
}

/** One atomic change. Returns { changed: false } when the key was used before. */
async function change(userId, { key, type, amount, orderNumber = '', note = '', by = '' }) {
  if (amount > 0) await Wallet.updateOne({ userId }, { $setOnInsert: { userId, balance: 0 } }, { upsert: true }).catch((error) => { if (error?.code !== 11000) throw error; });
  const entry = { key, type, amount, orderNumber, note, by, at: new Date() };
  const updated = await Wallet.findOneAndUpdate(
    { userId, 'entries.key': { $ne: key }, ...(amount < 0 ? { balance: { $gte: -amount } } : {}) },
    [{ $set: { balance: { $add: ['$balance', amount] }, entries: { $concatArrays: ['$entries', [{ ...entry, note: { $literal: note }, by: { $literal: by }, key: { $literal: key }, orderNumber: { $literal: orderNumber }, balanceAfter: { $add: ['$balance', amount] } }]] } } }],
    { new: true, updatePipeline: true },
  ).lean();
  if (updated) return { changed: true, balance: updated.balance };
  if (await Wallet.exists({ userId, 'entries.key': key })) return { changed: false, balance: await balanceOf(userId) };
  throw new WalletError(409, 'The wallet does not have enough money.', 'wallet_low');
}

const credit = async (userId, amount, { type = 'credit', ...details } = {}) => {
  if (!whole(amount)) throw new WalletError(400, `Enter a whole amount between 1 and ${MAX_CREDIT.toLocaleString('en-PK')}.`);
  return change(userId, { ...details, type: CREDIT_TYPES.has(type) ? type : 'credit', amount });
};

/** A top-up amount the customer may ask for, or null. */
const topupAmount = (value) => { const amount = Number(value); return Number.isInteger(amount) && amount >= TOPUP_MIN && amount <= TOPUP_MAX ? amount : null; };

const ACTIVE_REFUND_STATES = ['REFUND_PENDING', 'REFUND_PROCESSING', 'REFUNDED'];

/**
 * Refunds an order into the customer's FXH Wallet straight away. One refund
 * per order: the wallet entry key is the order's, so a double click, a retry
 * or two admins at once can never credit twice. Returns null when the order
 * has no customer account (then it is paid back outside the site).
 */
async function refundOrderToWallet({ order, amount, reason, adminId, by = '' }) {
  if (!order?.userId) return null;
  if (!whole(amount)) throw new WalletError(400, 'Wallet refunds are whole rupees, more than zero.');
  const Refund = require('../models/refund');
  let refund = await Refund.findOne({ orderId: order._id, state: { $in: ACTIVE_REFUND_STATES } });
  if (refund && (refund.method !== 'WALLET' || refund.state === 'REFUNDED')) return { refund, created: false };
  if (!refund) {
    await Refund.init(); // the unique index must exist before it can guard
    try {
      refund = await Refund.create({ orderId: order._id, amount, currency: order.currency || 'PKR', reason, method: 'WALLET', state: 'REFUND_PROCESSING', initiatedBy: adminId });
    } catch (error) {
      if (error?.code !== 11000) throw error;
      return { refund: await Refund.findOne({ orderId: order._id, method: 'WALLET' }), created: false };
    }
  }
  await finishWalletRefund(refund, order, { adminId, by });
  return { refund, created: true };
}

/** Credits the wallet for a WALLET refund and marks it refunded. Safe to repeat. */
async function finishWalletRefund(refund, order, { adminId, by = '' } = {}) {
  await credit(order.userId, refund.amount, { type: 'refund', key: `refund:order:${order._id}`, orderNumber: order.orderNumber, note: `Refund for order ${order.orderNumber}`, by });
  refund.state = 'REFUNDED';
  refund.reference = 'FXH Wallet';
  refund.completedBy = adminId || refund.initiatedBy;
  refund.completedAt = new Date();
  await refund.save();
  const Order = require('../models/order');
  await Order.updateOne({ _id: order._id }, { $set: { paymentStatus: 'refunded', paymentLifecycle: 'REFUNDED', updatedAt: new Date() } });
  return refund;
}

const spend = (userId, amount, order) => change(userId, { key: `order:${order._id}`, type: 'spent', amount: -amount, orderNumber: order.orderNumber, note: `Paid for order ${order.orderNumber}` });

/** Gives back what an order took from the wallet (cancelled order). Safe to repeat. */
async function returnForOrder(order) {
  const amount = Number(order?.walletAmount) || 0;
  if (!amount || !order.userId) return { changed: false };
  return change(order.userId, { key: `order:${order._id}:back`, type: 'returned', amount, orderNumber: order.orderNumber, note: `Order ${order.orderNumber} was cancelled` });
}

function view(wallet, { staff = false } = {}) {
  return {
    balance: wallet?.balance || 0,
    entries: [...(wallet?.entries || [])].reverse().slice(0, 100).map(({ type, amount, balanceAfter, orderNumber, note, by, at }) => ({ type, amount, balanceAfter, orderNumber, note, at, ...(staff ? { by } : {}) })),
  };
}

module.exports = { WalletError, TOPUP_MIN, TOPUP_MAX, MAX_PENDING_TOPUPS, balanceOf, credit, spend, change, returnForOrder, view, topupAmount, refundOrderToWallet, finishWalletRefund };
