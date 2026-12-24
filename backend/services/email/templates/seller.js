/**
 * Seller email templates (marketplace sellers). Every template:
 *   - is sent from the seller sender (EMAIL_SELLERS_FROM, e.g. sellers@)
 *     with Reply-To info@
 *   - goes only to the store owner's own account email (see sellerEvents.js)
 *   - links to the seller dashboard, where the seller signs in to see details
 *   - carries no customer name, phone or address, and only masked bank data
 *
 * Amounts arrive already formatted (e.g. "PKR 1,500") so a template never
 * has to know about minor units.
 */
const SAMPLE_BASE = { sellerName: 'Hamza', storeName: 'Lahore Looms', dashboardUrl: 'https://fastxhorizon.com/seller' };
const COMMON_REQUIRED = ['sellerName', 'dashboardUrl'];
const COMMON_PLACEHOLDERS = ['sellerName', 'storeName'];
const SECURITY_LINE = 'FASTXHORIZON never asks for your password, verification codes or bank PIN by email. Always sign in to the Seller Centre at fastxhorizon.com yourself.';

const value = (fn, v) => (typeof fn === 'function' ? fn(v) : fn);

function sellerTemplate({ id, name, status, tone, subject, intro, rows, notice, buttonLabel = 'Open Seller Centre', required = [], placeholders = [], sample = {} }) {
  return {
    id, eventKey: id, name, category: 'seller', sender: 'sellers', footerKind: 'transactional', replyTo: true, version: 1,
    description: `Sent from the seller sender to the store owner only, when: ${name.charAt(0).toLowerCase()}${name.slice(1)}.`,
    requiredVars: [...COMMON_REQUIRED, ...required], sensitiveVars: [], placeholders: [...COMMON_PLACEHOLDERS, ...placeholders],
    sample: () => ({ ...SAMPLE_BASE, ...sample }),
    build: (v) => {
      const label = value(status, v);
      const detailRows = (rows ? rows(v) : []).filter(([, cell]) => cell !== undefined && cell !== null && String(cell) !== '');
      const extra = notice ? notice(v) : null;
      return {
        subject: `${v.isTestSend ? '[Test] ' : ''}${subject(v)}`,
        preheader: `${label}${v.storeName ? ` — ${v.storeName}` : ''}`,
        blocks: [
          ...(v.isTestSend ? [{ type: 'notice', tone: 'info', title: 'Test email', text: 'This is a test sent from Email Management with sample data. No seller received it.' }] : []),
          { type: 'status', label, tone: value(tone, v) },
          { type: 'heading', text: `Hello ${v.sellerName},` },
          { type: 'paragraph', intro: true, text: intro(v) },
          ...(detailRows.length ? [{ type: 'details', rows: detailRows }] : []),
          ...(extra && extra.text ? [{ type: 'notice', ...extra }] : []),
          { type: 'button', label: buttonLabel, url: v.dashboardUrl },
          { type: 'small', text: SECURITY_LINE },
        ],
      };
    },
  };
}

const reasonNotice = (title, tone = 'warning') => (v) => (v.reason ? { tone, title, text: v.reason } : null);

