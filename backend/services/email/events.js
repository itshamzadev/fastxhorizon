/**
 * Business events → emails. Every function here is called AFTER the business
 * write succeeded and NEVER throws: an email problem can never fail or undo
 * an order, a payment decision or a refund. Each email has a deterministic
 * idempotency key, so repeating an event (retries, reconciler, double clicks)
 * never sends a second copy.
 *
 * Source of truth is always the stored record (order, submission, refund).
 * Nothing is invented: courier, tracking and delivery emails are only sent
 * after staff recorded them.
 */
const { orderBreakdown } = require('../../utils/orderCharges');
const path = require('path');
const { safeEnqueue } = require('./emailService');
const { notifyInternal, adminUrl } = require('./internalNotifier');
const { linkSignature } = require('./secureVars');
const { siteUrl, apiUrl, timezone, mask } = require('./config');
const { PAYMENT_STATUS_LABELS } = require('./templates/catalog');
const { money } = require('./templates/layout');
const { getSettings } = require('./settingsStore');

const STATUS_LABELS = {
  cancelled: 'Cancelled', pending: 'Order placed', processing: 'Processing', shipped: 'Dispatched', delivered: 'Delivered',
};

const FULFILLMENT_EVENTS = {
  packed: { template: 'order.packed', label: 'Packed', statusIndex: 4 },
  ready_for_dispatch: { template: 'order.ready_for_dispatch', label: 'Ready for dispatch', statusIndex: 4 },
  out_for_delivery: { template: 'order.out_for_delivery', label: 'Out for delivery', statusIndex: 8 },
  delivery_failed: { template: 'order.delivery_failed', label: 'Delivery attempt failed', statusIndex: null },
  returned: { template: 'order.returned', label: 'Returned', statusIndex: null },
};

function formatDateTime(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone(), day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date(date || Date.now()));
}

function orderStatusKey(order) {
  if (order.statusIndex < 0) return 'cancelled';
  const index = Number(order.statusIndex || 0);
  if (index >= 9) return 'delivered';
  if (index >= 5) return 'shipped';
  if (index > 0) return 'processing';
  return 'pending';
}

