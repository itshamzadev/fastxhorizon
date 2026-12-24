/**
 * Version-controlled email templates. Each template declares its category,
 * the only sender identity it may use, the Reply-To policy, required and
 * sensitive variables, sample data for previews, and a build() function that
 * returns a subject, preheader and design-system blocks. build() receives
 * plain values; escaping happens in layout.js.
 *
 * Bump `version` whenever a template's content changes meaningfully.
 */
const { money } = require('./layout');
const { SELLER_TEMPLATES } = require('./seller');

const PAYMENT_STATUS_LABELS = { pending: 'Awaiting verification', verified: 'Verified', failed: 'Not verified', refunded: 'Refunded' };

const sampleItems = [
  { name: 'Elaaf Embroidered Lawn Suit', sku: 'FXH-WC-0001', variant: 'Size M', quantity: 1, unitPrice: 8950, lineTotal: 8950, imageUrl: '' },
  { name: 'Pearl Drop Earrings', sku: 'FXH-JW-0102', variant: '', quantity: 2, unitPrice: 1450, lineTotal: 2900, imageUrl: '' },
];

const sampleOrder = () => ({
  customerName: 'Ayesha Khan', orderNumber: 'FE-482913', orderDate: '06 Dec 2026, 21:14', items: sampleItems,
  subtotal: 11850, total: 11850, currency: 'PKR', paymentStatusLabel: 'Awaiting verification', paymentMethodLabel: 'Bank transfer (UBL)',
  orderStatusLabel: 'Order placed', availabilityPending: false, courierName: '', trackingNumber: '', trackingUrl: '',
  viewUrl: 'https://fastxhorizon.com/orders/track?n=FE-482913&t=sample',
});

function orderSummaryBlocks(v) {
  const totals = [['Subtotal', money(v.subtotal, v.currency)]];
  if (Number(v.discount) > 0) totals.push(['Discount', `− ${money(v.discount, v.currency)}`]);
  if (Number(v.shipping) > 0) totals.push(['Delivery', money(v.shipping, v.currency)]);
  if (Number(v.tax) > 0) totals.push(['Tax', money(v.tax, v.currency)]);
  if (Number(v.wallet) > 0) totals.push(['Paid from wallet', `− ${money(v.wallet, v.currency)}`]);
  totals.push(['Total', money(v.total, v.currency), true]);
  return [
    { type: 'details', rows: [['Order number', `#${v.orderNumber}`], ['Order date', v.orderDate], ['Order status', v.orderStatusLabel], ['Payment status', v.paymentStatusLabel], ['Payment method', v.paymentMethodLabel], ['Courier', v.courierName], ['Tracking number', v.trackingNumber]] },
    { type: 'items', items: v.items || [], currency: v.currency || 'PKR' },
    { type: 'totals', rows: totals },
  ];
}

function orderButtons(v) {
  const items = [];
  if (v.trackingUrl) items.push({ label: 'Track with courier', url: v.trackingUrl });
  if (v.viewUrl) items.push({ label: items.length ? 'View order' : 'Track & view order', url: v.viewUrl, secondary: items.length > 0 });
  return items.length ? [{ type: 'buttons', items }] : [];
}

const ORDER_REQUIRED = ['customerName', 'orderNumber', 'orderDate', 'items', 'subtotal', 'total', 'paymentStatusLabel', 'orderStatusLabel'];
const ORDER_PLACEHOLDERS = ['customerName', 'orderNumber', 'orderStatusLabel', 'courierName', 'trackingNumber'];

/** Shared builder for every order lifecycle email. */
function orderTemplate({ id, eventKey, name, subject, heading, status, tone, intro, extra }) {
  return {
    id, eventKey, name, category: 'order', sender: 'orders', footerKind: 'transactional', replyTo: true, version: 1,
    description: `Sent from orders@ when: ${name.toLowerCase()}.`,
    requiredVars: ORDER_REQUIRED, sensitiveVars: ['viewUrl'], placeholders: ORDER_PLACEHOLDERS,
    sample: () => ({ ...sampleOrder(), orderStatusLabel: status, courierName: ['order.dispatched', 'order.tracking_updated', 'order.out_for_delivery', 'order.delivered', 'order.delivery_failed'].includes(id) ? 'TCS' : '', trackingNumber: ['order.dispatched', 'order.tracking_updated', 'order.out_for_delivery', 'order.delivered', 'order.delivery_failed'].includes(id) ? '779812345678' : '', note: id === 'order.cancelled' || id === 'order.delivery_failed' || id === 'order.returned' ? 'Note from our team (sample).' : '' }),
    build: (v) => ({
      subject: subject(v),
      preheader: `${status} — order #${v.orderNumber}`,
      blocks: [
        { type: 'status', label: status, tone },
        { type: 'heading', text: heading(v) },
        { type: 'paragraph', intro: true, text: intro(v) },
        ...(extra ? extra(v) : []),
        ...(v.note ? [{ type: 'notice', tone: 'info', title: 'Note from our team', text: v.note }] : []),
        ...orderSummaryBlocks(v),
        ...orderButtons(v),
      ],
    }),
  };
}

