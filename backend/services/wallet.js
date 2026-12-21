const Wallet = require('../models/wallet');

const MAX_CREDIT = 500_000;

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
    { new: true },
  ).lean();
  if (updated) return { changed: true, balance: updated.balance };
  if (await Wallet.exists({ userId, 'entries.key': key })) return { changed: false, balance: await balanceOf(userId) };
  throw new WalletError(409, 'The wallet does not have enough money.', 'wallet_low');
}

const credit = async (userId, amount, details) => {
  if (!whole(amount)) throw new WalletError(400, `Enter a whole amount between 1 and ${MAX_CREDIT.toLocaleString('en-PK')}.`);
  return change(userId, { type: 'credit', ...details, amount });
};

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

module.exports = { WalletError, balanceOf, credit, spend, change, returnForOrder, view };