/** Outlook-safe product image: our media → JPEG variant; external https kept. */
function emailImageUrl(image) {
  const value = String(image || '').trim();
  if (!value) return '';
  const local = value.match(/^(?:https?:\/\/[^/]+)?\/media\/products\/([^/?#]+)$/);
  if (local) return `${apiUrl()}/media/variants/${encodeURIComponent(path.basename(local[1]))}?w=160&format=jpeg`;
  return /^https:\/\//i.test(value) ? value : '';
}

function orderViewUrl(order) {
  const sig = linkSignature('order-view', String(order._id));
  return sig ? `${siteUrl()}/orders/track?n=${encodeURIComponent(order.orderNumber)}&t=${sig}` : '';
}

function paymentMethodLabel(order, methodName = '') {
  if (order.paymentMethod === 'cod') return 'Cash on delivery';
  if (order.paymentMethod === 'manual') return methodName || 'Bank / wallet transfer';
  if (order.paymentMethod === 'wallet') return 'Wallet balance';
  return 'Online payment';
}

function firstName(name) {
  return String(name || '').trim().split(/\s+/)[0] || 'there';
}

function orderVars(order, extra = {}) {
  const items = (order.items || []).map((item) => ({
    name: item.name, sku: item.sku || '',
    variant: item.variantOptions && typeof item.variantOptions === 'object' ? Object.values(item.variantOptions).filter(Boolean).join(' / ') : '',
    quantity: item.quantity, unitPrice: item.price, lineTotal: Number(item.price) * Number(item.quantity), imageUrl: emailImageUrl(item.image),
  }));
  return {
    customerName: firstName(order.name), orderNumber: order.orderNumber, orderDate: formatDateTime(order.createdAt), items,
    ...orderBreakdown(order), currency: order.currency || 'PKR',
    paymentStatusLabel: PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus, paymentMethod: order.paymentMethod,
    paymentMethodLabel: paymentMethodLabel(order, extra.methodName),
    orderStatusLabel: extra.orderStatusLabel || STATUS_LABELS[orderStatusKey(order)] || 'Order placed',
    availabilityPending: order.availabilityStatus === 'PENDING_CONFIRMATION',
    courierName: order.courierName || '', trackingNumber: order.trackingNumber || '', trackingUrl: /^https:\/\//i.test(order.trackingUrl || '') ? order.trackingUrl : '',
    viewUrl: orderViewUrl(order), note: extra.note || '', previousTrackingNumber: extra.previousTrackingNumber || '',
  };
}

const related = (order, more = {}) => ({ orderId: order._id, orderNumber: order.orderNumber, userId: order.userId || null, ...more });

async function guard(name, fn) {
  try { return await fn(); } catch (error) { console.error(`Email event ${name} failed:`, error.message); return null; }
}

/* --------------------------------- Orders --------------------------------- */

async function orderPlaced(order, { methodName = '' } = {}) {
  return guard('orderPlaced', async () => {
    const eventAt = order.createdAt || new Date();
    await safeEnqueue({ templateId: 'order.placed', to: order.email, eventAt, idempotencyKey: `order:${order._id}:placed`, related: related(order), vars: orderVars(order, { methodName, orderStatusLabel: 'Order placed' }) });
    if (order.paymentMethod === 'cod') await sendInvoice(order, { eventAt, delayMs: 2 * 60_000 });
    const settings = await getSettings();
    const rows = [['Order', `#${order.orderNumber}`], ['Customer', `${order.name} (${mask(order.email)})`], ['Items', String((order.items || []).reduce((sum, item) => sum + item.quantity, 0))], ['Total', money(order.total, order.currency || 'PKR')], ['Payment', `${paymentMethodLabel(order, methodName)} — ${PAYMENT_STATUS_LABELS[order.paymentStatus] || order.paymentStatus}`], ['Availability', order.availabilityStatus === 'PENDING_CONFIRMATION' ? 'Needs supplier confirmation' : 'Confirmed']];
    const link = adminUrl(`/dashboard/orders/${order._id}`);
    await notifyInternal({ eventKey: 'internal.new_order', group: 'orders', dedupeKey: `order:${order._id}:new`, eventAt, title: `New order #${order.orderNumber}`, summary: `A new order was placed for ${money(order.total, order.currency || 'PKR')}.`, rows, link, linkLabel: 'Open order' });
    if (Number(order.total) >= Number(settings.highValueOrderThreshold || Infinity)) {
      await notifyInternal({ eventKey: 'internal.high_value_order', group: 'orders', dedupeKey: `order:${order._id}:high-value`, eventAt, tone: 'warning', title: `High-value order #${order.orderNumber}`, summary: `Order total ${money(order.total, order.currency || 'PKR')} is above the ${money(settings.highValueOrderThreshold)} threshold.`, rows, link, linkLabel: 'Open order' });
    }
    if (order.availabilityStatus === 'PENDING_CONFIRMATION') {
      await notifyInternal({ eventKey: 'internal.availability_issue', group: 'orders', dedupeKey: `order:${order._id}:needs-availability`, eventAt, tone: 'warning', title: `Supplier confirmation needed for #${order.orderNumber}`, summary: 'This order contains availability-based items. Confirm with the supplier and record the result on the order.', rows, link, linkLabel: 'Open order' });
    }
  });
}

/** Admin moved the order status (processing / shipped / delivered / cancelled). */
async function orderStatusChanged(order, from, to) {
  return guard('orderStatusChanged', async () => {
    const map = { processing: 'order.processing', shipped: 'order.dispatched', delivered: 'order.delivered', cancelled: 'order.cancelled' };
    const templateId = map[to];
    if (!templateId || from === to) return;
    await safeEnqueue({ templateId, to: order.email, idempotencyKey: `order:${order._id}:status:${to}`, related: related(order), vars: orderVars(order, { orderStatusLabel: STATUS_LABELS[to] }) });
  });
}

/** Staff-confirmed fulfilment milestone (packed, out for delivery, failed attempt, returned...). */
async function fulfillmentRecorded(order, code, { note = '', sequence = 0 } = {}) {
  return guard('fulfillmentRecorded', async () => {
    const definition = FULFILLMENT_EVENTS[code];
    if (!definition) return;
    // Failed attempts can repeat; every other milestone is emailed once.
    const key = code === 'delivery_failed' ? `order:${order._id}:delivery_failed:${sequence}` : `order:${order._id}:fulfillment:${code}`;
    await safeEnqueue({ templateId: definition.template, to: order.email, idempotencyKey: key, related: related(order), vars: orderVars(order, { orderStatusLabel: definition.label, note }) });
    if (code === 'returned') {
      await notifyInternal({ eventKey: 'internal.return_recorded', group: 'orders', dedupeKey: `order:${order._id}:returned`, tone: 'warning', title: `Return recorded for #${order.orderNumber}`, summary: 'An order was marked as returned. Check whether a refund applies.', rows: [['Order', `#${order.orderNumber}`], ['Total', money(order.total, order.currency || 'PKR')], ['Note', note]], link: adminUrl(`/dashboard/orders/${order._id}`) });
    }
  });
}

async function trackingUpdated(order, { previousTrackingNumber = '' } = {}) {
  return guard('trackingUpdated', async () => {
    if (!order.trackingNumber) return;
    await safeEnqueue({ templateId: 'order.tracking_updated', to: order.email, idempotencyKey: `order:${order._id}:tracking:${order.courierName}:${order.trackingNumber}`, related: related(order), vars: orderVars(order, { orderStatusLabel: STATUS_LABELS[orderStatusKey(order)], previousTrackingNumber }) });
  });
}

async function availabilityDecided(order, status) {
  return guard('availabilityDecided', async () => {
    if (status === 'CONFIRMED') {
      await safeEnqueue({ templateId: 'order.availability_confirmed', to: order.email, idempotencyKey: `order:${order._id}:availability:confirmed`, related: related(order), vars: orderVars(order) });
      return;
    }
    await safeEnqueue({ templateId: 'order.availability_unavailable', to: order.email, idempotencyKey: `order:${order._id}:availability:unavailable`, related: related(order), vars: orderVars(order) });
    await notifyInternal({ eventKey: 'internal.availability_issue', group: 'orders', dedupeKey: `order:${order._id}:unavailable`, tone: 'danger', title: `Items unavailable for #${order.orderNumber}`, summary: order.paymentStatus === 'verified' ? 'Availability could not be confirmed. A refund workflow was started for the verified payment.' : 'Availability could not be confirmed. No verified payment exists for this order.', rows: [['Order', `#${order.orderNumber}`], ['Total', money(order.total, order.currency || 'PKR')]], link: adminUrl(`/dashboard/orders/${order._id}`) });
  });
}

/* -------------------------------- Payments -------------------------------- */

function paymentVars(order, submission, extra = {}) {
  const reference = submission?.values?.[submission?.methodSnapshot?.referenceFieldId || 'transactionId'];
  return {
    customerName: firstName(order.name), orderNumber: order.orderNumber, amount: Number(submission?.amount ?? order.total), currency: order.currency || 'PKR',
    methodName: submission?.methodSnapshot?.name || paymentMethodLabel(order), reference: reference ? `••••${String(reference).slice(-4)}` : '',
    viewUrl: orderViewUrl(order), attempt: submission?.attempt || 1, ...extra,
  };
}

/** Proof submitted after checkout (first proof is acknowledged in the order email). */
async function paymentSubmitted(submission, order) {
  return guard('paymentSubmitted', async () => {
    const resubmitted = (submission.attempt || 1) > 1;
    await safeEnqueue({ templateId: resubmitted ? 'payment.resubmitted' : 'payment.submitted', to: order.email, idempotencyKey: `payment:${submission._id}:submitted`, related: related(order, { submissionId: submission._id }), vars: paymentVars(order, submission) });
    await notifyInternal({ eventKey: 'internal.payment_submitted', group: 'payments', dedupeKey: `payment:${submission._id}:submitted`, tone: 'warning', title: `Payment proof to verify — #${order.orderNumber}`, summary: `${submission.methodSnapshot?.name || 'Manual payment'} for ${money(submission.amount, order.currency || 'PKR')} is awaiting verification${resubmitted ? ` (attempt ${submission.attempt})` : ''}. Check the receiving account before approving.`, rows: [['Order', `#${order.orderNumber}`], ['Amount', money(submission.amount, order.currency || 'PKR')], ['Method', submission.methodSnapshot?.name || submission.methodKey]], link: adminUrl('/dashboard/payments'), linkLabel: 'Open payment reviews' });
  });
}

async function paymentDecided(submission, order, state) {
  return guard('paymentDecided', async () => {
    if (state === 'VERIFIED') {
      await safeEnqueue({ templateId: 'payment.approved', to: order.email, eventAt: submission.decidedAt || new Date(), idempotencyKey: `payment:${submission._id}:verified`, related: related(order, { submissionId: submission._id }), vars: paymentVars(order, submission) });
      const reference = submission?.values?.[submission?.methodSnapshot?.referenceFieldId || 'transactionId'] || '';
      await sendInvoice(order, { eventAt: submission.decidedAt || new Date(), paymentReference: reference });
      return;
    }
    await safeEnqueue({ templateId: 'payment.rejected', to: order.email, eventAt: submission.decidedAt || new Date(), idempotencyKey: `payment:${submission._id}:rejected`, related: related(order, { submissionId: submission._id }), vars: paymentVars(order, submission, { reason: submission.rejectionReason || '' }) });
    await notifyInternal({ eventKey: 'internal.payment_rejected', group: 'payments', dedupeKey: `payment:${submission._id}:rejected`, tone: 'danger', title: `Payment rejected — #${order.orderNumber}`, summary: 'A manual payment could not be verified and was rejected. The customer was asked to resubmit.', rows: [['Order', `#${order.orderNumber}`], ['Amount', money(submission.amount, order.currency || 'PKR')], ['Reason', submission.rejectionReason]], link: adminUrl('/dashboard/payments') });
  });
}

const refundMethodName = (method) => (method === 'WALLET' ? 'FXH Wallet' : method === 'PAYMENT_REVERSAL' ? 'Payment reversal' : 'Manual repayment');

async function refundInitiated(refund, order) {
  return guard('refundInitiated', async () => {
    const vars = { customerName: firstName(order.name), orderNumber: order.orderNumber, amount: refund.amount, currency: refund.currency || 'PKR', methodName: refundMethodName(refund.method), viewUrl: orderViewUrl(order) };
    await safeEnqueue({ templateId: 'refund.initiated', to: order.email, eventAt: refund.initiatedAt || new Date(), idempotencyKey: `refund:${refund._id}:initiated`, related: related(order, { refundId: refund._id }), vars });
    await notifyInternal({ eventKey: 'internal.refund_requested', group: 'payments', dedupeKey: `refund:${refund._id}:initiated`, tone: 'warning', title: `Refund started — #${order.orderNumber}`, summary: `A refund of ${money(refund.amount, refund.currency || 'PKR')} was started. Mark it completed only after the repayment has actually been made.`, rows: [['Order', `#${order.orderNumber}`], ['Amount', money(refund.amount, refund.currency || 'PKR')], ['Reason', refund.reason]], link: adminUrl(`/dashboard/orders/${order._id}`) });
  });
}

async function refundCompleted(refund, order) {
  return guard('refundCompleted', async () => {
    const vars = { customerName: firstName(order.name), orderNumber: order.orderNumber, amount: refund.amount, currency: refund.currency || 'PKR', methodName: refundMethodName(refund.method), refundReference: refund.method === 'WALLET' ? '' : refund.reference ? `••••${String(refund.reference).slice(-4)}` : '', viewUrl: orderViewUrl(order) };
    await safeEnqueue({ templateId: 'refund.completed', to: order.email, eventAt: refund.completedAt || new Date(), idempotencyKey: `refund:${refund._id}:completed`, related: related(order, { refundId: refund._id }), vars });
    const { issueCreditNote, formatDate } = require('./invoices');
    const { invoice } = await issueCreditNote(order, refund);
    await safeEnqueue({ templateId: 'billing.credit_note', to: order.email, eventAt: refund.completedAt || new Date(), idempotencyKey: `invoice:${invoice._id}:sent`, related: related(order, { refundId: refund._id, invoiceId: invoice._id }), attachments: [{ kind: 'invoice', ref: String(invoice._id) }], vars: { customerName: firstName(order.name), orderNumber: order.orderNumber, invoiceNumber: invoice.number, total: invoice.total, currency: invoice.currency, issuedDate: formatDate(invoice.issuedAt) } });
  });
}

/** Issues the invoice (once) and emails it from accounts@ with the PDF. */
async function sendInvoice(order, { eventAt = new Date(), delayMs = 0, paymentReference = '' } = {}) {
  const { issueInvoice, formatDate } = require('./invoices');
  const settings = await getSettings();
  // Invoices are only issued for orders that are part of email automation.
  if (!settings.active || (settings.activationCutoffAt && new Date(eventAt) < settings.activationCutoffAt)) return null;
  const { invoice } = await issueInvoice(order, { paymentReference });
  return safeEnqueue({
    templateId: 'billing.invoice', to: order.email, eventAt, runAt: delayMs ? new Date(Date.now() + delayMs) : null,
    idempotencyKey: `invoice:${invoice._id}:sent`, related: related(order, { invoiceId: invoice._id }), attachments: [{ kind: 'invoice', ref: String(invoice._id) }],
    vars: { customerName: firstName(order.name), orderNumber: order.orderNumber, invoiceNumber: invoice.number, total: invoice.total, currency: invoice.currency, issuedDate: formatDate(invoice.issuedAt), paymentStatusLabel: invoice.paymentStatus === 'PAID' ? 'Paid' : invoice.paymentStatus === 'PAYABLE ON DELIVERY' ? 'Payable on delivery' : 'Awaiting payment verification' },
  });
}

/* ------------------------------ Accounts --------------------------------- */

async function accountRegistered(user, { verifyToken, code, expiresMinutes }) {
  return guard('accountRegistered', async () => {
    await safeEnqueue({ templateId: 'account.welcome', to: user.email, idempotencyKey: `user:${user._id}:welcome`, related: { userId: user._id }, vars: { name: firstName(user.name), shopUrl: `${siteUrl()}/shop` } });
    if (verifyToken) await emailVerification(user, { verifyToken, code, expiresMinutes });
  });
}

async function emailVerification(user, { verifyToken, code, expiresMinutes }) {
  return guard('emailVerification', () => safeEnqueue({
    templateId: 'account.email_verification', to: user.email, idempotencyKey: `user:${user._id}:verify:${verifyToken.slice(0, 16)}`, related: { userId: user._id },
    expiresAt: new Date(Date.now() + expiresMinutes * 60_000),
    vars: { name: firstName(user.name), verifyUrl: `${siteUrl()}/verify-email?token=${verifyToken}`, code, expiresMinutes },
  }));
}

async function passwordResetRequested(user, { token, expiresMinutes }) {
  return guard('passwordResetRequested', () => safeEnqueue({
    templateId: 'account.password_reset', to: user.email, idempotencyKey: `user:${user._id}:reset:${token.slice(0, 16)}`, related: { userId: user._id },
    expiresAt: new Date(Date.now() + expiresMinutes * 60_000),
    vars: { name: firstName(user.name), resetUrl: `${siteUrl()}/reset-password?token=${token}`, expiresMinutes },
  }));
}

async function passwordChanged(user, changedAt = new Date()) {
  return guard('passwordChanged', () => safeEnqueue({
    templateId: 'account.password_changed', to: user.email, eventAt: changedAt, idempotencyKey: `user:${user._id}:password-changed:${new Date(changedAt).getTime()}`, related: { userId: user._id },
    vars: { name: firstName(user.name), changedAt: formatDateTime(changedAt), resetUrl: `${siteUrl()}/forgot-password` },
  }));
}

async function emailChanged(user, oldEmail, newEmail, changedAt = new Date()) {
  return guard('emailChanged', async () => {
    const base = { name: firstName(user.name), oldEmail: mask(oldEmail), newEmail: mask(newEmail), changedAt: formatDateTime(changedAt) };
    await safeEnqueue({ templateId: 'account.email_changed', to: oldEmail, eventAt: changedAt, idempotencyKey: `user:${user._id}:email-changed:${new Date(changedAt).getTime()}:old`, related: { userId: user._id }, vars: { ...base, audience: 'old' } });
    await safeEnqueue({ templateId: 'account.email_changed', to: newEmail, eventAt: changedAt, idempotencyKey: `user:${user._id}:email-changed:${new Date(changedAt).getTime()}:new`, related: { userId: user._id }, vars: { ...base, audience: 'new' } });
  });
}

/* -------------------------------- Support -------------------------------- */

async function supportMessageReceived(message) {
  return guard('supportMessageReceived', async () => {
    if (message.email) {
      await safeEnqueue({ templateId: 'support.acknowledgement', to: message.email, eventAt: message.createdAt, idempotencyKey: `support:${message._id}:ack`, related: { messageId: message._id, userId: message.userId || null }, vars: { name: firstName(message.name), reference: message.reference, topic: message.topic, excerpt: String(message.message || '').slice(0, 300) } });
    }
    await notifyInternal({ eventKey: 'internal.support_message', group: 'support', dedupeKey: `support:${message._id}:new`, eventAt: message.createdAt, title: `Customer message ${message.reference} — ${message.topic}`, summary: `${message.name} sent a message${message.orderNumber ? ` about order ${message.orderNumber}` : ''}. Reply from Customer Messages (sent from info@).`, rows: [['Reference', message.reference], ['Topic', message.topic], ['Contact', message.email ? mask(message.email) : 'Phone only'], ['Product', message.product?.sku || '']], link: adminUrl(`/dashboard/messages?open=${message._id}`), linkLabel: 'Open message' });
  });
}

/* ------------------------------- Inventory ------------------------------- */

/** Low / out-of-stock alerts after a sale; grouped per product by cooldown. */
async function stockLevelChanged(product) {
  return guard('stockLevelChanged', async () => {
    if (!product || ['AVAILABILITY_BASED', 'AVAILABILITY', 'SUPPLIER_BASED'].includes(product.inventoryMode)) return;
    const settings = await getSettings();
    const stock = Number(product.stock || 0);
    const threshold = Number(settings.lowStockThreshold ?? 2);
    if (stock > threshold) return;
    const out = stock <= 0;
    await notifyInternal({ eventKey: 'internal.stock_alert', group: 'inventory', alertKey: `stock:${product._id}:${out ? 'out' : 'low'}`, tone: out ? 'danger' : 'warning', title: `${out ? 'Out of stock' : 'Low stock'}: ${product.name}`, summary: out ? 'This product has sold out and is no longer purchasable.' : `Only ${stock} left (threshold ${threshold}).`, rows: [['SKU', product.sku || ''], ['Stock', String(stock)]], link: adminUrl(`/dashboard/products/${product._id}`), linkLabel: 'Open product' });
  });
}

/* ------------------------- Database & system ----------------------------- */

async function databaseEvent({ kind, title, summary, rows = [], critical = false, dedupeKey }) {
  return guard('databaseEvent', () => notifyInternal({ eventKey: 'internal.database', group: 'database', dedupeKey: dedupeKey || `db:${kind}:${Date.now()}`, tone: critical ? 'danger' : kind.includes('success') || kind.includes('completed') ? 'success' : 'warning', title, summary, rows, critical, link: adminUrl('/dashboard/system/database'), linkLabel: 'Open Database & Updates' }));
}

/** Database release, rollback and backup jobs: one alert per finished job. */
function databaseJobFinished(job) {
  if (!job || !['completed', 'failed'].includes(job.status)) return Promise.resolve();
  const labels = { apply: 'Database release', rollback: 'Database rollback', backup: 'Database backup' };
  const label = labels[job.type] || 'Database job';
  const failed = job.status === 'failed';
  const rows = [['Job', label], ['Status', failed ? 'Failed' : 'Completed'], ['Started by', mask(job.startedBy?.email || '')], ['Finished', formatDateTime(job.finishedAt || new Date())]];
  if (job.releaseId) rows.splice(1, 0, ['Release', String(job.releaseId)]);
  if (failed && job.error) rows.push(['Error', String(job.error).slice(0, 200)]);
  return databaseEvent({
    kind: `${job.type}_${failed ? 'failed' : 'completed'}`, critical: failed && job.type !== 'backup',
    title: `${label} ${failed ? 'failed' : 'completed'}`,
    summary: failed ? `${label} did not finish. Open Database & Updates for details before trying again.` : `${label} finished successfully.`,
    rows, dedupeKey: `db-job:${job._id}:${job.status}`,
  });
}

async function securityEvent({ title, summary, rows = [], alertKey }) {
  return guard('securityEvent', () => notifyInternal({ eventKey: 'internal.security', group: 'security', alertKey: alertKey || `security:${title}`, tone: 'danger', title, summary, rows, critical: true, link: adminUrl('/dashboard/settings') }));
}

async function systemEvent({ title, summary, rows = [], alertKey, critical = false }) {
  return guard('systemEvent', () => notifyInternal({ eventKey: 'internal.system', group: 'system', alertKey: alertKey || `system:${title}`, tone: 'danger', title, summary, rows, critical, link: adminUrl('/dashboard/system/email') }));
}

module.exports = {
  FULFILLMENT_EVENTS, orderVars, orderViewUrl, emailImageUrl, formatDateTime, orderStatusKey,
  orderPlaced, orderStatusChanged, fulfillmentRecorded, trackingUpdated, availabilityDecided,
  paymentSubmitted, paymentDecided, refundInitiated, refundCompleted, sendInvoice,
  accountRegistered, emailVerification, passwordResetRequested, passwordChanged, emailChanged,
  supportMessageReceived, stockLevelChanged, databaseEvent, databaseJobFinished, securityEvent, systemEvent,
};
