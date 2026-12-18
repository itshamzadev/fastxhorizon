const crypto = require('crypto');
const Merchant = require('../../models/merchant');
const SellerBankAccount = require('../../models/sellerBankAccount');
const WithdrawalRequest = require('../../models/withdrawalRequest');
const { FinanceError, post, balances } = require('./ledger');
const { getSettings, isEnabled } = require('./settings');
const { assertMinor } = require('./money');

const LOCK_MS = 30_000;

/**
 * Per-merchant mutual exclusion for balance-reducing operations. MongoDB
 * runs standalone here (no multi-document transactions), so the check
 * "available >= amount" and the reservation entries are serialised per
 * merchant with an expiring lock on the merchant document.
 */
async function withMerchantLock(merchantId, fn) {
  const token = crypto.randomUUID();
  const now = new Date();
  const locked = await Merchant.findOneAndUpdate(
    { _id: merchantId, $or: [{ 'financeLock.token': null }, { 'financeLock.expiresAt': { $lt: now } }] },
    { $set: { 'financeLock.token': token, 'financeLock.expiresAt': new Date(now.getTime() + LOCK_MS) } },
    { new: true },
  );
  if (!locked) throw new FinanceError('Another balance operation is in progress. Try again in a moment.', 409, 'finance_busy');
  try {
    return await fn(locked);
  } finally {
    await Merchant.updateOne({ _id: merchantId, 'financeLock.token': token }, { $set: { 'financeLock.token': null, 'financeLock.expiresAt': null } });
  }
}

function view(request) {
  return {
    id: String(request._id), amountMinor: request.amountMinor, currency: request.currency, status: request.status,
    bank: request.bankSnapshot, transactionReference: request.transactionReference, sellerNote: request.sellerNote,
    history: (request.history || []).map(({ status, actor, note, at }) => ({ status, actor, note, at })),
    createdAt: request.createdAt, paidAt: request.paidAt,
  };
}

async function requestWithdrawal({ merchantId, amountMinor, idempotencyKey, note = '', actorEmail = '' }) {
  if (!(await isEnabled('sellerWithdrawalsEnabled'))) throw new FinanceError('Withdrawals are not open yet.', 403, 'feature_disabled');
  assertMinor(amountMinor);
  if (amountMinor <= 0) throw new FinanceError('Enter an amount greater than zero.', 400, 'validation_error');
  const key = String(idempotencyKey || '').trim();
  if (!/^[\w-]{8,120}$/.test(key)) throw new FinanceError('A request key is required.', 400, 'validation_error');

  const existing = await WithdrawalRequest.findOne({ merchantId, idempotencyKey: key }).lean();
  if (existing) return { request: existing, replay: true };

  const merchant = await Merchant.findById(merchantId).lean();
  if (!merchant || merchant.kind !== 'third_party' || !merchant.withdrawalsApplicable) throw new FinanceError('Withdrawals are not applicable to this store.', 403, 'forbidden');
  if (merchant.status !== 'active') throw new FinanceError('Withdrawals are unavailable while the store is not active.', 403, 'forbidden');
  const bank = await SellerBankAccount.findOne({ merchantId, status: 'verified' }).lean();
  if (!bank) throw new FinanceError('A verified bank account is required before withdrawing.', 409, 'bank_unverified');
  const settings = await getSettings();
  if (amountMinor < (Number(settings.minimumWithdrawalMinor) || 0)) throw new FinanceError('The amount is below the minimum withdrawal.', 400, 'validation_error');

  return withMerchantLock(merchantId, async () => {
    const replay = await WithdrawalRequest.findOne({ merchantId, idempotencyKey: key }).lean();
    if (replay) return { request: replay, replay: true };
    const balance = await balances(merchantId);
    if (amountMinor > balance.available) throw new FinanceError('The amount is more than your available balance.', 409, 'insufficient_balance');
    let request;
    try {
      request = await WithdrawalRequest.create({
        merchantId, amountMinor, bankAccountId: bank._id, idempotencyKey: key, sellerNote: String(note || '').slice(0, 500),
        bankSnapshot: { bankName: bank.bankName, accountHolderName: bank.accountHolderName, accountNumberMasked: bank.accountNumberMasked, ibanMasked: bank.ibanMasked },
        history: [{ status: 'requested', actor: 'seller', actorEmail }],
      });
    } catch (error) {
      if (error?.code === 11000) throw new FinanceError('You already have a withdrawal request in progress.', 409, 'withdrawal_open');
      throw error;
    }
    const base = { merchantId, withdrawalId: request._id, type: 'withdrawal_reserve', description: 'Withdrawal requested' };
    await post([
      { ...base, bucket: 'available', amountMinor: -amountMinor, idempotencyKey: `wd:${request._id}:reserve:out` },
      { ...base, bucket: 'reserved', amountMinor, idempotencyKey: `wd:${request._id}:reserve:in` },
    ]);
    return { request: request.toObject(), replay: false };
  });
}