const ORDER_TEMPLATES = [
  orderTemplate({
    id: 'order.placed', eventKey: 'order.placed', name: 'Order placed', status: 'Order received', tone: 'pending',
    subject: (v) => `We received your order #${v.orderNumber}`,
    heading: (v) => `Thank you, ${v.customerName}.`,
    intro: () => 'We have received your order. Here is a summary for your records.',
    extra: (v) => [
      ...(v.availabilityPending ? [{ type: 'notice', tone: 'pending', title: 'Awaiting availability confirmation', text: 'One or more items are confirmed with our supplier before dispatch. We will email you as soon as availability is confirmed.' }] : []),
      ...(v.paymentMethod === 'manual' ? [{ type: 'notice', tone: 'pending', title: 'Payment under review', text: 'Your payment proof has been received. A payment is only marked verified after our team confirms the funds in our account — uploading a receipt alone does not confirm payment.' }] : []),
      ...(v.paymentMethod === 'cod' ? [{ type: 'notice', tone: 'info', title: 'Cash on delivery', text: 'Please keep the exact amount ready when your order is delivered.' }] : []),
    ],
  }),
  orderTemplate({
    id: 'order.availability_confirmed', eventKey: 'order.availability_confirmed', name: 'Supplier availability confirmed', status: 'Availability confirmed', tone: 'success',
    subject: (v) => `Good news: your order #${v.orderNumber} is confirmed`, heading: () => 'Your items are confirmed.',
    intro: () => 'Our supplier has confirmed availability for the items in your order. We will now prepare it for dispatch.',
  }),
  orderTemplate({
    id: 'order.availability_unavailable', eventKey: 'order.availability_unavailable', name: 'Item unavailable', status: 'Item unavailable', tone: 'danger',
    subject: (v) => `Update on your order #${v.orderNumber}`, heading: () => 'We could not confirm one or more items.',
    intro: (v) => `We are sorry: our supplier could not confirm availability for your order. ${v.paymentStatusLabel === 'Verified' ? 'Because your payment was verified, a refund has been started and we will email you when it is completed.' : 'No payment has been verified for this order, so nothing is due.'} Reply to this email if you would like an alternative.`,
  }),
  orderTemplate({
    id: 'order.processing', eventKey: 'order.processing', name: 'Order being processed', status: 'Processing', tone: 'info',
    subject: (v) => `Your order #${v.orderNumber} is being prepared`, heading: () => 'We are preparing your order.',
    intro: () => 'Our team has started preparing your order. We will let you know when it has been dispatched.',
  }),
  orderTemplate({
    id: 'order.packed', eventKey: 'order.packed', name: 'Order packed', status: 'Packed', tone: 'info',
    subject: (v) => `Your order #${v.orderNumber} has been packed`, heading: () => 'Your order is packed.',
    intro: () => 'Your order has been packed and will be handed to the courier soon.',
  }),
  orderTemplate({
    id: 'order.ready_for_dispatch', eventKey: 'order.ready_for_dispatch', name: 'Ready for dispatch', status: 'Ready for dispatch', tone: 'info',
    subject: (v) => `Your order #${v.orderNumber} is ready for dispatch`, heading: () => 'Ready for dispatch.',
    intro: () => 'Your order is packed and waiting for courier collection.',
  }),
  orderTemplate({
    id: 'order.dispatched', eventKey: 'order.dispatched', name: 'Order dispatched', status: 'Dispatched', tone: 'success',
    subject: (v) => `Your order #${v.orderNumber} is on its way`, heading: () => 'Your order has been dispatched.',
    intro: (v) => (v.trackingNumber ? `Your order was handed to ${v.courierName || 'the courier'}. You can follow it with the tracking number below.` : 'Your order was handed to the courier. We will email you the tracking number as soon as it is assigned.'),
  }),
  orderTemplate({
    id: 'order.tracking_updated', eventKey: 'order.tracking_updated', name: 'Tracking number assigned or updated', status: 'Tracking available', tone: 'info',
    subject: (v) => `Tracking details for order #${v.orderNumber}`, heading: () => 'Your tracking details.',
    intro: (v) => `${v.courierName || 'The courier'} tracking number for your order is ${v.trackingNumber}.${v.previousTrackingNumber ? ` It replaces the earlier number ${v.previousTrackingNumber}.` : ''}`,
  }),
  orderTemplate({
    id: 'order.out_for_delivery', eventKey: 'order.out_for_delivery', name: 'Out for delivery', status: 'Out for delivery', tone: 'info',
    subject: (v) => `Your order #${v.orderNumber} is out for delivery`, heading: () => 'Out for delivery.',
    intro: () => 'The courier has confirmed your order is out for delivery. Please keep your phone available.',
  }),
  orderTemplate({
    id: 'order.delivered', eventKey: 'order.delivered', name: 'Order delivered', status: 'Delivered', tone: 'success',
    subject: (v) => `Your order #${v.orderNumber} was delivered`, heading: (v) => `Enjoy your order, ${v.customerName}.`,
    intro: () => 'Delivery of your order has been confirmed. If anything is not right, reply to this email and our team will help.',
  }),
  orderTemplate({
    id: 'order.delivery_failed', eventKey: 'order.delivery_failed', name: 'Delivery attempt failed', status: 'Delivery attempt failed', tone: 'warning',
    subject: (v) => `Delivery attempt for order #${v.orderNumber} was unsuccessful`, heading: () => 'We could not deliver your order.',
    intro: () => 'The courier was unable to complete delivery. Please reply to this email with a suitable time or an updated address so we can arrange another attempt.',
  }),
  orderTemplate({
    id: 'order.cancelled', eventKey: 'order.cancelled', name: 'Order cancelled', status: 'Cancelled', tone: 'danger',
    subject: (v) => `Your order #${v.orderNumber} has been cancelled`, heading: () => 'Your order has been cancelled.',
    intro: (v) => `Your order #${v.orderNumber} has been cancelled. ${v.paymentStatusLabel === 'Verified' ? 'Your verified payment will be refunded; we will email you when the refund is completed.' : ''}`.trim(),
  }),
  orderTemplate({
    id: 'order.returned', eventKey: 'order.returned', name: 'Order returned', status: 'Returned', tone: 'neutral',
    subject: (v) => `Return recorded for order #${v.orderNumber}`, heading: () => 'Your return has been recorded.',
    intro: () => 'We have recorded the return of your order. If a refund applies, you will receive a separate email when it is completed.',
  }),
];

