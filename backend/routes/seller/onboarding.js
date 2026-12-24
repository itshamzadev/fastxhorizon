const express = require('express');
const multer = require('multer');
const mongoose = require('mongoose');
const SellerApplication = require('../../models/sellerApplication');
const SellerDocument = require('../../models/sellerDocument');
const SellerBankAccount = require('../../models/sellerBankAccount');
const onboarding = require('../../services/marketplace/onboarding');
const requirements = require('../../services/marketplace/requirements');
const documents = require('../../services/marketplace/documents');
const protect = require('../../services/marketplace/protect');
const audit = require('../../services/marketplace/audit');
const notify = require('../../services/marketplace/notify');
const { getSettings } = require('../../services/marketplace/settings');
const { rateLimit } = require('../../services/marketplace/rateLimit');
const { storeCampaignImage, CampaignImageError } = require('../../services/campaignMedia');

const router = express.Router();
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: documents.MAX_BYTES, files: 1, fields: 10 } });

function uploadSingle(req, res, next) {
  upload.single('file')(req, res, (error) => {
    if (!error) return next();
    if (error.code === 'LIMIT_FILE_SIZE') return res.status(413).json({ code: 'document_invalid', message: 'The file is too large.' });
    return res.status(400).json({ code: 'validation_error', message: 'Upload a single file in the "file" field.' });
  });
}

/** What the applicant may see of their own application (no internal notes). */
async function applicationView(application) {
  if (!application) return null;
  const app = application.toObject ? application.toObject() : application;
  const bank = app.bankAccountId ? await SellerBankAccount.findById(app.bankAccountId).lean() : null;
  const checklist = app.sellerType ? await onboarding.documentChecklist(app) : [];
  const { cnicEncrypted, cnicHash, ...personal } = app.personal || {};
  return {
    id: String(app._id), status: app.status, sellerType: app.sellerType, currentStep: app.currentStep,
    personal: { ...personal, cnicMasked: app.personal?.cnicLast4 ? `*****-*******-${app.personal.cnicLast4.slice(-1)} (ends ${app.personal.cnicLast4})` : '' },
    business: app.business, store: app.store,
    bankAccount: bank ? { id: String(bank._id), bankName: bank.bankName, accountHolderName: bank.accountHolderName, accountNumberMasked: bank.accountNumberMasked, ibanMasked: bank.ibanMasked, branchName: bank.branchName, branchCode: bank.branchCode, status: bank.status, reviewNote: bank.reviewNote } : null,
    agreements: app.agreements.map(({ key, version, acceptedAt }) => ({ key, version, acceptedAt })),
    documents: checklist,
    publicMessage: app.publicMessage,
    submittedAt: app.submittedAt, decidedAt: app.decidedAt,
    history: (app.history || []).map(({ action, toStatus, actor, publicNote, at }) => ({ action, status: toStatus, actor, note: publicNote, at })),
    editable: onboarding.EDITABLE_STATUSES.has(app.status),
    // Sent, but details can still be added until our team has verified everything.
    canAdd: onboarding.EDITABLE_STATUSES.has(app.status) || onboarding.OPEN_STATUSES.has(app.status),
    stillNeeded: app.sellerType && app.status !== 'approved' ? await onboarding.verificationProblems(app) : [],
  };
}

function requireRegistration(req, res, next) {
  if (!req.flags?.sellerRegistrationEnabled) return res.status(403).json({ code: 'feature_disabled', message: 'Seller registration is not open yet.' });
  return next();
}

function requireEditable(req, res, next) {
  if (!req.application) return res.status(404).json({ code: 'not_found', message: 'Start your seller application first.' });
  if (!onboarding.EDITABLE_STATUSES.has(req.application.status)) return res.status(409).json({ code: 'not_editable', message: 'Your application is with our team and cannot be changed right now.' });
  return next();
}

/** Details that may also be added after the application was sent. */
function requireAddable(req, res, next) {
  if (req.application && onboarding.OPEN_STATUSES.has(req.application.status)) return next();
  return requireEditable(req, res, next);
}

