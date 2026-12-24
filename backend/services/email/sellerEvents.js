/**
 * Marketplace seller events → seller emails.
 *
 * Rules (same as events.js, plus seller isolation):
 *   - called only AFTER the business write succeeded; never throws, so an
 *     email problem can never fail or undo a seller, product, order or
 *     finance action
 *   - one deterministic idempotency key per real event (seller:<event>:<key>),
 *     so retries, double clicks and reruns never send a second copy
 *   - the recipient is always the CURRENT account email of the user who owns
 *     the store (or the applicant). Never the store's public contact email,
 *     never a customer, never an address taken from the request. If the store
 *     and the user do not match, nothing is sent.
 *   - no customer names, phone numbers or addresses; bank data only masked
 *   - seller email is OFF unless Email Management → Seller Emails is
 *     activated and the event's automation is switched on (default off); the
 *     gate in emailService also enforces the seller activation cutoff, so
 *     past events are never emailed.
 */
const Merchant = require('../../models/merchant');
const User = require('../../models/user');
const { safeEnqueue } = require('./emailService');
const { getSettings } = require('./settingsStore');
const { isAutomationEnabled } = require('./automations');
const { siteUrl } = require('./config');

const pkr = (minor) => {
  const value = Number(minor);
  if (!Number.isSafeInteger(value)) return '';
  return require('../marketplace/money').formatPkr(value);
};
const clip = (text, max = 500) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);
const firstName = (name) => String(name || '').trim().split(/\s+/)[0] || 'there';
const shortRef = (id) => `APP-${String(id || '').slice(-6).toUpperCase()}`;
const time = (date) => new Date(date || Date.now()).getTime();

function formatDateTime(date) {
  return require('./events').formatDateTime(date);
}

function formatDate(date) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-GB', { timeZone: require('./config').timezone(), day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(date));
}

async function guard(name, fn) {
  try { return await fn(); } catch (error) { console.error(`Seller email ${name} failed:`, error.message); return { status: 'error', reason: error.message }; }
}

/**
 * The only way a seller email finds its recipient. With a merchant, the
 * owner of that (third-party) store; a userId, when also given, must be that
 * owner. Without a merchant (applicants), the given user.
 */
async function sellerRecipient({ merchantId = null, userId = null }) {
  let merchant = null;
  if (merchantId) {
    merchant = await Merchant.findById(merchantId).select('ownerUserId displayName name kind').lean();
    if (!merchant || merchant.kind !== 'third_party' || !merchant.ownerUserId) return null;
    if (userId && String(merchant.ownerUserId) !== String(userId)) return null;
  }
  const ownerId = merchant ? merchant.ownerUserId : userId;
  if (!ownerId) return null;
  const user = await User.findById(ownerId).select('name email').lean();
  if (!user?.email) return null;
  return { user, merchant };
}

/**
 * Queues one seller email. `key` must identify the real business event
 * (e.g. the withdrawal id + new status), never a send attempt.
 */
async function sendSeller(eventKey, { merchantId = null, userId = null, key, path = '/seller', vars = {}, eventAt = new Date() }) {
  return guard(eventKey, async () => {
    if (!key) throw new Error('seller email key missing');
    // Cheap exits before any lookup: seller email off or event switched off.
    const settings = await getSettings();
    if (!settings.active || !settings.sellerActive) return { status: 'skipped', reason: 'seller_email_inactive' };
    if (!isAutomationEnabled(settings, eventKey)) return { status: 'skipped', reason: 'automation_disabled' };
    const recipient = await sellerRecipient({ merchantId, userId });
    if (!recipient) return { status: 'skipped', reason: 'no_seller_recipient' };
    const { user, merchant } = recipient;
    const safePath = String(path || '/seller').startsWith('/seller') ? path : '/seller';
    return safeEnqueue({
      templateId: eventKey, to: user.email, eventAt,
      idempotencyKey: `seller:${eventKey}:${key}`,
      related: { sellerUserId: user._id, merchantId: merchant?._id || null, userId: user._id },
      vars: { storeName: merchant?.displayName || merchant?.name || '', ...vars, sellerName: firstName(user.name), dashboardUrl: `${siteUrl()}${safePath}` },
    });
  });
}

/* ------------------------------ lifecycle ------------------------------ */

