const express = require('express');
const { sellerAuth, requireMarketplace } = require('../../middleware/seller');
const onboarding = require('./onboarding');
const portal = require('./portal');

/**
 * Seller portal API (/api/seller). Works for seller.fastxhorizon.com and for
 * the /seller routes of the main storefront: both call this same API with the
 * customer sign-in token.
 */
const router = express.Router();
router.use(sellerAuth);

/** Session bootstrap for the seller portal (always available, even when closed). */
router.get('/me', async (req, res, next) => {
  try {
    return res.json({ data: {
      user: { id: String(req.seller._id), name: req.seller.name, email: req.seller.email, emailVerified: Boolean(req.seller.emailVerifiedAt) },
      flags: req.flags,
      application: req.application ? { id: String(req.application._id), status: req.application.status, sellerType: req.application.sellerType, currentStep: req.application.currentStep } : null,
      merchant: req.merchant ? portal.storeView(req.merchant) : null,
    } });
  } catch (error) { return next(error); }
});

router.use(requireMarketplace);
router.use(onboarding);
router.use(portal);

module.exports = router;
