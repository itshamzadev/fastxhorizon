/**
 * Seller email gate: the rules that decide whether a seller email may be
 * queued or sent. Seller email is independent of, and stricter than, the
 * global email switch:
 *
 *   - the global email system must be active (unchanged rules), AND
 *   - seller email must be activated separately (EmailSettings.sellerActive),
 *   - the event must be after the seller activation cutoff (no backfill),
 *   - the seller sender must be configured (EMAIL_SELLERS_FROM, or an
 *     explicitly configured fallback identity) and, on a real transport,
 *     verified by a confirmed test delivery of that exact address.
 *
 * The per-event switch (automation) is checked by enqueueEmail as for every
 * other event; all seller automations default to OFF.
 */
const config = require('./config');
const { sellerIdentity } = require('./senderRegistry');

function verificationFor(settings, key) {
  const stored = settings?.senderVerification?.get ? settings.senderVerification.get(key) : settings?.senderVerification?.[key];
  return stored ? (stored.toObject ? stored.toObject() : stored) : null;
}

/**
 * Whether the seller sender may be used. A dedicated address must have its
 * own confirmed test for that exact address. A fallback identity counts as
 * verified when that existing identity was confirmed, or when a seller test
 * from the same address was confirmed.
 */
function sellerSenderStatus(settings) {
  const identity = sellerIdentity();
  const own = verificationFor(settings, 'sellers') || {};
  const ownVerified = Boolean(own.confirmedAt) && Boolean(identity.address) && String(own.address || '').toLowerCase() === identity.address;
  let fallbackVerified = false;
  if (identity.source === 'fallback' && identity.fallbackKey) fallbackVerified = Boolean(verificationFor(settings, identity.fallbackKey)?.confirmedAt);
  const verified = identity.configured && (ownVerified || fallbackVerified);
  const requiresVerification = config.isRealTransport();
  return {
    identity, verification: own, verified, requiresVerification,
    ready: identity.configured && (verified || !requiresVerification),
  };
}

/** Why a seller email must not be queued now, or null when it may. */
function sellerBlockReason(settings, eventAt = new Date()) {
  if (!settings?.active) return 'email_system_inactive';
  if (!settings.sellerActive) return 'seller_email_inactive';
  if (!settings.sellerActivationCutoffAt) return 'seller_email_inactive';
  if (new Date(eventAt) < new Date(settings.sellerActivationCutoffAt)) return 'before_seller_activation';
  if (!sellerSenderStatus(settings).ready) return 'seller_sender_not_ready';
  return null;
}

/** Whether the worker may send (non-test) seller jobs right now. */
function sellerSendingAllowed(settings) {
  return Boolean(settings?.active && settings.sellerActive && sellerSenderStatus(settings).ready);
}

module.exports = { sellerSenderStatus, sellerBlockReason, sellerSendingAllowed, verificationFor };
