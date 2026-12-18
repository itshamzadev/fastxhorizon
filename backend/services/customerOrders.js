const mongoose = require('mongoose');

/**
 * Which orders a signed-in customer may see.
 *
 * - Orders placed while signed in (userId) always belong to the account.
 * - Guest orders (userId null) are matched by email ONLY when the account's
 *   email address has been verified. Without that check anyone could register
 *   with someone else's email and read their guest orders.
 */
function customerOrderFilter(user, userId) {
  const ors = [];
  if (mongoose.Types.ObjectId.isValid(userId)) ors.push({ userId });
  const email = String(user?.email || '').trim().toLowerCase();
  if (email && user?.emailVerifiedAt) ors.push({ email, userId: null });
  return ors.length ? { $or: ors } : null;
}

module.exports = { customerOrderFilter };