function sendError(res, error, next) {
  if (error instanceof onboarding.OnboardingError) return res.status(400).json({ code: 'validation_error', message: error.message, fields: error.fields });
  if (error instanceof documents.DocumentError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error instanceof CampaignImageError) return res.status(error.status).json({ code: 'image_invalid', message: error.message });
  if (error?.code === 'ENCRYPTION_KEY_MISSING') return res.status(503).json({ code: 'unavailable', message: 'Seller registration is temporarily unavailable.' });
  if (error?.code === 11000) return res.status(409).json({ code: 'conflict', message: 'That value is already in use.' });
  return next(error);
}

router.get('/application', async (req, res, next) => {
  try { return res.json({ data: await applicationView(req.application) }); } catch (error) { return next(error); }
});

router.post('/application', requireRegistration, rateLimit({ name: 'seller-apply', max: 5, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    if (req.application) return res.json({ data: await applicationView(req.application) });
    if (req.merchant) return res.status(409).json({ code: 'conflict', message: 'You already have a seller account.' });
    const application = await SellerApplication.create({ userId: req.seller._id, status: 'draft', currentStep: 2, history: [{ action: 'created', toStatus: 'draft', actor: 'seller', actorId: req.seller._id, actorEmail: req.seller.email }] });
    req.merchant = null;
    void audit.fromSeller(req, 'seller_application_created', { targetType: 'SellerApplication', targetId: application._id });
    return res.status(201).json({ data: await applicationView(application) });
  } catch (error) { return sendError(res, error, next); }
});

const SECTION_STEP = { 'seller-type': 3, personal: 4, business: 5, store: 8 };

router.put('/application/sections/:section', requireRegistration, (req, res, next) => (['business', 'store'].includes(req.params.section) ? requireAddable : requireEditable)(req, res, next), rateLimit({ name: 'seller-section', max: 120 }), async (req, res, next) => {
  try {
    const { section } = req.params;
    if (!SECTION_STEP[section]) return res.status(404).json({ code: 'not_found', message: 'Unknown section.' });
    // Changing the seller type changes the checklist; uploaded documents stay
    // (they are simply no longer required for the new type).
    const set = await onboarding.validateSection(section, req.body || {}, req.application);
    set.currentStep = Math.max(req.application.currentStep || 2, SECTION_STEP[section]);
    const updated = await SellerApplication.findOneAndUpdate({ _id: req.application._id, status: req.application.status }, { $set: set }, { new: true });
    if (!updated) return res.status(409).json({ code: 'not_editable', message: 'Your application can no longer be changed.' });
    return res.json({ data: await applicationView(updated) });
  } catch (error) { return sendError(res, error, next); }
});

router.post('/application/agreements', requireRegistration, requireEditable, async (req, res, next) => {
  try {
    const agreements = await onboarding.acceptAgreements(req.application, req.body || {}, { ip: req.ip, userAgent: req.get('user-agent') });
    const updated = await SellerApplication.findByIdAndUpdate(req.application._id, { $set: { agreements, currentStep: Math.max(req.application.currentStep, 9) } }, { new: true });
    void audit.fromSeller(req, 'seller_agreements_accepted', { targetType: 'SellerApplication', targetId: updated._id, metadata: { versions: agreements.map((a) => `${a.key}@${a.version}`) } });
    return res.json({ data: await applicationView(updated) });
  } catch (error) { return sendError(res, error, next); }
});