const PAYMENT_PLACEHOLDERS = ['customerName', 'orderNumber', 'methodName', 'amount'];
const paymentSample = () => ({ customerName: 'Ayesha Khan', orderNumber: 'FE-482913', methodName: 'UBL bank transfer', amount: 11850, currency: 'PKR', reference: '••••5678', reason: 'The transaction ID on the receipt does not match our bank statement.', viewUrl: 'https://fastxhorizon.com/orders/track?n=FE-482913&t=sample', attempt: 1 });

function paymentTemplate({ id, eventKey, name, status, tone, subject, heading, intro, extra, sender = 'payments' }) {
  return {
    id, eventKey, name, category: 'payment', sender, footerKind: 'transactional', replyTo: true, version: 1,
    description: `Sent from ${sender}@ when: ${name.toLowerCase()}.`,
    requiredVars: ['customerName', 'orderNumber', 'amount'], sensitiveVars: ['viewUrl'], placeholders: PAYMENT_PLACEHOLDERS,
    sample: paymentSample,
    build: (v) => ({
      subject: subject(v), preheader: `${status} — order #${v.orderNumber}`,
      blocks: [
        { type: 'status', label: status, tone },
        { type: 'heading', text: heading(v) },
        { type: 'paragraph', intro: true, text: intro(v) },
        ...(extra ? extra(v) : []),
        { type: 'details', rows: [['Order number', `#${v.orderNumber}`], ['Amount', money(v.amount, v.currency || 'PKR')], ['Payment method', v.methodName], ['Reference', v.reference], ['Refund reference', v.refundReference], ['Status', status]] },
        ...(v.viewUrl ? [{ type: 'button', label: 'View order', url: v.viewUrl }] : []),
      ],
    }),
  };
}

