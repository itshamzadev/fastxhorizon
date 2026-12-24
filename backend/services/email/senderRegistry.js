/**
 * Central sender identities. The communication policy is enforced here:
 *
 *   info@         the only address a person may send from (manual replies),
 *                 also used for approved system mail such as support
 *                 acknowledgements
 *   all others    automated system senders only; no admin can compose as them
 *
 * Every customer-facing message carries Reply-To: info@ so replies reach the
 * central inbox.
 */
const { env, allowedSenderDomain } = require('./config');

const IDENTITIES = [
  { key: 'general', label: 'General communication', envKey: 'EMAIL_MANUAL_FROM', fallback: 'info@fastxhorizon.com', name: 'FASTXHORIZON', mode: 'manual', purpose: 'Manual customer replies, support, business correspondence and approved system mail.' },
  { key: 'orders', label: 'Orders', envKey: 'EMAIL_ORDERS_FROM', fallback: 'orders@fastxhorizon.com', name: 'FASTXHORIZON Orders', mode: 'automated', purpose: 'Order placed, confirmation, fulfilment and delivery updates.' },
  { key: 'payments', label: 'Payments', envKey: 'EMAIL_PAYMENTS_FROM', fallback: 'payments@fastxhorizon.com', name: 'FASTXHORIZON Payments', mode: 'automated', purpose: 'Payment proof, verification, rejection and refunds.' },
  { key: 'accounts', label: 'Accounts & billing', envKey: 'EMAIL_ACCOUNTS_FROM', fallback: 'accounts@fastxhorizon.com', name: 'FASTXHORIZON Accounts', mode: 'automated', purpose: 'Invoices, payment receipts, refund receipts and credit notes.' },
  { key: 'security', label: 'Security', envKey: 'EMAIL_SECURITY_FROM', fallback: 'security@fastxhorizon.com', name: 'FASTXHORIZON Security', mode: 'automated', purpose: 'Email verification, codes, password reset and account security notices.' },
  { key: 'marketing', label: 'Marketing', envKey: 'EMAIL_MARKETING_FROM', fallback: 'marketing@fastxhorizon.com', name: 'FASTXHORIZON', mode: 'automated', purpose: 'Newsletter confirmation and consented marketing campaigns.' },
  { key: 'notifications', label: 'Internal notifications', envKey: 'EMAIL_NOTIFICATIONS_FROM', fallback: 'notifications@fastxhorizon.com', name: 'FASTXHORIZON Notifications', mode: 'automated', purpose: 'Internal alerts and scheduled business reports for management.' },
  { key: 'system', label: 'General system', envKey: 'EMAIL_GENERAL_FROM', fallback: 'no-reply@fastxhorizon.com', name: 'FASTXHORIZON', mode: 'automated', purpose: 'Welcome and general account notifications.' },
];

const EMAIL_PATTERN = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i;

class SenderPolicyError extends Error {
  constructor(message) { super(message); this.code = 'sender_policy'; this.status = 403; }
}

function addressFor(identity) {
  return env(identity.envKey, identity.fallback).toLowerCase();
}

function replyToAddress() {
  return env('EMAIL_REPLY_TO', 'info@fastxhorizon.com').toLowerCase();
}

function identities() {
  return IDENTITIES.map((identity) => {
    const address = addressFor(identity);
    const problems = [];
    if (!EMAIL_PATTERN.test(address)) problems.push('Address is not a valid email address.');
    else if (!address.endsWith(`@${allowedSenderDomain()}`)) problems.push(`Address must belong to ${allowedSenderDomain()}.`);
    return {
      key: identity.key, label: identity.label, name: identity.key === 'general' ? env('EMAIL_FROM_NAME', identity.name) : identity.name,
      address, mode: identity.mode, purpose: identity.purpose, manualAllowed: identity.mode === 'manual', envKey: identity.envKey, problems,
    };
  });
}

/**
 * Seller sender (sellers@). Deliberately NOT one of the eight identities
 * above: it never counts toward the global activation checklist, so adding it
 * cannot interrupt existing production email. It is usable only when
 *   - EMAIL_SELLERS_FROM is set to a valid company address, or
 *   - EMAIL_SELLERS_FALLBACK_IDENTITY explicitly names one of the eight
 *     existing (already verified) identities to send seller email from.
 * Without either, seller email has no sender and stays disabled.
 */