const TRANSITIONS = {
  review: { from: ['requested'], to: 'under_review' },
  approve: { from: ['requested', 'under_review'], to: 'approved' },
  processing: { from: ['approved'], to: 'processing' },
  paid: { from: ['approved', 'processing'], to: 'paid' },
  reject: { from: ['requested', 'under_review', 'approved'], to: 'rejected' },
  fail: { from: ['processing'], to: 'failed' },
  reverse: { from: ['paid'], to: 'reversed' },
};

/** Admin status change; ledger movements are posted with idempotent keys. */
async function transition({ withdrawalId, action, admin, note = '', transactionReference = '' }) {
  const rule = TRANSITIONS[action];
  if (!rule) throw new FinanceError('Unknown action.', 400, 'validation_error');
  if (action === 'paid' && !String(transactionReference || '').trim()) throw new FinanceError('Record the bank transaction reference.', 400, 'validation_error');
  if (['reject', 'fail', 'reverse'].includes(action) && String(note || '').trim().length < 5) throw new FinanceError('A reason is required.', 400, 'validation_error');
  const set = { status: rule.to, decidedBy: admin?._id || null };
  if (action === 'paid') { set.transactionReference = String(transactionReference).trim().slice(0, 120); set.paidAt = new Date(); }
  if (note) set.adminNotes = String(note).slice(0, 2000);
  const updated = await WithdrawalRequest.findOneAndUpdate(
    { _id: withdrawalId, status: { $in: rule.from } },
    { $set: set, $push: { history: { status: rule.to, actor: 'admin', actorEmail: admin?.email || '', note: String(note || '').slice(0, 1000) } } },
    { new: true },
  );
  if (!updated) throw new FinanceError('This request is not in a state that allows that action.', 409, 'invalid_state');
  const base = { merchantId: updated.merchantId, withdrawalId: updated._id, createdByType: 'admin', createdById: admin?._id || null, createdByEmail: admin?.email || '' };
  const amount = updated.amountMinor;
  if (action === 'paid') {
    await post([
      { ...base, type: 'withdrawal_paid', bucket: 'reserved', amountMinor: -amount, idempotencyKey: `wd:${updated._id}:paid:out`, description: `Paid, ref ${set.transactionReference}` },
      { ...base, type: 'withdrawal_paid', bucket: 'paid_out', amountMinor: amount, idempotencyKey: `wd:${updated._id}:paid:in`, description: `Paid, ref ${set.transactionReference}` },
    ]);
  } else if (action === 'reject' || action === 'fail') {
    await post([
      { ...base, type: 'withdrawal_release', bucket: 'reserved', amountMinor: -amount, idempotencyKey: `wd:${updated._id}:release:out`, description: `Withdrawal ${rule.to}` },
      { ...base, type: 'withdrawal_release', bucket: 'available', amountMinor: amount, idempotencyKey: `wd:${updated._id}:release:in`, description: `Withdrawal ${rule.to}` },
    ]);
  } else if (action === 'reverse') {
    await post([
      { ...base, type: 'withdrawal_reversal', bucket: 'paid_out', amountMinor: -amount, idempotencyKey: `wd:${updated._id}:reverse:out`, reason: note, description: 'Bank payment returned' },
      { ...base, type: 'withdrawal_reversal', bucket: 'available', amountMinor: amount, idempotencyKey: `wd:${updated._id}:reverse:in`, reason: note, description: 'Bank payment returned' },
    ]);
  }
  return updated.toObject();
}

module.exports = { withMerchantLock, requestWithdrawal, transition, view, TRANSITIONS };