/** Bank details for the application (new pending record each time). */
router.post('/application/bank', requireRegistration, requireAddable, rateLimit({ name: 'seller-bank', max: 10, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const body = req.body || {};
    const errors = {};
    const bankName = String(body.bankName || '').trim().slice(0, 100);
    const accountHolderName = String(body.accountHolderName || '').trim().slice(0, 160);
    const accountNumber = String(body.accountNumber || '').replace(/[\s-]/g, '');
    const iban = requirements.normalizeIban(body.iban);
    if (bankName.length < 2) errors.bankName = 'Choose your bank.';
    if (accountHolderName.length < 3) errors.accountHolderName = 'Enter the account title exactly as the bank shows it.';
    if (!/^[0-9]{6,24}$/.test(accountNumber)) errors.accountNumber = 'Enter a valid account number (digits only).';
    if (!iban) errors.iban = 'Enter a valid Pakistani IBAN (PK + 22 characters).';
    const ownershipDocumentId = body.ownershipDocumentId && mongoose.isValidObjectId(body.ownershipDocumentId) ? body.ownershipDocumentId : null;
    if (ownershipDocumentId && !(await SellerDocument.exists({ _id: ownershipDocumentId, applicationId: req.application._id, docType: 'bank_ownership' }))) errors.ownershipDocumentId = 'Upload the bank ownership document first.';
    if (Object.keys(errors).length) return res.status(400).json({ code: 'validation_error', message: 'Please correct the highlighted fields.', fields: errors });
    const account = await SellerBankAccount.create({
      userId: req.seller._id, applicationId: req.application._id, merchantId: req.merchant?._id || null, bankName, accountHolderName,
      accountNumberEncrypted: protect.encrypt(accountNumber), accountNumberMasked: protect.mask(accountNumber),
      ibanEncrypted: protect.encrypt(iban), ibanMasked: `${iban.slice(0, 4)}${protect.mask(iban.slice(4))}`,
      branchName: String(body.branchName || '').trim().slice(0, 120), branchCode: String(body.branchCode || '').trim().slice(0, 20), ownershipDocumentId,
    });
    if (req.application.bankAccountId) await SellerBankAccount.updateOne({ _id: req.application.bankAccountId, status: 'pending_verification' }, { $set: { status: 'superseded' } });
    const updated = await SellerApplication.findByIdAndUpdate(req.application._id, { $set: { bankAccountId: account._id, currentStep: Math.max(req.application.currentStep, 7) } }, { new: true });
    void audit.fromSeller(req, 'seller_bank_added', { targetType: 'SellerBankAccount', targetId: account._id, metadata: { bankName, accountNumberMasked: account.accountNumberMasked } });
    return res.status(201).json({ data: await applicationView(updated) });
  } catch (error) { return sendError(res, error, next); }
});

router.post('/application/documents', requireRegistration, rateLimit({ name: 'seller-doc', max: 40, windowMs: 60 * 60 * 1000 }), uploadSingle, async (req, res, next) => {
  try {
    if (!req.application) return res.status(404).json({ code: 'not_found', message: 'Start your seller application first.' });
    if (!onboarding.EDITABLE_STATUSES.has(req.application.status) && !onboarding.OPEN_STATUSES.has(req.application.status)) return res.status(409).json({ code: 'not_editable', message: 'Documents cannot be changed right now.' });
    const docType = String(req.body?.docType || '');
    const settings = await getSettings();
    const allowed = requirements.checklistFor(req.application.sellerType, { salesTaxNumber: req.application.business?.salesTaxNumber, ntn: req.application.business?.ntn, overrides: settings.documentRequirementOverrides }).map((item) => item.key);
    if (!allowed.includes(docType)) return res.status(400).json({ code: 'validation_error', message: 'This document type is not part of your checklist.' });
    if (!req.file) return res.status(400).json({ code: 'validation_error', message: 'Choose a file to upload.' });
    if (await SellerDocument.exists({ applicationId: req.application._id, docType, status: 'approved' })) return res.status(409).json({ code: 'not_editable', message: 'This document is already approved.' });
    const stored = await documents.store(req.file.buffer, { scope: 'applications', ownerId: req.application._id });
    const doc = await SellerDocument.create({
      applicationId: req.application._id, userId: req.seller._id, merchantId: req.merchant?._id || null, docType,
      originalName: documents.safeOriginalName(req.file.originalname), mimeType: stored.mimeType, size: stored.size, sha256: stored.sha256, storageKey: stored.storageKey,
      sellerNote: String(req.body?.note || '').slice(0, 500), history: [{ action: 'uploaded', actor: 'seller', actorEmail: req.seller.email }],
    });
    // The new upload replaces earlier non-approved uploads of the same type.
    // Approved documents of OTHER types are never touched.
    await SellerDocument.updateMany({ applicationId: req.application._id, docType, _id: { $ne: doc._id }, status: { $in: ['pending', 'rejected', 'replacement_requested'] } }, { $set: { status: 'superseded', supersededBy: doc._id }, $push: { history: { action: 'superseded', actor: 'system' } } });
    void audit.fromSeller(req, 'seller_document_uploaded', { targetType: 'SellerDocument', targetId: doc._id, metadata: { docType, size: stored.size, mimeType: stored.mimeType } });
    return res.status(201).json({ data: { id: String(doc._id), docType, status: doc.status, mimeType: doc.mimeType, size: doc.size, originalName: doc.originalName }, application: await applicationView(req.application) });
  } catch (error) { return sendError(res, error, next); }
});

