const mongoose = require('mongoose');
const customerAuth = require('./auth');
const User = require('../models/user');
const Merchant = require('../models/merchant');
const SellerApplication = require('../models/sellerApplication');
const { getFlags } = require('../services/marketplace/settings');

/**
 * Seller portal authentication. Sellers sign in with their normal customer
 * account (same JWT as the storefront). Each request loads the seller's own
 * application and merchant from the token's user id only: no endpoint ever
 * accepts a merchant id from the client, which rules out cross-seller access.
 */
async function loadSeller(req, res, next) {
  try {
    if (!mongoose.isValidObjectId(req.user?.id)) return res.status(401).json({ code: 'unauthorized', message: 'Please sign in.' });
    const user = await User.findById(req.user.id).select('name email status emailVerifiedAt').lean();
    if (!user || user.status !== 'active') return res.status(401).json({ code: 'unauthorized', message: 'Please sign in.' });
    req.seller = user;
    req.flags = await getFlags();
    [req.application, req.merchant] = await Promise.all([
      SellerApplication.findOne({ userId: user._id }),
      Merchant.findOne({ ownerUserId: user._id, kind: 'third_party' }),
    ]);
    return next();
  } catch (error) {
    return next(error);
  }
}

const sellerAuth = [customerAuth, loadSeller];

function requireMarketplace(req, res, next) {
  if (!req.flags?.marketplaceEnabled) return res.status(403).json({ code: 'feature_disabled', message: 'The FASTXHORIZON marketplace is not open yet.' });
  return next();
}

/**
 * Requires an approved store. `allow` lists merchant statuses that may use
 * the endpoint (read-only screens also allow suspended/restricted sellers).
 */
function requireMerchant(allow = ['active']) {
  return (req, res, next) => {
    if (!req.merchant) return res.status(403).json({ code: 'not_a_seller', message: 'Your seller account has not been approved yet.' });
    if (!allow.includes(req.merchant.status)) {
      const message = req.merchant.status === 'suspended' ? 'Your store is suspended. Contact seller support.'
        : req.merchant.status === 'restricted' ? 'Your store is restricted. This action is unavailable.'
          : req.merchant.status === 'terminated' ? 'Your seller account has been closed.'
            : 'Your store is not active.';
      return res.status(403).json({ code: `merchant_${req.merchant.status}`, message });
    }
    return next();
  };
}

const READ_STATUSES = ['active', 'restricted', 'suspended'];

module.exports = { sellerAuth, loadSeller, requireMarketplace, requireMerchant, READ_STATUSES };