function applicationSubmitted(application) {
  return sendSeller('seller.application_received', {
    userId: application.userId, key: `app:${application._id}:${application.status}:${time(application.submittedAt)}`, path: '/seller/onboarding', eventAt: application.submittedAt,
    vars: { storeName: application.store?.name || '', reference: shortRef(application._id), submittedAt: formatDateTime(application.submittedAt), resubmitted: application.status === 'resubmitted' },
  });
}

const APPLICATION_EVENTS = {
  start_review: 'seller.application_under_review',
  request_documents: 'seller.documents_required',
  approve: 'seller.application_approved',
  reject: 'seller.application_rejected',
};

function applicationDecided(application, action, { merchantId = null, publicNote = '' } = {}) {
  const eventKey = APPLICATION_EVENTS[action];
  if (!eventKey) return Promise.resolve({ status: 'skipped', reason: 'no_email_for_action' });
  return sendSeller(eventKey, {
    // Before approval there is no store: the applicant's account is used.
    merchantId: action === 'approve' ? merchantId : null, userId: application.userId,
    key: `app:${application._id}:${action}:${(application.history || []).length}`,
    path: action === 'approve' ? '/seller' : '/seller/onboarding',
    vars: { storeName: application.store?.name || '', reference: shortRef(application._id), reason: clip(publicNote), itemLabel: action === 'request_documents' ? 'Application' : '' },
  });
}

function documentNeedsAttention(doc, { label = '', note = '' } = {}) {
  return sendSeller('seller.documents_required', {
    userId: doc.userId, key: `doc:${doc._id}:${doc.status}:${(doc.history || []).length}`, path: doc.merchantId ? '/seller/documents' : '/seller/onboarding',
    vars: { itemLabel: clip(label, 120), reason: clip(note) },
  });
}

function bankDecided(bank, decision, note = '') {
  if (decision === 'verify') {
    return sendSeller('seller.verification_completed', {
      merchantId: bank.merchantId || null, userId: bank.userId, key: `bank:${bank._id}:verified`, path: bank.merchantId ? '/seller/finance' : '/seller/onboarding',
      vars: { bankName: clip(bank.bankName, 100), accountMasked: bank.accountNumberMasked || '' },
    });
  }
  return sendSeller('seller.documents_required', {
    merchantId: bank.merchantId || null, userId: bank.userId, key: `bank:${bank._id}:rejected`, path: bank.merchantId ? '/seller/finance' : '/seller/onboarding',
    vars: { itemLabel: 'Payout bank account', reason: clip(note) },
  });
}

function storeCreatedByAdmin(merchant) {
  return sendSeller('seller.store_activated', { merchantId: merchant._id, key: `merchant:${merchant._id}:created`, path: '/seller' });
}

const STORE_STATUS_LABELS = { restricted: 'Restricted', suspended: 'Suspended', terminated: 'Closed' };

function storeStatusChanged(merchant, from, to, reason = '') {
  const key = `merchant:${merchant._id}:${to}:${time(merchant.updatedAt)}`;
  if (to === 'active') {
    const eventKey = from === 'pending' ? 'seller.store_activated' : 'seller.store_reactivated';
    return sendSeller(eventKey, { merchantId: merchant._id, key, path: '/seller' });
  }
  if (!STORE_STATUS_LABELS[to]) return Promise.resolve({ status: 'skipped', reason: 'no_email_for_status' });
  return sendSeller('seller.store_suspended', { merchantId: merchant._id, key, path: '/seller', vars: { statusLabel: STORE_STATUS_LABELS[to], reason: clip(reason) } });
}

/* ------------------------------- products ------------------------------- */

function productSubmitted(product, merchantId) {
  return sendSeller('seller.product_submitted', {
    merchantId, key: `product:${product._id}:submitted:${time(product.submittedForReviewAt)}`, path: `/seller/products/${product._id}`, eventAt: product.submittedForReviewAt,
    vars: { productName: clip(product.name, 160), submittedAt: formatDateTime(product.submittedForReviewAt) },
  });
}