router.get('/documents/:id/file', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Document not found.' });
    // Ownership is part of the query: another seller's id simply is not found.
    const doc = await SellerDocument.findOne({ _id: req.params.id, userId: req.seller._id }).select('+storageKey').lean();
    if (!doc) return res.status(404).json({ code: 'not_found', message: 'Document not found.' });
    return documents.send(res, doc);
  } catch (error) { return next(error); }
});

/** Store logo / banner (public images, re-encoded like product media). */
router.post('/application/store-image', requireRegistration, rateLimit({ name: 'seller-img', max: 30, windowMs: 60 * 60 * 1000 }), uploadSingle, async (req, res, next) => {
  try {
    if (!req.application && !req.merchant) return res.status(404).json({ code: 'not_found', message: 'Start your seller application first.' });
    if (!req.file) return res.status(400).json({ code: 'validation_error', message: 'Choose an image.' });
    const image = await storeCampaignImage(req.file.buffer, { minWidth: req.body?.kind === 'banner' ? 1000 : 200 });
    return res.status(201).json({ data: { url: image.url, width: image.width, height: image.height } });
  } catch (error) { return sendError(res, error, next); }
});

router.post('/application/submit', requireRegistration, requireEditable, rateLimit({ name: 'seller-submit', max: 10, windowMs: 60 * 60 * 1000 }), async (req, res, next) => {
  try {
    const problems = await onboarding.submissionProblems(req.application.toObject(), req.seller);
    if (problems.length) return res.status(400).json({ code: 'incomplete', message: 'Your application is not complete yet.', problems });
    if (await onboarding.isBlockedIdentity(req.application._id)) return res.status(403).json({ code: 'identity_blocked', message: 'A seller account with this CNIC or business is suspended, so a new one cannot be opened. Contact support if you think this is a mistake.' });
    if (req.application.personal?.cnicLast4) {
      const app = await SellerApplication.findById(req.application._id).select('+personal.cnicHash').lean();
      const duplicate = await SellerApplication.exists({ _id: { $ne: app._id }, 'personal.cnicHash': app.personal.cnicHash, status: { $in: ['submitted', 'under_review', 'documents_required', 'resubmitted', 'approved', 'suspended', 'restricted'] } });
      if (duplicate) {
        // Not blocking: flagged for the reviewer.
        req.duplicateCnic = true;
      }
    }
    const from = req.application.status;
    const to = from === 'documents_required' ? 'resubmitted' : 'submitted';
    const updated = await SellerApplication.findOneAndUpdate(
      { _id: req.application._id, status: from },
      { $set: { status: to, submittedAt: new Date() }, $push: { history: { action: 'submitted', fromStatus: from, toStatus: to, actor: 'seller', actorId: req.seller._id, actorEmail: req.seller.email, internalNote: req.duplicateCnic ? 'System: the same CNIC appears on another active application.' : '' } } },
      { new: true },
    );
    if (!updated) return res.status(409).json({ code: 'conflict', message: 'Your application changed. Reload and try again.' });
    void audit.fromSeller(req, 'seller_application_submitted', { targetType: 'SellerApplication', targetId: updated._id, metadata: { status: to, duplicateCnic: Boolean(req.duplicateCnic) } });
    void notify.toAdmins({ type: 'seller_application', title: 'Seller application submitted', body: `${updated.store?.name || 'A seller'} submitted an application for review.`, dedupeKey: `seller-app:${updated._id}:${to}:${updated.submittedAt.getTime()}`, data: { applicationId: String(updated._id) } });
    void notify.toSeller({ userId: req.seller._id, type: 'application_submitted', title: 'Seller account created', body: 'Add your store details and documents if you have not yet. You can list products once our team has verified them.', link: '/seller/onboarding', dedupeKey: `seller-app:${updated._id}:submitted:${updated.submittedAt.getTime()}` });
    void require('../../services/email/sellerEvents').applicationSubmitted(updated.toObject());
    return res.json({ data: await applicationView(updated) });
  } catch (error) { return sendError(res, error, next); }
});

module.exports = router;
module.exports.applicationView = applicationView;
module.exports.sendError = sendError;
module.exports.uploadSingle = uploadSingle;
