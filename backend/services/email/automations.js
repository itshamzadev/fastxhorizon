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

  // Reports (schedules are configured separately)
  { key: 'report.daily', group: 'reports', label: 'Daily sales report', defaultEnabled: true },
  { key: 'report.weekly', group: 'reports', label: 'Weekly business report', defaultEnabled: true },
  { key: 'report.monthly', group: 'reports', label: 'Monthly business report', defaultEnabled: true },
];

const GROUPS = {
  account: 'Welcome & account', security: 'Account security (essential)', orders: 'Order notifications', payments: 'Payment notifications',
  billing: 'Invoices & billing', support: 'Support acknowledgements', marketing: 'Marketing', internal: 'Internal notifications', reports: 'Internal reports',
};

const byKey = new Map(AUTOMATIONS.map((item) => [item.key, item]));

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

module.exports = { AUTOMATIONS, GROUPS, getAutomation, isAutomationEnabled, storageKey };
