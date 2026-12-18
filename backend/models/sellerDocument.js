const mongoose = require('mongoose');

/**
 * A verification document uploaded by a seller applicant. The file lives in
 * private storage (never under a public static path); `storageKey` is a
 * relative path inside the private seller-document root and is never sent to
 * the browser. Downloads go through authorised endpoints only.
 */
const SellerDocumentSchema = new mongoose.Schema({
  applicationId: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerApplication', required: true, index: true },
  userId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  merchantId: { type: mongoose.Schema.Types.ObjectId, ref: 'Merchant', default: null, index: true },
  docType: { type: String, required: true, trim: true, maxlength: 60 },
  originalName: { type: String, trim: true, maxlength: 160, default: '' },
  mimeType: { type: String, enum: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], required: true },
  size: { type: Number, min: 1, required: true },
  sha256: { type: String, required: true },
  storageKey: { type: String, required: true, select: false },
  // pending → approved | rejected | replacement_requested; a newer upload of
  // the same type marks the previous one 'superseded'. Decisions on one
  // document never change any other document.
  status: { type: String, enum: ['pending', 'approved', 'rejected', 'replacement_requested', 'superseded'], default: 'pending', index: true },
  sellerNote: { type: String, maxlength: 500, default: '' },
  reviewNote: { type: String, maxlength: 1000, default: '' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'Admin', default: null },
  reviewedAt: { type: Date, default: null },
  supersededBy: { type: mongoose.Schema.Types.ObjectId, ref: 'SellerDocument', default: null },
  history: [{
    _id: false,
    action: { type: String, required: true },
    actor: { type: String, enum: ['seller', 'admin', 'system'], required: true },
    actorEmail: { type: String, default: '' },
    note: { type: String, maxlength: 1000, default: '' },
    at: { type: Date, default: Date.now },
  }],
}, { timestamps: true });

SellerDocumentSchema.index({ applicationId: 1, docType: 1, status: 1 });

module.exports = mongoose.model('SellerDocument', SellerDocumentSchema);
