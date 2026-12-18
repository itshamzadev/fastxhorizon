const Merchant = require('../../models/merchant');
const Product = require('../../models/product');
const { getFlags } = require('./settings');

/**
 * Keeps `merchantHidden` on third-party products in step with the seller's
 * status and the marketplace master switch. Public product queries exclude
 * merchantHidden: true, so a suspended seller (or switching the marketplace
 * off) hides their whole catalogue at once without touching product status.
 * Official Store products are never hidden by this.
 */
async function syncMerchantVisibility(merchantId) {
  const merchant = await Merchant.findById(merchantId).select('kind status').lean();
  if (!merchant || merchant.kind === 'official') return { hidden: false, modified: 0 };
  const flags = await getFlags();
  const hidden = !(flags.marketplaceEnabled && merchant.status === 'active');
  const result = hidden
    ? await Product.updateMany({ merchantId, merchantHidden: { $ne: true } }, { $set: { merchantHidden: true } })
    : await Product.updateMany({ merchantId, merchantHidden: true }, { $unset: { merchantHidden: 1 } });
  return { hidden, modified: result.modifiedCount || 0 };
}

async function syncAllThirdPartyVisibility() {
  const merchants = await Merchant.find({ kind: 'third_party' }).select('_id').lean();
  let modified = 0;
  for (const merchant of merchants) {
    // eslint-disable-next-line no-await-in-loop
    modified += (await syncMerchantVisibility(merchant._id)).modified;
  }
  return { merchants: merchants.length, modified };
}

/**
 * Condition added to every public product query: hidden sellers are excluded
 * and a third-party product must be published. Official products have no
 * approvalStatus (null matches), so they are not affected.
 */
const PUBLIC_MERCHANT_CONDITION = Object.freeze({ merchantHidden: { $ne: true }, approvalStatus: { $in: [null, 'published'] } });

module.exports = { syncMerchantVisibility, syncAllThirdPartyVisibility, PUBLIC_MERCHANT_CONDITION };