const SELLER_IDENTITY = { key: 'sellers', label: 'Seller communication', envKey: 'EMAIL_SELLERS_FROM', fallbackEnvKey: 'EMAIL_SELLERS_FALLBACK_IDENTITY', name: 'FASTXHORIZON Sellers', mode: 'automated', purpose: 'Seller account, product, order, settlement, withdrawal and support notifications for marketplace sellers.' };
const SELLER_FALLBACK_ALLOWED = ['general', 'notifications', 'system'];

function sellerIdentity() {
  const dedicated = env(SELLER_IDENTITY.envKey).toLowerCase();
  const fallbackKey = env(SELLER_IDENTITY.fallbackEnvKey).toLowerCase();
  const problems = [];
  let address = '';
  let source = 'none';
  let name = env('EMAIL_SELLERS_FROM_NAME', SELLER_IDENTITY.name);
  if (dedicated) {
    address = dedicated;
    source = 'dedicated';
    if (!EMAIL_PATTERN.test(address)) problems.push('EMAIL_SELLERS_FROM is not a valid email address.');
    else if (!address.endsWith(`@${allowedSenderDomain()}`)) problems.push(`EMAIL_SELLERS_FROM must belong to ${allowedSenderDomain()}.`);
  } else if (fallbackKey) {
    source = 'fallback';
    const base = IDENTITIES.find((item) => item.key === fallbackKey);
    if (!base || !SELLER_FALLBACK_ALLOWED.includes(fallbackKey)) problems.push(`EMAIL_SELLERS_FALLBACK_IDENTITY must be one of: ${SELLER_FALLBACK_ALLOWED.join(', ')}.`);
    else {
      address = addressFor(base);
      if (!EMAIL_PATTERN.test(address) || !address.endsWith(`@${allowedSenderDomain()}`)) problems.push(`The fallback identity ${fallbackKey} has an invalid address.`);
    }
  } else {
    problems.push('Seller sender not configured: set EMAIL_SELLERS_FROM (for example sellers@fastxhorizon.com) after creating it in Google Workspace.');
  }
  return {
    key: SELLER_IDENTITY.key, label: SELLER_IDENTITY.label, name, address, mode: SELLER_IDENTITY.mode, purpose: SELLER_IDENTITY.purpose,
    manualAllowed: false, envKey: SELLER_IDENTITY.envKey, fallbackEnvKey: SELLER_IDENTITY.fallbackEnvKey, fallbackKey: source === 'fallback' ? fallbackKey : '',
    source, configured: source !== 'none' && !problems.length, optional: true, problems,
  };
}

function getIdentity(key) {
  const identity = key === SELLER_IDENTITY.key ? sellerIdentity() : identities().find((item) => item.key === key);
  if (!identity) throw new SenderPolicyError(`Unknown sender identity "${key}".`);
  if (identity.problems.length) throw new SenderPolicyError(`Sender ${identity.address} is misconfigured: ${identity.problems.join(' ')}`);
  return identity;
}

/** Like getIdentity, but returns null instead of throwing (admin views). */
function findIdentity(key) {
  try { return getIdentity(key); } catch { return null; }
}

/**
 * The only way to obtain a From address. A manual (human) message may only
 * use the info@ identity; automated identities refuse manual use.
 */
function resolveSender(key, { manual = false } = {}) {
  const identity = getIdentity(key);
  if (manual && !identity.manualAllowed) throw new SenderPolicyError(`${identity.address} is an automated sender and cannot be used for manual email.`);
  return identity;
}

function manualSender() {
  return resolveSender('general', { manual: true });
}

/** Header-safe display name: no quotes, angle brackets or line breaks. */
function formatFrom(identity) {
  const name = String(identity.name || 'FASTXHORIZON').replace(/["<>\r\n]/g, '').trim() || 'FASTXHORIZON';
  return { name, address: identity.address };
}

module.exports = { IDENTITIES, SELLER_IDENTITY, SELLER_FALLBACK_ALLOWED, EMAIL_PATTERN, SenderPolicyError, identities, sellerIdentity, getIdentity, findIdentity, resolveSender, manualSender, replyToAddress, formatFrom };