function productDecided(product, updated, action, note = '') {
  let eventKey = null;
  const vars = { productName: clip(product.name, 160), reason: clip(note), changes: false };
  if (action === 'approve') eventKey = updated.approvalStatus === 'published' ? 'seller.product_published' : 'seller.product_approved';
  else if (action === 'publish') eventKey = 'seller.product_published';
  else if (action === 'reject') eventKey = 'seller.product_rejected';
  else if (action === 'request_changes') eventKey = 'seller.product_revision_required';
  else if (action === 'approve_revision') { eventKey = 'seller.product_approved'; vars.changes = true; }
  else if (action === 'reject_revision') { eventKey = 'seller.product_rejected'; vars.changes = true; }
  if (!eventKey) return Promise.resolve({ status: 'skipped', reason: 'no_email_for_action' });
  return sendSeller(eventKey, { merchantId: updated.merchantId || product.merchantId, key: `product:${product._id}:${action}:${time(updated.updatedAt)}`, path: `/seller/products/${product._id}`, vars });
}

/* -------------------------------- orders -------------------------------- */

function itemsSummary(lines = []) {
  const text = lines.slice(0, 5).map((line) => `${line.quantity} × ${clip(line.name, 80)}`).join('; ');
  return lines.length > 5 ? `${text}; and ${lines.length - 5} more` : text;
}

/** A sub-order the seller can now prepare (COD at once, others after payment). */
function newOrder(sub) {
  if (sub.merchantKind !== 'third_party' || sub.status !== 'confirmed') return Promise.resolve({ status: 'skipped', reason: 'not_ready' });
  return sendSeller('seller.order_new', {
    merchantId: sub.merchantId, key: `suborder:${sub._id}:new`, path: `/seller/orders/${sub._id}`,
    vars: { orderNumber: sub.subOrderNumber, itemsSummary: itemsSummary(sub.lines), paymentLabel: sub.paymentMethod === 'cod' ? 'Cash on delivery' : 'Paid — verified by FASTXHORIZON', netAmount: pkr(sub.sellerNetMinor), dispatchBy: formatDate(sub.dispatchBy) },
  });
}

const FULFILMENT_LABELS = { processing: 'Processing', ready_to_dispatch: 'Ready to dispatch', shipped: 'Shipped', in_transit: 'In transit' };
const RETURN_LABELS = { return_requested: 'Return requested', returned: 'Returned', refunded: 'Refunded', requested: 'Return requested', approved: 'Return approved', rejected: 'Return rejected', received: 'Return received' };

/**
 * Sub-order status changes. The seller is not emailed about a change they
 * made themselves (they see it on screen); admin and system changes are.
 */
function orderStatusChanged(updated, to, actor = {}, note = '') {
  if (updated.merchantKind !== 'third_party' || actor.type === 'seller') return Promise.resolve({ status: 'skipped', reason: 'not_emailed' });
  const key = `suborder:${updated._id}:status:${to}:${(updated.history || []).length}`;
  const base = { merchantId: updated.merchantId, key, path: `/seller/orders/${updated._id}` };
  const orderNumber = updated.subOrderNumber;
  if (to === 'cancelled') return sendSeller('seller.order_cancelled', { ...base, vars: { orderNumber, reason: clip(note) } });
  if (to === 'delivered' || to === 'failed_delivery') return sendSeller('seller.order_delivery', { ...base, vars: { orderNumber, statusLabel: to === 'delivered' ? 'Delivered' : 'Delivery failed', failed: to === 'failed_delivery', reason: clip(note) } });
  if (RETURN_LABELS[to]) return sendSeller('seller.order_return', { ...base, vars: { orderNumber, statusLabel: RETURN_LABELS[to], reason: clip(note) } });
  if (FULFILMENT_LABELS[to]) {
    const shipment = (updated.shipments || []).filter((item) => item.trackingNumber).pop();
    return sendSeller('seller.order_fulfilment', { ...base, vars: { orderNumber, statusLabel: FULFILMENT_LABELS[to], courierName: shipment?.courierName || '', trackingNumber: shipment?.trackingNumber || '' } });
  }
  return Promise.resolve({ status: 'skipped', reason: 'no_email_for_status' });
}

