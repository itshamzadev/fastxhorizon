/**
 * Every automated email event, with its group, default and whether it is
 * essential (account access depends on it). Admins switch events on/off in
 * Email Management → Email Automations; essential events need an explicit
 * risk acknowledgement and re-authentication to disable.
 */
const AUTOMATIONS = [
  // Account & security
  { key: 'account.welcome', group: 'account', label: 'Welcome email after registration', defaultEnabled: true },
  { key: 'account.email_verification', group: 'security', label: 'Email address verification (link + one-time code)', defaultEnabled: true, essential: true, dependency: 'Customers cannot confirm their email address without it.' },
  { key: 'account.password_reset', group: 'security', label: 'Password reset link', defaultEnabled: true, essential: true, dependency: 'Password recovery stops working for every customer while this is off.' },
  { key: 'account.password_changed', group: 'security', label: 'Password changed notice', defaultEnabled: true, essential: true, dependency: 'Customers are no longer warned when their password changes.' },
  { key: 'account.email_changed', group: 'security', label: 'Email address changed notice (old and new address)', defaultEnabled: true, essential: true, dependency: 'Customers are no longer warned when their login email changes.' },

  // Orders
  { key: 'order.placed', group: 'orders', label: 'Order placed (incl. awaiting availability confirmation)', defaultEnabled: true },
  { key: 'order.availability_confirmed', group: 'orders', label: 'Supplier availability confirmed', defaultEnabled: true },
  { key: 'order.availability_unavailable', group: 'orders', label: 'Item could not be confirmed (unavailable)', defaultEnabled: true },
  { key: 'order.processing', group: 'orders', label: 'Order being processed', defaultEnabled: true },
  { key: 'order.packed', group: 'orders', label: 'Order packed', defaultEnabled: true },
  { key: 'order.ready_for_dispatch', group: 'orders', label: 'Ready for dispatch', defaultEnabled: true },
  { key: 'order.dispatched', group: 'orders', label: 'Order dispatched (with courier and tracking when recorded)', defaultEnabled: true },
  { key: 'order.tracking_updated', group: 'orders', label: 'Tracking number assigned or updated', defaultEnabled: true },
  { key: 'order.out_for_delivery', group: 'orders', label: 'Out for delivery (when confirmed by staff)', defaultEnabled: true },
  { key: 'order.delivered', group: 'orders', label: 'Delivered (when confirmed by staff)', defaultEnabled: true },
  { key: 'order.delivery_failed', group: 'orders', label: 'Delivery attempt failed', defaultEnabled: true },
  { key: 'order.cancelled', group: 'orders', label: 'Order cancelled', defaultEnabled: true },
  { key: 'order.returned', group: 'orders', label: 'Order returned', defaultEnabled: true },

  // Payments
  { key: 'payment.submitted', group: 'payments', label: 'Payment proof received — under review', defaultEnabled: true },
  { key: 'payment.resubmitted', group: 'payments', label: 'Payment proof resubmitted — under review', defaultEnabled: true },
  { key: 'payment.approved', group: 'payments', label: 'Payment verified (after staff confirmed the funds)', defaultEnabled: true },
  { key: 'payment.rejected', group: 'payments', label: 'Payment rejected — resubmission instructions', defaultEnabled: true },
  { key: 'refund.initiated', group: 'payments', label: 'Refund initiated', defaultEnabled: true },
  { key: 'refund.completed', group: 'payments', label: 'Refund completed (only with a real repayment reference)', defaultEnabled: true },

  // Billing
  { key: 'billing.invoice', group: 'billing', label: 'Invoice / payment receipt PDF', defaultEnabled: true },
  { key: 'billing.credit_note', group: 'billing', label: 'Refund credit note PDF', defaultEnabled: true },

  // Support
  { key: 'support.acknowledgement', group: 'support', label: 'Support request acknowledgement', defaultEnabled: true },

  // Marketing
  { key: 'marketing.newsletter_confirmation', group: 'marketing', label: 'Newsletter subscription confirmation (double opt-in)', defaultEnabled: true },
  { key: 'marketing.campaigns', group: 'marketing', label: 'Approved marketing campaigns', defaultEnabled: true },

  // Internal
  { key: 'internal.new_order', group: 'internal', label: 'New customer order', defaultEnabled: true },
  { key: 'internal.high_value_order', group: 'internal', label: 'High-value order', defaultEnabled: true },
  { key: 'internal.payment_submitted', group: 'internal', label: 'New manual payment submission', defaultEnabled: true },
  { key: 'internal.payment_rejected', group: 'internal', label: 'Payment verification failed / rejected', defaultEnabled: true },
  { key: 'internal.support_message', group: 'internal', label: 'New customer support inquiry', defaultEnabled: true },
  { key: 'internal.refund_requested', group: 'internal', label: 'Refund started', defaultEnabled: true },
  { key: 'internal.return_recorded', group: 'internal', label: 'Order return recorded', defaultEnabled: true },
  { key: 'internal.availability_issue', group: 'internal', label: 'Supplier availability issue', defaultEnabled: true },
  { key: 'internal.stock_alert', group: 'internal', label: 'Low-stock and out-of-stock products', defaultEnabled: true },
  { key: 'internal.database', group: 'internal', label: 'Database releases, conflicts and backup failures', defaultEnabled: true },
  { key: 'internal.system', group: 'internal', label: 'Failed background jobs and email delivery problems', defaultEnabled: true },
  { key: 'internal.security', group: 'internal', label: 'Security incidents and suspicious admin activity', defaultEnabled: true },

  // Seller email automation. All default OFF: they also need the separate
  // seller activation (Email Management → Seller Emails) and a verified
  // seller sender. Each goes only to the store owner's own account email.
  { key: 'seller.application_received', group: 'seller_account', label: 'Seller application received', defaultEnabled: false, seller: true },
  { key: 'seller.application_under_review', group: 'seller_account', label: 'Seller application under review', defaultEnabled: false, seller: true },
  { key: 'seller.documents_required', group: 'seller_account', label: 'Additional documents or corrections required', defaultEnabled: false, seller: true },
  { key: 'seller.application_approved', group: 'seller_account', label: 'Seller application approved', defaultEnabled: false, seller: true },
  { key: 'seller.application_rejected', group: 'seller_account', label: 'Seller application not approved', defaultEnabled: false, seller: true },
  { key: 'seller.verification_completed', group: 'seller_account', label: 'Payout account verification completed', defaultEnabled: false, seller: true },
  { key: 'seller.store_activated', group: 'seller_account', label: 'Store activated', defaultEnabled: false, seller: true },
  { key: 'seller.store_suspended', group: 'seller_account', label: 'Store suspended, restricted or closed', defaultEnabled: false, seller: true },
  { key: 'seller.store_reactivated', group: 'seller_account', label: 'Store reactivated', defaultEnabled: false, seller: true },
  { key: 'seller.product_submitted', group: 'seller_products', label: 'Product submitted for review', defaultEnabled: false, seller: true },
  { key: 'seller.product_approved', group: 'seller_products', label: 'Product (or product changes) approved', defaultEnabled: false, seller: true },
  { key: 'seller.product_rejected', group: 'seller_products', label: 'Product (or product changes) rejected', defaultEnabled: false, seller: true },
  { key: 'seller.product_revision_required', group: 'seller_products', label: 'Product revision required', defaultEnabled: false, seller: true },
  { key: 'seller.product_published', group: 'seller_products', label: 'Product published (live in the store)', defaultEnabled: false, seller: true },
  { key: 'seller.order_new', group: 'seller_orders', label: 'New order ready to prepare', defaultEnabled: false, seller: true },
  { key: 'seller.order_cancelled', group: 'seller_orders', label: 'Order cancelled', defaultEnabled: false, seller: true },
  { key: 'seller.order_return', group: 'seller_orders', label: 'Return requested or decided', defaultEnabled: false, seller: true },
  { key: 'seller.order_fulfilment', group: 'seller_orders', label: 'Fulfilment update recorded by FASTXHORIZON', defaultEnabled: false, seller: true },
  { key: 'seller.order_delivery', group: 'seller_orders', label: 'Delivery update (delivered / delivery failed)', defaultEnabled: false, seller: true },
  { key: 'seller.commission', group: 'seller_finance', label: 'Commission reversed on a refund', defaultEnabled: false, seller: true },
  { key: 'seller.settlement_pending', group: 'seller_finance', label: 'Earnings recorded and on hold (with commission)', defaultEnabled: false, seller: true },
  { key: 'seller.settlement_released', group: 'seller_finance', label: 'Earnings released — now available to withdraw', defaultEnabled: false, seller: true },
  { key: 'seller.withdrawal_requested', group: 'seller_finance', label: 'Withdrawal requested', defaultEnabled: false, seller: true },
  { key: 'seller.withdrawal_approved', group: 'seller_finance', label: 'Withdrawal approved', defaultEnabled: false, seller: true },
  { key: 'seller.withdrawal_rejected', group: 'seller_finance', label: 'Withdrawal rejected', defaultEnabled: false, seller: true },
  { key: 'seller.withdrawal_completed', group: 'seller_finance', label: 'Withdrawal paid (completed)', defaultEnabled: false, seller: true },
  { key: 'seller.withdrawal_failed', group: 'seller_finance', label: 'Withdrawal failed or bank payment returned', defaultEnabled: false, seller: true },
  { key: 'seller.ticket_received', group: 'seller_support', label: 'Seller support ticket received', defaultEnabled: false, seller: true },
  { key: 'seller.ticket_replied', group: 'seller_support', label: 'Seller support replied', defaultEnabled: false, seller: true },
  { key: 'seller.ticket_resolved', group: 'seller_support', label: 'Seller support ticket resolved or closed', defaultEnabled: false, seller: true },
  { key: 'seller.ticket_reopened', group: 'seller_support', label: 'Seller support ticket reopened', defaultEnabled: false, seller: true },
  { key: 'seller.agreement_updated', group: 'seller_account', label: 'Seller agreement or policy updated (new version)', defaultEnabled: false, seller: true },
  { key: 'seller.security_alert', group: 'seller_account', label: 'Seller security alert (payout bank account change)', defaultEnabled: false, seller: true },

  // Reports (schedules are configured separately)
  { key: 'report.daily', group: 'reports', label: 'Daily sales report', defaultEnabled: true },
  { key: 'report.weekly', group: 'reports', label: 'Weekly business report', defaultEnabled: true },
  { key: 'report.monthly', group: 'reports', label: 'Monthly business report', defaultEnabled: true },
];

