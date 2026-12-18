const MarketplaceAudit = require('../../models/marketplaceAudit');

/** Best-effort audit write; never fails the business operation. */
async function record({ actorType, actorId = null, actorEmail = '', action, merchantId = null, targetType = '', targetId = '', ip = '', metadata = {} }) {
  try {
    await MarketplaceAudit.create({ actorType, actorId, actorEmail, action, merchantId, targetType, targetId: targetId ? String(targetId) : '', ip, metadata });
  } catch (error) {
    console.error('Marketplace audit write failed:', error.message);
  }
}

function fromAdmin(req, action, extra = {}) {
  return record({ actorType: 'admin', actorId: req.admin?._id, actorEmail: req.admin?.email || '', ip: req.ip || '', action, ...extra });
}

function fromSeller(req, action, extra = {}) {
  return record({ actorType: 'seller', actorId: req.user?.id || null, actorEmail: req.seller?.email || '', ip: req.ip || '', action, merchantId: req.merchant?._id || null, ...extra });
}

module.exports = { record, fromAdmin, fromSeller };
