const { SellerNotification } = require('../../models/sellerSupport');
const { enqueueAdminNotification } = require('../adminNotifications');

/**
 * In-app seller notifications (stored in MongoDB, shown in the seller
 * dashboard). Email delivery for marketplace events is NOT wired yet: the
 * email system is inactive until a Super Admin activates it, and marketplace
 * email templates still need approval. Nothing here claims an email was sent.
 */
async function toSeller({ userId, merchantId = null, type, title, body = '', link = '', dedupeKey }) {
  if (!userId) return null;
  try {
    return await SellerNotification.create({ userId, merchantId, type, title, body, link, dedupeKey: dedupeKey || undefined });
  } catch (error) {
    if (error?.code === 11000) return null; // already notified
    console.error('Seller notification failed:', error.message);
    return null;
  }
}

function toAdmins({ type, title, body, dedupeKey, data = {} }) {
  return enqueueAdminNotification({ type, title, body, data, dedupeKey })
    .catch((error) => console.error('Marketplace admin notification failed:', error.message));
}

module.exports = { toSeller, toAdmins };