const PAYMENT_TEMPLATES = [
  paymentTemplate({
    id: 'payment.submitted', eventKey: 'payment.submitted', name: 'Payment proof received', status: 'Under review', tone: 'pending',
    subject: (v) => `Payment proof received for order #${v.orderNumber}`, heading: () => 'We received your payment proof.',
    intro: () => 'Thank you. Our team will check that the funds have arrived in our account. Your payment is not verified yet — we will email you as soon as it is.',
  }),
  paymentTemplate({
    id: 'payment.resubmitted', eventKey: 'payment.resubmitted', name: 'Payment proof resubmitted', status: 'Under review', tone: 'pending',
    subject: (v) => `New payment proof received for order #${v.orderNumber}`, heading: () => 'We received your new payment proof.',
    intro: () => 'Thank you for resubmitting. Our team will check the funds again and email you with the result.',
  }),
  paymentTemplate({
    id: 'payment.approved', eventKey: 'payment.approved', name: 'Payment verified', status: 'Payment verified', tone: 'success',
    subject: (v) => `Payment verified for order #${v.orderNumber}`, heading: (v) => `Thank you, ${v.customerName}.`,
    intro: () => 'Our team has confirmed that your payment arrived in our account. Your order is confirmed and will now be prepared.',
  }),
  paymentTemplate({
    id: 'payment.rejected', eventKey: 'payment.rejected', name: 'Payment rejected / resubmission required', status: 'Payment not verified', tone: 'danger',
    subject: (v) => `Action needed: payment for order #${v.orderNumber}`, heading: () => 'We could not verify your payment.',
    intro: () => 'We were unable to match your payment to the funds received. Your order is on hold until a valid payment proof is verified.',
    extra: (v) => [
      { type: 'notice', tone: 'danger', title: 'Reason', text: v.reason || 'See the order page for details.' },
      { type: 'paragraph', text: 'How to resubmit: sign in to your FASTXHORIZON account, open the order and enter the exact transaction ID and the sender account name (adding a receipt is optional). If you believe this is a mistake, reply to this email.' },
    ],
  }),
  paymentTemplate({
    id: 'refund.initiated', eventKey: 'refund.initiated', name: 'Refund initiated', status: 'Refund started', tone: 'pending',
    subject: (v) => `Refund started for order #${v.orderNumber}`, heading: () => 'Your refund has been started.',
    intro: () => 'We have started a refund for your order. You will receive another email once the repayment has actually been made. This email is not a confirmation that funds were returned.',
  }),
  paymentTemplate({
    id: 'refund.completed', eventKey: 'refund.completed', name: 'Refund completed', status: 'Refund completed', tone: 'success',
    subject: (v) => `Refund completed for order #${v.orderNumber}`, heading: () => 'Your refund has been completed.',
    intro: (v) => (v.methodName === 'FXH Wallet' ? 'The refund for your order has been added to your FXH Wallet. You can use it at checkout straight away, for all or part of an order. A credit note is sent separately for your records.' : 'We have made the repayment for your order. Depending on your bank or wallet, it may take a short time to appear. A credit note is sent separately for your records.'),
  }),
];