function returnRequested(sub, line, { quantity = 1, reason = '' } = {}) {
  return sendSeller('seller.order_return', {
    merchantId: sub.merchantId, key: `suborder:${sub._id}:return:${(sub.returnRequests || []).length}`, path: `/seller/orders/${sub._id}`,
    vars: { orderNumber: sub.subOrderNumber, statusLabel: 'Return requested', itemLabel: `${quantity} × ${clip(line?.name, 80)}`, returnReason: clip(String(reason).replace(/_/g, ' '), 80) },
  });
}

function returnDecided(sub, returnId, status, note = '') {
  return sendSeller('seller.order_return', {
    merchantId: sub.merchantId, key: `suborder:${sub._id}:return:${returnId}:${status}`, path: `/seller/orders/${sub._id}`,
    vars: { orderNumber: sub.subOrderNumber, statusLabel: RETURN_LABELS[status] || 'Return updated', reason: clip(note) },
  });
}

/* -------------------------------- money --------------------------------- */

async function earningsRecorded(sellerOrderId) {
  return guard('earningsRecorded', async () => {
    const SellerOrder = require('../../models/sellerOrder');
    const LedgerEntry = require('../../models/ledgerEntry');
    const sub = await SellerOrder.findById(sellerOrderId).lean();
    if (!sub || sub.merchantKind !== 'third_party' || !sub.earningsRecordedAt) return { status: 'skipped', reason: 'not_recorded' };
    const rows = await LedgerEntry.aggregate([{ $match: { sellerOrderId: sub._id, bucket: 'pending' } }, { $group: { _id: '$type', total: { $sum: '$amountMinor' } } }]);
    const by = Object.fromEntries(rows.map((row) => [row._id, row.total]));
    const net = rows.reduce((sum, row) => sum + row.total, 0);
    const other = net - (by.sale || 0) - (by.commission || 0);
    return sendSeller('seller.settlement_pending', {
      merchantId: sub.merchantId, key: `suborder:${sub._id}:earnings`, path: '/seller/finance', eventAt: sub.earningsRecordedAt,
      vars: { orderNumber: sub.subOrderNumber, saleAmount: pkr(by.sale || 0), commissionAmount: pkr(Math.abs(by.commission || 0)), deductionsAmount: other ? pkr(other) : '', netAmount: pkr(net), holdUntil: formatDate(sub.holdUntil) },
    });
  });
}

function earningsReleased(sub, amountMinor, releasedAt = new Date()) {
  return sendSeller('seller.settlement_released', {
    merchantId: sub.merchantId, key: `suborder:${sub._id}:released`, path: '/seller/finance', eventAt: releasedAt,
    vars: { orderNumber: sub.subOrderNumber, amount: pkr(amountMinor) },
  });
}

function refundRecorded(sub, line, { refundKey, amountMinor, commissionMinor }) {
  return sendSeller('seller.commission', {
    merchantId: sub.merchantId, key: `refund:${sub._id}:${refundKey}`, path: '/seller/finance',
    vars: { orderNumber: sub.subOrderNumber, itemLabel: clip(line?.name, 120), refundAmount: pkr(amountMinor), commissionAmount: pkr(commissionMinor || 0) },
  });
}

function withdrawalRequested(request) {
  return sendSeller('seller.withdrawal_requested', {
    merchantId: request.merchantId, key: `wd:${request._id}:requested`, path: '/seller/finance', eventAt: request.createdAt,
    vars: { amount: pkr(request.amountMinor), bankName: clip(request.bankSnapshot?.bankName, 100), accountMasked: request.bankSnapshot?.accountNumberMasked || '' },
  });
}

const WITHDRAWAL_EVENTS = {
  approved: 'seller.withdrawal_approved', rejected: 'seller.withdrawal_rejected', paid: 'seller.withdrawal_completed', failed: 'seller.withdrawal_failed', reversed: 'seller.withdrawal_failed',
};

function withdrawalStatusChanged(updated, note = '') {
  const eventKey = WITHDRAWAL_EVENTS[updated.status];
  if (!eventKey) return Promise.resolve({ status: 'skipped', reason: 'no_email_for_status' });
  const reference = String(updated.transactionReference || '');
  return sendSeller(eventKey, {
    merchantId: updated.merchantId, key: `wd:${updated._id}:${updated.status}`, path: '/seller/finance',
    vars: {
      amount: pkr(updated.amountMinor), reason: clip(note), statusLabel: updated.status === 'reversed' ? 'Bank payment returned' : 'Withdrawal failed',
      bankName: clip(updated.bankSnapshot?.bankName, 100), accountMasked: updated.bankSnapshot?.accountNumberMasked || '',
      reference: reference ? `••••${reference.slice(-4)}` : '',
    },
  });
}