const GROUPS = {
  account: 'Welcome & account', security: 'Account security (essential)', orders: 'Order notifications', payments: 'Payment notifications',
  billing: 'Invoices & billing', support: 'Support acknowledgements', marketing: 'Marketing', internal: 'Internal notifications', reports: 'Internal reports',
  seller_account: 'Seller account & store', seller_products: 'Seller products', seller_orders: 'Seller orders', seller_finance: 'Seller money & withdrawals', seller_support: 'Seller support',
};

const byKey = new Map(AUTOMATIONS.map((item) => [item.key, item]));

const SELLER_AUTOMATIONS = AUTOMATIONS.filter((item) => item.seller);

function getAutomation(key) {
  return byKey.get(key) || null;
}

/** Effective on/off for an event given the stored overrides. */
// Map keys cannot contain '.', so 'order.placed' is stored as 'order:placed'.
function storageKey(key) {
  return String(key).split('.').join(':');
}

function isAutomationEnabled(settings, key) {
  const definition = byKey.get(key);
  if (!definition) return false;
  const stored = settings?.automations?.get ? settings.automations.get(storageKey(key)) : settings?.automations?.[storageKey(key)];
  return typeof stored === 'boolean' ? stored : definition.defaultEnabled;
}

module.exports = { AUTOMATIONS, SELLER_AUTOMATIONS, GROUPS, getAutomation, isAutomationEnabled, storageKey };