const BILLING_TEMPLATES = [
  {
    id: 'billing.invoice', eventKey: 'billing.invoice', name: 'Invoice / payment receipt', category: 'billing', sender: 'accounts', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from accounts@ with the PDF invoice attached (paid receipt for verified payments, or payable on delivery for COD).',
    requiredVars: ['customerName', 'orderNumber', 'invoiceNumber', 'total'], sensitiveVars: [], placeholders: ['customerName', 'orderNumber', 'invoiceNumber'],
    sample: () => ({ customerName: 'Ayesha Khan', orderNumber: 'FE-482913', invoiceNumber: 'FXH-INV-2026-000042', total: 11850, currency: 'PKR', paymentStatusLabel: 'Paid', issuedDate: '06 Dec 2026' }),
    build: (v) => ({
      subject: `Invoice ${v.invoiceNumber} for order #${v.orderNumber}`, preheader: `Your FASTXHORIZON invoice ${v.invoiceNumber}`,
      blocks: [
        { type: 'status', label: v.paymentStatusLabel === 'Paid' ? 'Paid' : (v.paymentStatusLabel || 'Invoice issued'), tone: v.paymentStatusLabel === 'Paid' ? 'success' : 'info' },
        { type: 'heading', text: 'Your invoice' },
        { type: 'paragraph', intro: true, text: `Dear ${v.customerName}, your invoice for order #${v.orderNumber} is attached as a PDF.` },
        { type: 'details', rows: [['Invoice number', v.invoiceNumber], ['Order number', `#${v.orderNumber}`], ['Issue date', v.issuedDate], ['Total', money(v.total, v.currency || 'PKR')], ['Payment status', v.paymentStatusLabel]] },
        { type: 'small', text: 'This invoice is a commercial invoice / order summary. It is not a sales tax invoice.' },
      ],
    }),
  },
  {
    id: 'billing.credit_note', eventKey: 'billing.credit_note', name: 'Refund credit note', category: 'billing', sender: 'accounts', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from accounts@ with the PDF credit note attached after a refund is completed.',
    requiredVars: ['customerName', 'orderNumber', 'invoiceNumber', 'total'], sensitiveVars: [], placeholders: ['customerName', 'orderNumber', 'invoiceNumber'],
    sample: () => ({ customerName: 'Ayesha Khan', orderNumber: 'FE-482913', invoiceNumber: 'FXH-CN-2026-000007', total: 11850, currency: 'PKR', issuedDate: '08 Dec 2026' }),
    build: (v) => ({
      subject: `Credit note ${v.invoiceNumber} for order #${v.orderNumber}`, preheader: 'Your refund credit note',
      blocks: [
        { type: 'status', label: 'Refunded', tone: 'success' },
        { type: 'heading', text: 'Your credit note' },
        { type: 'paragraph', intro: true, text: `Dear ${v.customerName}, the credit note for the refund on order #${v.orderNumber} is attached as a PDF.` },
        { type: 'details', rows: [['Credit note', v.invoiceNumber], ['Order number', `#${v.orderNumber}`], ['Issue date', v.issuedDate], ['Refunded amount', money(v.total, v.currency || 'PKR')]] },
      ],
    }),
  },
];

const ACCOUNT_TEMPLATES = [
  {
    id: 'account.welcome', eventKey: 'account.welcome', name: 'Welcome', category: 'account', sender: 'system', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from no-reply@ after a customer registers.', requiredVars: ['name'], sensitiveVars: [], placeholders: ['name'],
    sample: () => ({ name: 'Ayesha', shopUrl: 'https://fastxhorizon.com/shop' }),
    build: (v) => ({
      subject: 'Welcome to FASTXHORIZON', preheader: 'Your account is ready.',
      blocks: [
        { type: 'heading', text: `Welcome, ${v.name}.` },
        { type: 'paragraph', intro: true, text: 'Your FASTXHORIZON account is ready. You can save pieces to your wishlist, check out faster and follow your orders.' },
        ...(v.shopUrl ? [{ type: 'button', label: 'Start shopping', url: v.shopUrl }] : []),
        { type: 'small', text: 'You will only receive marketing emails if you subscribe separately. Order and account emails are always sent.' },
      ],
    }),
  },
  {
    id: 'account.email_verification', eventKey: 'account.email_verification', name: 'Verify email address', category: 'security', sender: 'security', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from security@ with a verification link and a one-time code.', requiredVars: ['name', 'verifyUrl', 'code', 'expiresMinutes'], sensitiveVars: ['verifyUrl', 'code'], placeholders: ['name'],
    sample: () => ({ name: 'Ayesha', verifyUrl: 'https://fastxhorizon.com/verify-email?token=sample', code: '482913', expiresMinutes: 30 }),
    build: (v) => ({
      subject: 'Confirm your email address', preheader: 'Confirm your email to secure your FASTXHORIZON account.',
      blocks: [
        { type: 'heading', text: 'Confirm your email address' },
        { type: 'paragraph', intro: true, text: `Hi ${v.name}, please confirm that this email address belongs to you.` },
        { type: 'button', label: 'Confirm email address', url: v.verifyUrl },
        { type: 'code', code: v.code, caption: 'Or enter this one-time code on your account page:' },
        { type: 'small', text: `The link and code expire in ${v.expiresMinutes} minutes and can be used once. If you did not create an account, ignore this email.` },
      ],
    }),
  },
  {
    id: 'account.password_reset', eventKey: 'account.password_reset', name: 'Password reset', category: 'security', sender: 'security', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from security@ with a single-use password reset link.', requiredVars: ['name', 'resetUrl', 'expiresMinutes'], sensitiveVars: ['resetUrl'], placeholders: ['name'],
    sample: () => ({ name: 'Ayesha', resetUrl: 'https://fastxhorizon.com/reset-password?token=sample', expiresMinutes: 30 }),
    build: (v) => ({
      subject: 'Reset your FASTXHORIZON password', preheader: 'A password reset was requested for your account.',
      blocks: [
        { type: 'heading', text: 'Reset your password' },
        { type: 'paragraph', intro: true, text: `Hi ${v.name}, we received a request to reset the password for your account.` },
        { type: 'button', label: 'Choose a new password', url: v.resetUrl },
        { type: 'notice', tone: 'warning', title: 'Did not request this?', text: `Ignore this email — your password will not change. The link expires in ${v.expiresMinutes} minutes and works once. We will never ask for your password by email.` },
      ],
    }),
  },
  {
    id: 'account.password_changed', eventKey: 'account.password_changed', name: 'Password changed', category: 'security', sender: 'security', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from security@ after a password change or reset.', requiredVars: ['name', 'changedAt'], sensitiveVars: [], placeholders: ['name'],
    sample: () => ({ name: 'Ayesha', changedAt: '06 Dec 2026, 21:30', resetUrl: 'https://fastxhorizon.com/forgot-password' }),
    build: (v) => ({
      subject: 'Your FASTXHORIZON password was changed', preheader: 'Security notice for your account.',
      blocks: [
        { type: 'status', label: 'Security notice', tone: 'info' },
        { type: 'heading', text: 'Your password was changed' },
        { type: 'paragraph', intro: true, text: `Hi ${v.name}, the password for your account was changed on ${v.changedAt} (Pakistan time). All existing sign-ins were signed out.` },
        { type: 'notice', tone: 'warning', title: 'Was this not you?', text: 'Reset your password immediately and reply to this email so our team can secure your account.' },
        ...(v.resetUrl ? [{ type: 'button', label: 'Reset password', url: v.resetUrl }] : []),
      ],
    }),
  },
  {
    id: 'account.email_changed', eventKey: 'account.email_changed', name: 'Email address changed', category: 'security', sender: 'security', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from security@ to both the old and the new address when the login email changes.', requiredVars: ['name', 'oldEmail', 'newEmail', 'changedAt'], sensitiveVars: [], placeholders: ['name'],
    sample: () => ({ name: 'Ayesha', oldEmail: 'ay•••@gmail.com', newEmail: 'ay•••@outlook.com', changedAt: '06 Dec 2026, 21:30', audience: 'old' }),
    build: (v) => ({
      subject: 'The email address on your FASTXHORIZON account changed', preheader: 'Security notice for your account.',
      blocks: [
        { type: 'status', label: 'Security notice', tone: 'info' },
        { type: 'heading', text: 'Your login email changed' },
        { type: 'paragraph', intro: true, text: `Hi ${v.name}, the email address for your account was changed from ${v.oldEmail} to ${v.newEmail} on ${v.changedAt} (Pakistan time).` },
        { type: 'notice', tone: 'warning', title: v.audience === 'old' ? 'Did not make this change?' : 'Was this not you?', text: 'Reply to this email immediately and our team will secure your account.' },
      ],
    }),
  },
];