/* ------------------------------- support -------------------------------- */

const ticketVars = (ticket) => ({ ticketNumber: ticket.ticketNumber, subject: clip(ticket.subject, 160) });

function ticketCreated(ticket) {
  return sendSeller('seller.ticket_received', { merchantId: ticket.merchantId || null, userId: ticket.userId, key: `ticket:${ticket._id}:created`, path: `/seller/support/${ticket._id}`, vars: ticketVars(ticket) });
}

function ticketAnswered(ticket) {
  const closed = ['resolved', 'closed'].includes(ticket.status);
  return sendSeller(closed ? 'seller.ticket_resolved' : 'seller.ticket_replied', {
    merchantId: ticket.merchantId || null, userId: ticket.userId, key: `ticket:${ticket._id}:message:${(ticket.messages || []).length}`, path: `/seller/support/${ticket._id}`,
    vars: { ...ticketVars(ticket), statusLabel: ticket.status === 'closed' ? 'Closed' : 'Resolved' },
  });
}

function ticketReopened(ticket) {
  return sendSeller('seller.ticket_reopened', { merchantId: ticket.merchantId || null, userId: ticket.userId, key: `ticket:${ticket._id}:reopened:${(ticket.messages || []).length}`, path: `/seller/support/${ticket._id}`, vars: ticketVars(ticket) });
}

/* --------------------------- agreements & security --------------------- */

/**
 * A policy whose version changed is announced once per store and version.
 * Closed (terminated) stores are not emailed.
 */
async function agreementsUpdated(beforePolicies = [], afterPolicies = []) {
  return guard('agreementsUpdated', async () => {
    const previous = new Map((beforePolicies || []).map((policy) => [policy.key, policy.version]));
    const changed = (afterPolicies || []).filter((policy) => previous.has(policy.key) && previous.get(policy.key) !== policy.version);
    if (!changed.length) return { queued: 0 };
    const settings = await getSettings();
    if (!settings.active || !settings.sellerActive || !isAutomationEnabled(settings, 'seller.agreement_updated')) return { queued: 0, skipped: 'seller_email_inactive' };
    const merchants = await Merchant.find({ kind: 'third_party', status: { $in: ['active', 'restricted', 'suspended'] }, ownerUserId: { $ne: null } }).select('_id').limit(10000).lean();
    let queued = 0;
    for (const policy of changed) {
      for (const merchant of merchants) {
        // eslint-disable-next-line no-await-in-loop
        const result = await sendSeller('seller.agreement_updated', {
          merchantId: merchant._id, key: `agreement:${policy.key}:${policy.version}:${merchant._id}`, path: '/seller',
          vars: { policyTitle: clip(policy.title, 160), version: clip(policy.version, 20), previousVersion: clip(previous.get(policy.key), 20) },
        });
        if (result?.status === 'queued') queued += 1;
      }
    }
    return { queued };
  });
}

function bankChangeSubmitted(account) {
  return sendSeller('seller.security_alert', {
    merchantId: account.merchantId, userId: account.userId, key: `bank-change:${account._id}`, path: '/seller/finance', eventAt: account.createdAt,
    vars: {
      alertTitle: 'New payout bank account submitted', at: formatDateTime(account.createdAt),
      alertText: 'A new payout bank account was submitted for your store. Payouts keep going to your current verified account until our team verifies the new one.',
      bankName: clip(account.bankName, 100), accountMasked: account.accountNumberMasked || '',
    },
  });
}

module.exports = {
  sendSeller, sellerRecipient,
  applicationSubmitted, applicationDecided, documentNeedsAttention, bankDecided, storeCreatedByAdmin, storeStatusChanged,
  productSubmitted, productDecided,
  newOrder, orderStatusChanged, returnRequested, returnDecided,
  earningsRecorded, earningsReleased, refundRecorded, withdrawalRequested, withdrawalStatusChanged,
  ticketCreated, ticketAnswered, ticketReopened,
  agreementsUpdated, bankChangeSubmitted,
};
