const mongoose = require('mongoose');

/**
 * Marketplace audit trail: seller verification, product approval, finance,
 * settings and document access. Metadata must never contain full CNIC, bank
 * account numbers or document contents (only ids and masked values).
 */
const MarketplaceAuditSchema = new mongoose.Schema({
  actorType: { type: String, enum: ['admin', 'seller', 'system'], required: true },
  actorId: { type: mongoose.Schema.Types.ObjectId, default: null },
  actorEmail: { type: String, default: '' },
  action: { type: String, required: true, maxlength: 80 },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null, index: true },
  targetType: { type: String, maxlength: 40, default: '' },
  targetId: { type: String, maxlength: 60, default: '' },
  ip: { type: String, default: '' },
  metadata: { type: mongoose.Schema.Types.Mixed, default: {} },
}, { timestamps: { createdAt: true, updatedAt: false } });

MarketplaceAuditSchema.index({ createdAt: -1 });
MarketplaceAuditSchema.index({ action: 1, createdAt: -1 });

module.exports = mongoose.model('MarketplaceAudit', MarketplaceAuditSchema);