const SUPPORT_TEMPLATES = [
  {
    id: 'support.acknowledgement', eventKey: 'support.acknowledgement', name: 'Support request received', category: 'support', sender: 'general', footerKind: 'transactional', replyTo: true, version: 1,
    description: 'Sent from info@ (approved system communication) when a customer submits the support form.', requiredVars: ['name', 'reference', 'topic'], sensitiveVars: [], placeholders: ['name', 'reference', 'topic'],
    sample: () => ({ name: 'Ayesha', reference: 'MSG-261206-A1B2C3', topic: 'Order or delivery', excerpt: 'Hi, when will my order FE-482913 be dispatched?' }),
    build: (v) => ({
      subject: `We received your message (${v.reference})`, preheader: 'Our team will reply as soon as possible.',
      blocks: [
        { type: 'heading', text: `Thank you, ${v.name}.` },
        { type: 'paragraph', intro: true, text: 'We have received your message. A member of our team will reply from info@fastxhorizon.com as soon as possible.' },
        { type: 'details', rows: [['Reference', v.reference], ['Topic', v.topic]] },
        ...(v.excerpt ? [{ type: 'notice', tone: 'neutral', title: 'Your message', text: v.excerpt }] : []),
        { type: 'small', text: 'To add details, reply to this email and keep the reference in the subject line.' },
      ],
    }),
  },
  {
    id: 'support.reply', eventKey: '', name: 'Manual support reply', category: 'support', sender: 'general', footerKind: 'manual', replyTo: true, version: 1, manual: true,
    description: 'Written by an administrator in Customer Messages and sent from info@ only.', requiredVars: ['name', 'reference', 'body'], sensitiveVars: [], placeholders: [],
    sample: () => ({ name: 'Ayesha', reference: 'MSG-261206-A1B2C3', body: 'Hello Ayesha,\n\nYour order was dispatched today with TCS.\n\nKind regards,\nFASTXHORIZON Customer Care', subjectLine: 'Re: your message' }),
    build: (v) => ({
      subject: v.subjectLine || `Re: your message (${v.reference})`, preheader: 'A reply from FASTXHORIZON Customer Care',
      blocks: [
        { type: 'paragraph', text: v.body },
        { type: 'divider' },
        { type: 'small', text: `Reference: ${v.reference}. Reply to this email to continue the conversation.` },
      ],
    }),
  },
];