const SELLER_TEMPLATES = [
  // ------------------------------------------------------------ lifecycle
  sellerTemplate({
    id: 'seller.application_received', name: 'Seller application received', status: (v) => (v.resubmitted ? 'Updated application received' : 'Application received'), tone: 'pending',
    subject: (v) => (v.resubmitted ? 'We received your updated seller application' : 'We received your seller application'),
    intro: (v) => (v.resubmitted
      ? 'Thank you for sending the requested changes. Our team will review your updated application and email you when there is a decision.'
      : 'Thank you for applying to sell on FASTXHORIZON. Our team will review your application and documents and email you when the review starts and when a decision is made.'),
    rows: (v) => [['Store name', v.storeName], ['Application reference', v.reference], ['Submitted', v.submittedAt]],
    buttonLabel: 'View your application', sample: { reference: 'APP-7F3A21', submittedAt: '24 Dec 2026, 14:05', resubmitted: false },
  }),
  sellerTemplate({
    id: 'seller.application_under_review', name: 'Seller application under review', status: 'Under review', tone: 'pending',
    subject: () => 'Your seller application is under review',
    intro: () => 'Our team has started reviewing your seller application. You do not need to do anything now. We will email you if we need more information.',
    rows: (v) => [['Store name', v.storeName], ['Application reference', v.reference]],
    buttonLabel: 'View your application', sample: { reference: 'APP-7F3A21' },
  }),
  sellerTemplate({
    id: 'seller.documents_required', name: 'Additional documents or corrections required', status: 'Action needed', tone: 'warning',
    subject: () => 'Action needed on your FASTXHORIZON seller account',
    intro: (v) => `We need something more from you before we can continue${v.itemLabel ? ` (${v.itemLabel})` : ''}. Please sign in, check the note below and upload or correct the details.`,
    rows: (v) => [['Item', v.itemLabel], ['Store name', v.storeName]],
    notice: reasonNotice('What we need'), placeholders: ['itemLabel'],
    buttonLabel: 'Update documents', sample: { itemLabel: 'CNIC (front)', reason: 'The photo is blurred. Please upload a clear photo where all text is readable.' },
  }),
  sellerTemplate({
    id: 'seller.application_approved', name: 'Seller application approved', status: 'Approved', tone: 'success',
    subject: () => 'Your FASTXHORIZON seller account is approved',
    intro: () => 'Welcome to the FASTXHORIZON Marketplace. Your seller account is approved and your store is active. You can now add products and submit them for review.',
    rows: (v) => [['Store name', v.storeName]],
    notice: (v) => (v.reason ? { tone: 'info', title: 'Note from our team', text: v.reason } : null),
    buttonLabel: 'Go to Seller Centre',
  }),
  sellerTemplate({
    id: 'seller.application_rejected', name: 'Seller application not approved', status: 'Not approved', tone: 'danger',
    subject: () => 'Update on your FASTXHORIZON seller application',
    intro: () => 'Thank you for your interest in selling on FASTXHORIZON. After review, we could not approve your seller application.',
    notice: reasonNotice('Reason'), buttonLabel: 'View your application',
    sample: { reason: 'The business registration documents could not be verified.' },
  }),
  sellerTemplate({
    id: 'seller.verification_completed', name: 'Payout account verification completed', status: 'Verified', tone: 'success',
    subject: () => 'Your payout bank account is verified',
    intro: () => 'Your payout bank account has been verified. Withdrawals from your available balance will be paid to this account.',
    rows: (v) => [['Bank', v.bankName], ['Account', v.accountMasked]],
    notice: () => ({ tone: 'info', title: 'Did not make this change?', text: 'If you did not add this bank account, reply to this email or contact info@fastxhorizon.com immediately.' }),
    buttonLabel: 'Open finance', sample: { bankName: 'Meezan Bank', accountMasked: '••••••••9012' },
  }),
  sellerTemplate({
    id: 'seller.store_activated', name: 'Store activated', status: 'Store active', tone: 'success',
    subject: (v) => (v.storeName ? `Your store “${v.storeName}” is now active` : 'Your store is now active'),
    intro: () => 'Your store on the FASTXHORIZON Marketplace is now active. You can add products and submit them for review.',
    rows: (v) => [['Store name', v.storeName]], buttonLabel: 'Go to Seller Centre',
  }),
  sellerTemplate({
    id: 'seller.store_suspended', name: 'Store suspended, restricted or closed', status: (v) => v.statusLabel || 'Store suspended', tone: 'danger',
    subject: (v) => `Important: your store is ${String(v.statusLabel || 'suspended').toLowerCase()}`,
    intro: (v) => `Your store status changed to “${v.statusLabel || 'Suspended'}”. While your store is not active, your products may be hidden from customers and some actions are unavailable.`,
    rows: (v) => [['Store name', v.storeName], ['New status', v.statusLabel]],
    notice: reasonNotice('Reason', 'danger'), placeholders: ['statusLabel'], buttonLabel: 'Open Seller Centre',
    sample: { statusLabel: 'Suspended', reason: 'Repeated late dispatch on customer orders.' },
  }),
  sellerTemplate({
    id: 'seller.store_reactivated', name: 'Store reactivated', status: 'Store active again', tone: 'success',
    subject: () => 'Your store is active again',
    intro: () => 'Your store on the FASTXHORIZON Marketplace is active again. Products that were hidden because of the store status become visible once they meet the listing rules.',
    rows: (v) => [['Store name', v.storeName]], buttonLabel: 'Go to Seller Centre',
  }),

  // ------------------------------------------------------------ products
  sellerTemplate({
    id: 'seller.product_submitted', name: 'Product submitted for review', status: 'Submitted for review', tone: 'pending',
    subject: (v) => `Product submitted for review: ${v.productName}`,
    intro: () => 'We received your product for review. Our team checks every product before it goes live. We will email you with the result.',
    rows: (v) => [['Product', v.productName], ['Submitted', v.submittedAt]], required: ['productName'], placeholders: ['productName'],
    buttonLabel: 'View product', sample: { productName: 'Embroidered Lawn Suit (3-piece)', submittedAt: '24 Dec 2026, 14:05' },
  }),
  sellerTemplate({
    id: 'seller.product_approved', name: 'Product (or product changes) approved', status: (v) => (v.changes ? 'Changes approved' : 'Approved'), tone: 'success',
    subject: (v) => (v.changes ? `Product changes approved: ${v.productName}` : `Product approved: ${v.productName}`),
    intro: (v) => (v.changes
      ? 'The changes you submitted for this product were approved and are now applied.'
      : 'Your product was approved. It goes live as soon as product publishing is open and your store is active; we will email you when it is published.'),
    rows: (v) => [['Product', v.productName]], required: ['productName'], placeholders: ['productName'],
    notice: (v) => (v.reason ? { tone: 'info', title: 'Note from our team', text: v.reason } : null),
    buttonLabel: 'View product', sample: { productName: 'Embroidered Lawn Suit (3-piece)', changes: false },
  }),
  sellerTemplate({
    id: 'seller.product_rejected', name: 'Product (or product changes) rejected', status: (v) => (v.changes ? 'Changes not approved' : 'Not approved'), tone: 'danger',
    subject: (v) => (v.changes ? `Product changes not approved: ${v.productName}` : `Product not approved: ${v.productName}`),
    intro: (v) => (v.changes ? 'The changes you submitted for this product were not approved. The product stays as it was.' : 'Your product could not be approved.'),
    rows: (v) => [['Product', v.productName]], required: ['productName'], placeholders: ['productName'],
    notice: reasonNotice('Reason', 'danger'), buttonLabel: 'View product',
    sample: { productName: 'Embroidered Lawn Suit (3-piece)', reason: 'The photos show a different brand logo.', changes: false },
  }),
  sellerTemplate({
    id: 'seller.product_revision_required', name: 'Product revision required', status: 'Changes requested', tone: 'warning',
    subject: (v) => `Changes requested on: ${v.productName}`,
    intro: () => 'Our team reviewed your product and needs some changes before it can be approved. Edit the product and submit it again.',
    rows: (v) => [['Product', v.productName]], required: ['productName'], placeholders: ['productName'],
    notice: reasonNotice('What to change'), buttonLabel: 'Edit product',
    sample: { productName: 'Embroidered Lawn Suit (3-piece)', reason: 'Add the fabric composition and the size chart.' },
  }),
  sellerTemplate({
    id: 'seller.product_published', name: 'Product published (live in the store)', status: 'Published', tone: 'success',
    subject: (v) => `Your product is live: ${v.productName}`,
    intro: () => 'Your product is now published and visible to customers in your store on FASTXHORIZON.',
    rows: (v) => [['Product', v.productName]], required: ['productName'], placeholders: ['productName'],
    buttonLabel: 'View product', sample: { productName: 'Embroidered Lawn Suit (3-piece)' },
  }),

  // ------------------------------------------------------------ orders
  sellerTemplate({
    id: 'seller.order_new', name: 'New order ready to prepare', status: 'New order', tone: 'info',
    subject: (v) => `New order ${v.orderNumber} — please prepare it`,
    intro: (v) => `You have a new order. ${v.dispatchBy ? `Please hand it to the courier by ${v.dispatchBy}.` : 'Please prepare it for dispatch.'} The delivery details are in your Seller Centre.`,
    rows: (v) => [['Order', v.orderNumber], ['Items', v.itemsSummary], ['Payment', v.paymentLabel], ['Your earnings after commission', v.netAmount], ['Dispatch by', v.dispatchBy]],
    required: ['orderNumber'], placeholders: ['orderNumber'], buttonLabel: 'Open order',
    sample: { orderNumber: 'FE-482913-2', itemsSummary: '1 × Embroidered Lawn Suit; 2 × Pearl Drop Earrings', paymentLabel: 'Cash on delivery', netAmount: 'PKR 10,665', dispatchBy: '27 Dec 2026' },
  }),
  sellerTemplate({
    id: 'seller.order_cancelled', name: 'Order cancelled', status: 'Order cancelled', tone: 'danger',
    subject: (v) => `Order ${v.orderNumber} was cancelled`,
    intro: () => 'This order was cancelled. Please do not dispatch it. If you already packed it, keep the items in stock.',
    rows: (v) => [['Order', v.orderNumber]], notice: reasonNotice('Reason', 'neutral'),
    required: ['orderNumber'], placeholders: ['orderNumber'], buttonLabel: 'Open order',
    sample: { orderNumber: 'FE-482913-2', reason: 'Payment could not be verified.' },
  }),
  sellerTemplate({
    id: 'seller.order_return', name: 'Return requested or decided', status: (v) => v.statusLabel || 'Return requested', tone: (v) => (/reject/i.test(v.statusLabel || '') ? 'neutral' : 'warning'),
    subject: (v) => `${v.statusLabel || 'Return requested'}: order ${v.orderNumber}`,
    intro: (v) => (v.statusLabel === 'Return requested' || !v.statusLabel
      ? 'A customer asked to return an item from this order. Please check the request and respond in your Seller Centre.'
      : `The return on this order has a new status: ${v.statusLabel}.`),
    rows: (v) => [['Order', v.orderNumber], ['Item', v.itemLabel], ['Return reason', v.returnReason]],
    notice: (v) => (v.reason ? { tone: 'info', title: 'Note from our team', text: v.reason } : null),
    required: ['orderNumber'], placeholders: ['orderNumber', 'statusLabel'], buttonLabel: 'Open order',
    sample: { orderNumber: 'FE-482913-2', statusLabel: 'Return requested', itemLabel: '1 × Embroidered Lawn Suit', returnReason: 'Wrong size' },
  }),
  sellerTemplate({
    id: 'seller.order_fulfilment', name: 'Fulfilment update recorded by FASTXHORIZON', status: (v) => v.statusLabel || 'Fulfilment update', tone: 'info',
    subject: (v) => `Order ${v.orderNumber}: ${String(v.statusLabel || 'fulfilment update').toLowerCase()}`,
    intro: (v) => `FASTXHORIZON recorded a fulfilment update on this order: ${v.statusLabel || 'updated'}.`,
    rows: (v) => [['Order', v.orderNumber], ['Status', v.statusLabel], ['Courier', v.courierName], ['Tracking number', v.trackingNumber]],
    required: ['orderNumber'], placeholders: ['orderNumber', 'statusLabel'], buttonLabel: 'Open order',
    sample: { orderNumber: 'FE-482913-2', statusLabel: 'Shipped', courierName: 'M&P', trackingNumber: '779812345678' },
  }),
  sellerTemplate({
    id: 'seller.order_delivery', name: 'Delivery update (delivered / delivery failed)', status: (v) => v.statusLabel || 'Delivered', tone: (v) => (v.failed ? 'danger' : 'success'),
    subject: (v) => `Order ${v.orderNumber}: ${String(v.statusLabel || 'delivered').toLowerCase()}`,
    intro: (v) => (v.failed ? 'The courier could not deliver this order. Check the order for the next steps.' : 'This order was delivered to the customer. Your earnings are recorded after delivery and released after the hold period.'),
    rows: (v) => [['Order', v.orderNumber], ['Status', v.statusLabel]], notice: reasonNotice('Note', 'neutral'),
    required: ['orderNumber'], placeholders: ['orderNumber', 'statusLabel'], buttonLabel: 'Open order',
    sample: { orderNumber: 'FE-482913-2', statusLabel: 'Delivered', failed: false },
  }),

  // ------------------------------------------------------------ money
  sellerTemplate({
    id: 'seller.commission', name: 'Commission reversed on a refund', status: 'Commission reversed', tone: 'info',
    subject: (v) => `Refund recorded on order ${v.orderNumber}`,
    intro: () => 'A customer refund was recorded on this order. The refunded amount is deducted from your earnings and the matching FASTXHORIZON commission is reversed in your favour.',
    rows: (v) => [['Order', v.orderNumber], ['Item', v.itemLabel], ['Refunded to customer', v.refundAmount], ['Commission reversed', v.commissionAmount]],
    required: ['orderNumber'], placeholders: ['orderNumber'], buttonLabel: 'Open finance',
    sample: { orderNumber: 'FE-482913-2', itemLabel: 'Pearl Drop Earrings', refundAmount: 'PKR 1,450', commissionAmount: 'PKR 145' },
  }),
  sellerTemplate({
    id: 'seller.settlement_pending', name: 'Earnings recorded and on hold (with commission)', status: 'Settlement pending', tone: 'pending',
    subject: (v) => `Earnings recorded for order ${v.orderNumber}`,
    intro: (v) => `Your earnings for this delivered order are recorded and on hold${v.holdUntil ? ` until ${v.holdUntil}` : ''}. After the hold period (and if there is no open return) they move to your available balance.`,
    rows: (v) => [['Order', v.orderNumber], ['Sales', v.saleAmount], ['FASTXHORIZON commission', v.commissionAmount], ['Other deductions', v.deductionsAmount], ['Your earnings', v.netAmount], ['On hold until', v.holdUntil]],
    required: ['orderNumber'], placeholders: ['orderNumber'], buttonLabel: 'Open finance',
    sample: { orderNumber: 'FE-482913-2', saleAmount: 'PKR 11,850', commissionAmount: 'PKR 1,185', deductionsAmount: '', netAmount: 'PKR 10,665', holdUntil: '31 Dec 2026' },
  }),
  sellerTemplate({
    id: 'seller.settlement_released', name: 'Earnings released — now available to withdraw', status: 'Settlement released', tone: 'success',
    subject: (v) => `Earnings released for order ${v.orderNumber}`,
    intro: () => 'The hold period for this order is over. Your earnings were released to your available balance and can be withdrawn to your verified bank account.',
    rows: (v) => [['Order', v.orderNumber], ['Released to available balance', v.amount]],
    required: ['orderNumber'], placeholders: ['orderNumber'], buttonLabel: 'Open finance',
    sample: { orderNumber: 'FE-482913-2', amount: 'PKR 10,665' },
  }),
  sellerTemplate({
    id: 'seller.withdrawal_requested', name: 'Withdrawal requested', status: 'Withdrawal requested', tone: 'pending',
    subject: (v) => `Withdrawal request received: ${v.amount}`,
    intro: () => 'We received your withdrawal request. The amount is reserved from your available balance while our finance team reviews it.',
    rows: (v) => [['Amount', v.amount], ['Bank', v.bankName], ['Account', v.accountMasked]],
    notice: () => ({ tone: 'info', title: 'Did not request this?', text: 'If you did not request this withdrawal, change your password and contact info@fastxhorizon.com immediately.' }),
    required: ['amount'], buttonLabel: 'Open finance', sample: { amount: 'PKR 25,000', bankName: 'Meezan Bank', accountMasked: '••••••••9012' },
  }),
  sellerTemplate({
    id: 'seller.withdrawal_approved', name: 'Withdrawal approved', status: 'Withdrawal approved', tone: 'success',
    subject: (v) => `Withdrawal approved: ${v.amount}`,
    intro: () => 'Your withdrawal request was approved. We will send the payment to your verified bank account and email you when it is paid.',
    rows: (v) => [['Amount', v.amount]], required: ['amount'], buttonLabel: 'Open finance', sample: { amount: 'PKR 25,000' },
  }),
  sellerTemplate({
    id: 'seller.withdrawal_rejected', name: 'Withdrawal rejected', status: 'Withdrawal rejected', tone: 'danger',
    subject: (v) => `Withdrawal not approved: ${v.amount}`,
    intro: () => 'Your withdrawal request was not approved. The amount is back in your available balance.',
    rows: (v) => [['Amount', v.amount]], notice: reasonNotice('Reason', 'danger'), required: ['amount'], buttonLabel: 'Open finance',
    sample: { amount: 'PKR 25,000', reason: 'The bank account title does not match the store owner.' },
  }),
  sellerTemplate({
    id: 'seller.withdrawal_completed', name: 'Withdrawal paid (completed)', status: 'Paid', tone: 'success',
    subject: (v) => `Withdrawal paid: ${v.amount}`,
    intro: () => 'Your withdrawal was paid to your bank account. Bank transfers can take up to one working day to appear.',
    rows: (v) => [['Amount', v.amount], ['Bank', v.bankName], ['Account', v.accountMasked], ['Bank reference', v.reference]],
    required: ['amount'], buttonLabel: 'Open finance', sample: { amount: 'PKR 25,000', bankName: 'Meezan Bank', accountMasked: '••••••••9012', reference: '••••4471' },
  }),
  sellerTemplate({
    id: 'seller.withdrawal_failed', name: 'Withdrawal failed or bank payment returned', status: (v) => v.statusLabel || 'Withdrawal failed', tone: 'danger',
    subject: (v) => `${v.statusLabel || 'Withdrawal failed'}: ${v.amount}`,
    intro: () => 'The bank payment for your withdrawal did not go through. The amount is back in your available balance. Please check your bank details before requesting again.',
    rows: (v) => [['Amount', v.amount]], notice: reasonNotice('Reason', 'danger'), required: ['amount'], placeholders: ['statusLabel'], buttonLabel: 'Open finance',
    sample: { amount: 'PKR 25,000', statusLabel: 'Withdrawal failed', reason: 'The receiving bank returned the transfer.' },
  }),

  // ------------------------------------------------------------ support
  sellerTemplate({
    id: 'seller.ticket_received', name: 'Seller support ticket received', status: 'Ticket received', tone: 'pending',
    subject: (v) => `[${v.ticketNumber}] We received your support request`,
    intro: () => 'Thank you for contacting FASTXHORIZON Seller Support. Our team will reply in your Seller Centre and we will email you when there is a reply.',
    rows: (v) => [['Ticket', v.ticketNumber], ['Subject', v.subject]], required: ['ticketNumber'], placeholders: ['ticketNumber'],
    buttonLabel: 'View ticket', sample: { ticketNumber: 'ST-MJ1K2-3F4A', subject: 'Question about withdrawal timing' },
  }),
  sellerTemplate({
    id: 'seller.ticket_replied', name: 'Seller support replied', status: 'New reply', tone: 'info',
    subject: (v) => `[${v.ticketNumber}] Seller Support replied`,
    intro: () => 'Seller Support replied to your ticket. For your privacy the reply is shown only in your Seller Centre.',
    rows: (v) => [['Ticket', v.ticketNumber], ['Subject', v.subject]], required: ['ticketNumber'], placeholders: ['ticketNumber'],
    buttonLabel: 'Read the reply', sample: { ticketNumber: 'ST-MJ1K2-3F4A', subject: 'Question about withdrawal timing' },
  }),
  sellerTemplate({
    id: 'seller.ticket_resolved', name: 'Seller support ticket resolved or closed', status: (v) => v.statusLabel || 'Resolved', tone: 'success',
    subject: (v) => `[${v.ticketNumber}] Your ticket is ${String(v.statusLabel || 'resolved').toLowerCase()}`,
    intro: (v) => (v.statusLabel === 'Closed' ? 'Your support ticket was closed. If you need more help, open a new ticket in your Seller Centre.' : 'Your support ticket was marked as resolved. If the issue is not solved, reply to the ticket in your Seller Centre to reopen it.'),
    rows: (v) => [['Ticket', v.ticketNumber], ['Subject', v.subject]], required: ['ticketNumber'], placeholders: ['ticketNumber', 'statusLabel'],
    buttonLabel: 'View ticket', sample: { ticketNumber: 'ST-MJ1K2-3F4A', subject: 'Question about withdrawal timing', statusLabel: 'Resolved' },
  }),
  sellerTemplate({
    id: 'seller.ticket_reopened', name: 'Seller support ticket reopened', status: 'Reopened', tone: 'pending',
    subject: (v) => `[${v.ticketNumber}] Your ticket was reopened`,
    intro: () => 'Your reply reopened this support ticket. Our team will look at it again and reply in your Seller Centre.',
    rows: (v) => [['Ticket', v.ticketNumber], ['Subject', v.subject]], required: ['ticketNumber'], placeholders: ['ticketNumber'],
    buttonLabel: 'View ticket', sample: { ticketNumber: 'ST-MJ1K2-3F4A', subject: 'Question about withdrawal timing' },
  }),

  // ------------------------------------------------------------ agreements & security
  sellerTemplate({
    id: 'seller.agreement_updated', name: 'Seller agreement or policy updated (new version)', status: 'Agreement updated', tone: 'info',
    subject: (v) => `Updated: ${v.policyTitle} (version ${v.version})`,
    intro: (v) => `We updated the ${v.policyTitle}. The new version is ${v.version}. Please read it in your Seller Centre.`,
    rows: (v) => [['Document', v.policyTitle], ['New version', v.version], ['Previous version', v.previousVersion]],
    required: ['policyTitle', 'version'], placeholders: ['policyTitle', 'version'], buttonLabel: 'Read the update',
    sample: { policyTitle: 'Seller Agreement', version: '1.1', previousVersion: '1.0' },
  }),
  sellerTemplate({
    id: 'seller.security_alert', name: 'Seller security alert (payout bank account change)', status: 'Security alert', tone: 'warning',
    subject: (v) => `Security alert: ${v.alertTitle}`,
    intro: (v) => v.alertText,
    rows: (v) => [['What happened', v.alertTitle], ['When', v.at], ['Bank', v.bankName], ['Account', v.accountMasked]],
    notice: () => ({ tone: 'danger', title: 'Was this not you?', text: 'Change your password now and contact info@fastxhorizon.com. Payouts to a new bank account are only made after our team verifies it.' }),
    required: ['alertTitle', 'alertText'], buttonLabel: 'Review your account',
    sample: { alertTitle: 'New payout bank account submitted', alertText: 'A new payout bank account was submitted for your store. It will be used only after our team verifies it.', at: '24 Dec 2026, 14:05', bankName: 'Meezan Bank', accountMasked: '••••••••9012' },
  }),
];

module.exports = { SELLER_TEMPLATES, sellerTemplate };