const MARKETING_TEMPLATES = [
  {
    id: 'marketing.newsletter_confirmation', eventKey: 'marketing.newsletter_confirmation', name: 'Newsletter confirmation (double opt-in)', category: 'marketing', sender: 'marketing', footerKind: 'transactional', replyTo: true, version: 1, consentRequest: true,
    description: 'Sent from marketing@ when someone subscribes; nothing else is sent until they confirm.', requiredVars: ['confirmUrl'], sensitiveVars: ['confirmUrl'], placeholders: [],
    sample: () => ({ confirmUrl: 'https://fastxhorizon.com/newsletter/confirm?token=sample', listLabel: 'FASTXHORIZON updates' }),
    build: (v) => ({
      subject: 'Confirm your FASTXHORIZON subscription', preheader: 'One click to confirm.',
      blocks: [
        { type: 'heading', text: 'Please confirm your subscription' },
        { type: 'paragraph', intro: true, text: `Confirm that you want to receive ${v.listLabel || 'emails'} from FASTXHORIZON.` },
        { type: 'button', label: 'Confirm subscription', url: v.confirmUrl },
        { type: 'small', text: 'The link expires in 24 hours. If you did not ask for this, ignore this email and you will not be subscribed.' },
      ],
    }),
  },
  {
    id: 'marketing.campaign', eventKey: 'marketing.campaigns', name: 'Marketing campaign', category: 'marketing', sender: 'marketing', footerKind: 'marketing', replyTo: true, version: 1,
    description: 'Approved campaigns from marketing@ to confirmed subscribers only, with one-click unsubscribe.', requiredVars: ['subject', 'body'], sensitiveVars: ['unsubscribeUrl'], placeholders: [],
    sample: () => ({ subject: 'The Winter Collection is here', heading: 'Winter Collection 2026', body: 'Discover warm embroidered suits and shawls, crafted for the season.\n\nAvailable now while stocks last.', ctaLabel: 'Shop the collection', ctaUrl: 'https://fastxhorizon.com/shop', products: [{ name: 'Elaaf Embroidered Lawn Suit', price: 8950, url: 'https://fastxhorizon.com/shop', imageUrl: '' }], unsubscribeUrl: 'https://fastxhorizon.com/newsletter/unsubscribe?id=sample' }),
    build: (v) => ({
      subject: v.subject, preheader: v.preheader || String(v.body).split('\n')[0].slice(0, 120),
      blocks: [
        ...(v.heading ? [{ type: 'heading', text: v.heading }] : []),
        { type: 'paragraph', text: v.body },
        ...(Array.isArray(v.products) && v.products.length ? [{ type: 'products', items: v.products }] : []),
        ...(v.ctaLabel && v.ctaUrl ? [{ type: 'button', label: v.ctaLabel, url: v.ctaUrl }] : []),
      ],
    }),
  },
];

const INTERNAL_TEMPLATES = [
  {
    id: 'internal.alert', eventKey: '', name: 'Internal alert', category: 'internal', sender: 'notifications', footerKind: 'internal', replyTo: false, version: 1,
    description: 'Sent from notifications@ to the configured management recipients; grouped and rate-limited by cooldown.', requiredVars: ['title', 'summary'], sensitiveVars: [], placeholders: [],
    sample: () => ({ title: 'New order FE-482913', summary: 'A new order was placed.', tone: 'info', rows: [['Order', '#FE-482913'], ['Total', 'PKR 11,850'], ['Payment', 'Manual — awaiting verification']], link: 'https://controlpanel.fastxhorizon.com/dashboard/orders', groupedCount: 0 }),
    build: (v) => ({
      subject: `[FASTXHORIZON] ${v.title}`, preheader: v.summary,
      blocks: [
        { type: 'status', label: v.statusLabel || (v.tone === 'danger' ? 'Action required' : v.tone === 'warning' ? 'Attention' : 'Notification'), tone: v.tone || 'info' },
        { type: 'heading', text: v.title },
        { type: 'paragraph', text: v.summary },
        ...(Array.isArray(v.rows) && v.rows.length ? [{ type: 'details', rows: v.rows }] : []),
        ...(Array.isArray(v.table?.rows) ? [{ type: 'table', title: v.table.title, columns: v.table.columns, rows: v.table.rows, empty: v.table.empty }] : []),
        ...(Number(v.groupedCount) > 0 ? [{ type: 'notice', tone: 'neutral', text: `${v.groupedCount} similar alert(s) were grouped into this email during the cooldown period.` }] : []),
        ...(v.link ? [{ type: 'button', label: v.linkLabel || 'Open admin dashboard', url: v.link }] : []),
      ],
    }),
  },
  {
    id: 'report.business', eventKey: '', name: 'Business report', category: 'report', sender: 'notifications', footerKind: 'internal', replyTo: false, version: 1,
    description: 'Scheduled daily, weekly and monthly reports from notifications@ (Asia/Karachi). Revenue is never labelled profit.', requiredVars: ['title', 'periodLabel', 'metrics'], sensitiveVars: [], placeholders: [],
    sample: () => ({ title: 'Daily sales report', periodLabel: 'Sunday 6 December 2026 (Asia/Karachi)', metrics: [['Orders', '12'], ['Gross sales', 'PKR 142,500'], ['Verified payments', 'PKR 98,400']], sections: [], notes: ['Gross sales are order values before refunds. Profit is not shown because cost records are not available.'] }),
    build: (v) => ({
      subject: `[FASTXHORIZON] ${v.title} — ${v.periodShort || v.periodLabel}`, preheader: `${v.title} for ${v.periodLabel}`,
      blocks: [
        { type: 'heading', text: v.title },
        { type: 'small', text: v.periodLabel },
        { type: 'metrics', items: v.metrics },
        ...(v.sections || []).map((section) => ({ type: 'table', title: section.title, columns: section.columns, rows: section.rows, empty: section.empty })),
        ...(v.notes || []).map((note) => ({ type: 'small', text: note })),
        ...(v.link ? [{ type: 'button', label: 'Open dashboard', url: v.link }] : []),
      ],
    }),
  },
];

const SYSTEM_TEMPLATES = [
  {
    id: 'system.test', eventKey: '', name: 'Transport / sender test', category: 'test', sender: 'general', footerKind: 'internal', replyTo: true, version: 1,
    description: 'A real test email sent by a Super Admin from Email Management to an authorised company address.', requiredVars: ['senderAddress', 'sentBy', 'sentAt'], sensitiveVars: [], placeholders: [],
    sample: () => ({ senderAddress: 'orders@fastxhorizon.com', senderLabel: 'Orders', sentBy: 'admin@fastxhorizon.com', sentAt: '06 Dec 2026, 21:30', transport: 'google_relay' }),
    build: (v) => ({
      subject: `[Test] FASTXHORIZON email from ${v.senderAddress}`, preheader: 'Email Management test message',
      blocks: [
        { type: 'status', label: 'Test message', tone: 'info' },
        { type: 'heading', text: 'Email delivery test' },
        { type: 'paragraph', text: `This test was sent from the ${v.senderLabel || ''} identity ${v.senderAddress}. If you are reading it, the message reached your inbox.` },
        { type: 'details', rows: [['Sender identity', v.senderAddress], ['Transport', v.transport], ['Requested by', v.sentBy], ['Requested at', v.sentAt], ['Reply-To', 'info@fastxhorizon.com']] },
        { type: 'notice', tone: 'info', title: 'Check the headers', text: 'In Gmail open ⋮ → Show original and confirm SPF: PASS, DKIM: PASS (d=fastxhorizon.com) and DMARC: PASS before activating production sending.' },
      ],
    }),
  },
];

const TEMPLATES = [...ACCOUNT_TEMPLATES, ...ORDER_TEMPLATES, ...PAYMENT_TEMPLATES, ...BILLING_TEMPLATES, ...SUPPORT_TEMPLATES, ...MARKETING_TEMPLATES, ...INTERNAL_TEMPLATES, ...SELLER_TEMPLATES, ...SYSTEM_TEMPLATES];
const byId = new Map(TEMPLATES.map((template) => [template.id, template]));

function getTemplate(id) {
  return byId.get(id) || null;
}

module.exports = { TEMPLATES, getTemplate, PAYMENT_STATUS_LABELS };
