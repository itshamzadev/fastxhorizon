const express = require('express');
const mongoose = require('mongoose');
const Merchant = require('../models/merchant');
const SellerApplication = require('../models/sellerApplication');
const SellerDocument = require('../models/sellerDocument');
const SellerBankAccount = require('../models/sellerBankAccount');
const SellerOrder = require('../models/sellerOrder');
const LedgerEntry = require('../models/ledgerEntry');
const WithdrawalRequest = require('../models/withdrawalRequest');
const MarketplaceSetting = require('../models/marketplaceSetting');
const MarketplaceAudit = require('../models/marketplaceAudit');
const Product = require('../models/product');
const CounterfeitReport = require('../models/counterfeitReport');
const Wallet = require('../models/wallet');
const wallet = require('../services/wallet');
const chat = require('../services/chat');
const { COUNTERFEIT_STEPS } = require('../services/marketplace/policies');
const Order = require('../models/order');
const User = require('../models/user');
const { SellerTicket, ProductApprovalEvent } = require('../models/sellerSupport');
const { requireAdminSession, requireAdminPermission, hasAdminPermission } = require('../middleware/adminAuth');
const settingsService = require('../services/marketplace/settings');
const visibility = require('../services/marketplace/visibility');
const requirements = require('../services/marketplace/requirements');
const onboarding = require('../services/marketplace/onboarding');
const documents = require('../services/marketplace/documents');
const protect = require('../services/marketplace/protect');
const audit = require('../services/marketplace/audit');
const notify = require('../services/marketplace/notify');
const sellerEmails = require('../services/email/sellerEvents');
const ledger = require('../services/marketplace/ledger');
const withdrawals = require('../services/marketplace/withdrawals');
const marketplaceOrders = require('../services/marketplace/orders');
const sellerProducts = require('../services/marketplace/sellerProducts');
const publicSellers = require('../services/marketplace/publicSellers');
const { ensureOfficialMerchant } = require('../services/marketplace/officialStore');
const { formatPkr, toMinor } = require('../services/marketplace/money');
const { csvCell } = require('./seller/portal');

/**
 * Admin → Marketplace (/api/admin/marketplace). Every route needs an
 * authenticated admin session plus a marketplace permission; Super Admins
 * hold all permissions. Feature flags and the commission rate are Super
 * Admin only. Sensitive reads (documents, full CNIC / bank numbers) are
 * written to the marketplace audit log.
 */
const router = express.Router();
router.use(requireAdminSession);

const P = {
  read: 'marketplace.read',
  sellers: 'marketplace.sellers.manage',
  documents: 'marketplace.documents.read',
  products: 'marketplace.products.review',
  orders: 'marketplace.orders.manage',
  finance: 'marketplace.finance.manage',
  support: 'marketplace.support.manage',
};
const can = (permission) => requireAdminPermission(permission);
const superAdmin = (req, res, next) => (req.admin?.role === 'super_admin' ? next() : res.status(403).json({ code: 'admin_forbidden', message: 'Super Admin access is required.' }));
const valid = (id) => mongoose.isValidObjectId(id);
const pageOf = (req, max = 50) => { const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1); const pageSize = Math.min(max, Math.max(1, Number.parseInt(req.query.pageSize, 10) || 20)); return { page, pageSize, skip: (page - 1) * pageSize }; };
const meta = (page, pageSize, total) => ({ page, pageSize, total, totalPages: Math.ceil(total / pageSize) });
const adminActor = (req) => ({ type: 'admin', email: req.admin?.email || '' });
const dateRange = (req) => { const from = req.query.from ? new Date(String(req.query.from)) : null; const to = req.query.to ? new Date(String(req.query.to)) : null; return { from: from && !Number.isNaN(from.getTime()) ? from : null, to: to && !Number.isNaN(to.getTime()) ? to : null }; };
const escapeRegex = (value) => String(value || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function fail(res, error, next) {
  if (error instanceof ledger.FinanceError || error instanceof marketplaceOrders.MarketplaceOrderError) return res.status(error.status).json({ code: error.code, message: error.message });
  if (error instanceof sellerProducts.ProductRuleError) return res.status(error.status).json({ code: 'validation_error', message: error.message, fields: error.fields });
  if (error?.message === 'OFFICIAL_STORE_PROTECTED') return res.status(403).json({ code: 'official_store_protected', message: 'The FASTXHORIZON Official Store cannot be changed this way.' });
  if (error?.code === 11000) return res.status(409).json({ code: 'conflict', message: 'That value is already in use.' });
  return next(error);
}

// =================================================================== overview
router.get('/overview', can(P.read), async (req, res, next) => {
  try {
    const { from, to } = dateRange(req);
    const created = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
    const official = await Merchant.findOne({ kind: 'official' }).select('_id').lean();
    const [flags, merchants, applications, productReview, revisions, subOrders, officialLegacy, commissions, balances, openWithdrawals, paidOut] = await Promise.all([
      settingsService.getFlags(),
      Merchant.aggregate([{ $match: { kind: 'third_party' } }, { $group: { _id: '$status', n: { $sum: 1 } } }]),
      SellerApplication.aggregate([{ $group: { _id: '$status', n: { $sum: 1 } } }]),
      Product.countDocuments({ approvalStatus: 'pending_review' }),
      Product.countDocuments({ pendingRevision: { $exists: true } }),
      SellerOrder.aggregate([{ $match: { status: { $nin: ['cancelled'] }, ...created } }, { $group: { _id: '$merchantKind', gross: { $sum: '$itemsGrossMinor' }, commission: { $sum: '$commissionMinor' }, refunded: { $sum: { $sum: '$lines.refundedMinor' } }, reversed: { $sum: { $sum: '$lines.commissionReversedMinor' } }, orders: { $sum: 1 } } }]),
      // Official-store sales from orders that were not split (all historical orders).
      Order.aggregate([{ $match: { marketplace: { $ne: true }, statusIndex: { $gte: 0 }, ...created } }, { $group: { _id: '$paymentStatus', gross: { $sum: '$total' }, orders: { $sum: 1 } } }]),
      LedgerEntry.aggregate([{ $match: { type: { $in: ['commission', 'commission_reversal'] }, ...created } }, { $group: { _id: null, total: { $sum: '$amountMinor' } } }]),
      LedgerEntry.aggregate([{ $group: { _id: '$bucket', total: { $sum: '$amountMinor' } } }]),
      WithdrawalRequest.aggregate([{ $match: { status: { $in: ['requested', 'under_review', 'approved', 'processing'] } } }, { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$amountMinor' } } }]),
      WithdrawalRequest.aggregate([{ $match: { status: 'paid', ...created } }, { $group: { _id: null, n: { $sum: 1 }, total: { $sum: '$amountMinor' } } }]),
    ]);
    const kind = (k) => subOrders.find((row) => row._id === k) || { gross: 0, commission: 0, refunded: 0, reversed: 0, orders: 0 };
    const legacyGrossMinor = officialLegacy.reduce((sum, row) => sum + Math.round(Number(row.gross || 0) * 100), 0);
    const bucket = Object.fromEntries(balances.map((row) => [row._id, row.total]));
    const third = kind('third_party');
    const off = kind('official');
    return res.json({ data: {
      flags,
      officialStoreId: official ? String(official._id) : null,
      sellers: { total: merchants.reduce((s, r) => s + r.n, 0), byStatus: Object.fromEntries(merchants.map((r) => [r._id, r.n])) },
      applications: Object.fromEntries(applications.map((r) => [r._id, r.n])),
      products: { pendingReview: productReview, pendingRevisions: revisions },
      // GMV = value of goods ordered (not revenue). Commission income is the
      // platform's revenue on third-party sales. Seller payables are liabilities.
      gmv: {
        thirdPartyMinor: third.gross, officialMarketplaceMinor: off.gross, officialDirectMinor: legacyGrossMinor,
        totalMinor: third.gross + off.gross + legacyGrossMinor, thirdPartyRefundsMinor: third.refunded,
      },
      commission: { expectedMinor: third.commission - third.reversed, realizedMinor: -(commissions[0]?.total || 0), pendingMinor: Math.max(0, third.commission - third.reversed + (commissions[0]?.total || 0)) },
      sellerLiabilities: { pendingMinor: bucket.pending || 0, availableMinor: bucket.available || 0, reservedMinor: bucket.reserved || 0 },
      withdrawals: { open: openWithdrawals[0]?.n || 0, openMinor: openWithdrawals[0]?.total || 0, paidCount: paidOut[0]?.n || 0, paidMinor: paidOut[0]?.total || 0 },
      note: 'Net profit is not calculated here: it needs cost of goods, delivery, payment processing and overheads, which the marketplace ledger does not hold.',
    } });
  } catch (error) { return next(error); }
});

// =================================================================== settings (Super Admin)
router.get('/settings', can(P.read), async (req, res, next) => {
  try {
    const settings = await settingsService.getSettings({ fresh: true });
    return res.json({ data: { ...settings, effectiveFlags: await settingsService.getFlags(), forceDisabled: process.env.MARKETPLACE_FORCE_DISABLED === 'true', canEdit: req.admin.role === 'super_admin' } });
  } catch (error) { return next(error); }
});

router.patch('/settings', superAdmin, async (req, res, next) => {
  try {
    const body = req.body || {};
    const before = await settingsService.getSettings({ fresh: true });
    const set = {};
    const errors = {};
    if (body.flags && typeof body.flags === 'object') {
      for (const key of settingsService.FLAG_KEYS) if (typeof body.flags[key] === 'boolean') set[`flags.${key}`] = body.flags[key];
    }
    // The platform commission is fixed at 10 % (see services/marketplace/settings.js).
    if (body.commissionBps !== undefined && Number(body.commissionBps) !== settingsService.PLATFORM_COMMISSION_BPS) errors.commissionBps = 'The FASTXHORIZON commission is fixed at 10 % and cannot be changed here.';
    if (body.settlementHoldDays !== undefined) { const days = Number(body.settlementHoldDays); if (!Number.isInteger(days) || days < 0 || days > 90) errors.settlementHoldDays = '0–90 days.'; else set.settlementHoldDays = days; }
    if (body.minimumWithdrawal !== undefined) { const minor = toMinor(Number(body.minimumWithdrawal) || 0); set.minimumWithdrawalMinor = minor; }
    for (const key of ['priceChangeRequiresReview', 'requireVerifiedEmailForSellers']) if (typeof body[key] === 'boolean') set[key] = body[key];
    if (Array.isArray(body.taxRules)) {
      const rules = body.taxRules.slice(0, 20).map((rule) => ({
        key: String(rule.key || '').replace(/[^a-z0-9_]/gi, '').slice(0, 60), label: String(rule.label || '').slice(0, 160), rateBps: Number(rule.rateBps),
        appliesTo: ['all_third_party', 'unregistered_only', 'registered_only'].includes(rule.appliesTo) ? rule.appliesTo : 'all_third_party',
        enabled: rule.enabled === true, legalReference: String(rule.legalReference || '').slice(0, 300), confirmedBy: String(rule.confirmedBy || '').slice(0, 160),
        confirmedAt: rule.enabled === true && rule.confirmedBy ? new Date(rule.confirmedAt || Date.now()) : null,
      }));
      if (rules.some((rule) => !rule.key || !rule.label || !Number.isInteger(rule.rateBps) || rule.rateBps < 0 || rule.rateBps > 3000)) errors.taxRules = 'Every rule needs a key, label and a rate between 0 and 30 %.';
      // A deduction can only be enabled once a named adviser confirmed it.
      if (rules.some((rule) => rule.enabled && (!rule.confirmedBy || !rule.legalReference))) errors.taxRules = 'Enabled tax rules need the legal reference and who confirmed them.';
      set.taxRules = rules;
    }
    if (Array.isArray(body.policies)) {
      const policies = body.policies.slice(0, 20).map((policy) => ({ key: String(policy.key || '').replace(/[^a-z_]/g, '').slice(0, 60), title: String(policy.title || '').slice(0, 160), version: String(policy.version || '').slice(0, 20), body: String(policy.body || '').slice(0, 50000), legallyReviewed: policy.legallyReviewed === true, updatedAt: new Date() }));
      if (policies.some((policy) => !policy.key || !policy.title || !policy.version)) errors.policies = 'Every policy needs a key, title and version.';
      set.policies = policies;
    }
    if (body.documentRequirementOverrides && typeof body.documentRequirementOverrides === 'object') {
      const clean = {};
      for (const [type, map] of Object.entries(body.documentRequirementOverrides)) {
        if (!requirements.SELLER_TYPES[type] || typeof map !== 'object') continue;
        clean[type] = {};
        for (const [doc, value] of Object.entries(map)) if (requirements.DOCS[doc] && [true, false, 'if_sales_tax'].includes(value)) clean[type][doc] = value;
      }
      set.documentRequirementOverrides = clean;
    }
    if (Object.keys(errors).length) return res.status(400).json({ code: 'validation_error', message: 'Please correct the highlighted settings.', fields: errors });
    set.updatedBy = req.admin.email;
    await MarketplaceSetting.updateOne({ key: 'v1' }, { $set: set });
    settingsService.invalidate();
    const after = await settingsService.getSettings({ fresh: true });
    // A policy with a new version number is announced to sellers (when seller email is on).
    if (set.policies) void sellerEmails.agreementsUpdated(before.policies, after.policies);
    if (set.commissionBps !== undefined || Object.keys(set).some((key) => key.startsWith('flags.'))) {
      await visibility.syncAllThirdPartyVisibility();
      publicSellers.invalidate();
    }
    void audit.fromAdmin(req, 'marketplace_settings_updated', { targetType: 'MarketplaceSetting', metadata: { changed: Object.keys(set), flagsBefore: before.flags, flagsAfter: after.flags, commissionBefore: before.commissionBps, commissionAfter: after.commissionBps } });
    return res.json({ data: { ...after, effectiveFlags: await settingsService.getFlags() } });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== official store
router.get('/official-store', can(P.read), async (req, res, next) => {
  try {
    const { merchant } = await ensureOfficialMerchant();
    // Seller products are not part of this total.
    const [linked, official] = await Promise.all([Product.countDocuments({ merchantId: merchant._id }), Product.countDocuments({ $or: [{ merchantId: merchant._id }, { merchantId: { $exists: false } }, { merchantId: null }] })]);
    return res.json({ data: { ...require('./seller/portal').storeView(merchant.toObject()), legalName: merchant.legalName, protected: merchant.protected, commissionBps: 0, withdrawalsApplicable: false, productCount: linked, totalProducts: official } });
  } catch (error) { return next(error); }
});

router.patch('/official-store', can(P.sellers), async (req, res, next) => {
  try {
    const body = req.body || {};
    const set = {};
    if (body.description !== undefined) set.description = String(body.description).slice(0, 2000);
    for (const key of ['logo', 'banner']) if (body[key] !== undefined) set[key] = String(body[key] || '').slice(0, 500);
    if (body.contactEmail !== undefined) set.contactEmail = String(body.contactEmail).trim().toLowerCase().slice(0, 160);
    if (body.contactPhone !== undefined) set.contactPhone = String(body.contactPhone).trim().slice(0, 30);
    if (body.policies) set.policies = { returns: String(body.policies.returns || '').slice(0, 3000), shipping: String(body.policies.shipping || '').slice(0, 3000) };
    const updated = await Merchant.findOneAndUpdate({ kind: 'official' }, { $set: set }, { new: true });
    publicSellers.invalidate();
    void audit.fromAdmin(req, 'official_store_updated', { merchantId: updated._id, metadata: { fields: Object.keys(set) } });
    return res.json({ data: require('./seller/portal').storeView(updated.toObject()) });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== applications
async function adminApplicationView(application, { full = false } = {}) {
  const user = await User.findById(application.userId).select('name email emailVerifiedAt date').lean();
  const base = {
    id: String(application._id), status: application.status, sellerType: application.sellerType, sellerTypeLabel: requirements.SELLER_TYPES[application.sellerType]?.label || '',
    storeName: application.store?.name || '', storeSlug: application.store?.slug || '', legalName: application.personal?.legalName || '', businessName: application.business?.legalBusinessName || '',
    city: application.personal?.address?.city || '', submittedAt: application.submittedAt, updatedAt: application.updatedAt, merchantId: application.merchantId ? String(application.merchantId) : null,
    applicant: user ? { id: String(user._id), name: user.name, email: user.email, emailVerified: Boolean(user.emailVerifiedAt), registeredAt: user.date } : null,
  };
  if (!full) return base;
  const bank = application.bankAccountId ? await SellerBankAccount.findById(application.bankAccountId).lean() : null;
  const docs = await SellerDocument.find({ applicationId: application._id }).sort({ createdAt: -1 }).lean();
  const { cnicEncrypted, cnicHash, ...personal } = application.personal || {};
  return {
    ...base, personal: { ...personal, cnicMasked: application.personal?.cnicLast4 ? `*****-*******-* (ends ${application.personal.cnicLast4})` : '' }, business: application.business, store: application.store,
    bankAccount: bank ? { id: String(bank._id), bankName: bank.bankName, accountHolderName: bank.accountHolderName, accountNumberMasked: bank.accountNumberMasked, ibanMasked: bank.ibanMasked, branchName: bank.branchName, branchCode: bank.branchCode, status: bank.status, reviewNote: bank.reviewNote } : null,
    stillNeeded: application.sellerType ? await onboarding.verificationProblems(application) : [],
    agreements: application.agreements, checklist: application.sellerType ? await onboarding.documentChecklist(application) : [],
    documents: docs.map((doc) => ({ id: String(doc._id), docType: doc.docType, label: requirements.DOCS[doc.docType] || doc.docType, status: doc.status, originalName: doc.originalName, mimeType: doc.mimeType, size: doc.size, sha256: doc.sha256, sellerNote: doc.sellerNote, reviewNote: doc.reviewNote, reviewedAt: doc.reviewedAt, createdAt: doc.createdAt, history: doc.history })),
    history: application.history,
    publicMessage: application.publicMessage,
  };
}

router.get('/applications', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req);
    const filter = {};
    const status = String(req.query.status || '');
    if (status === 'open') filter.status = { $in: ['submitted', 'under_review', 'resubmitted', 'documents_required'] };
    else if (status) filter.status = status;
    else filter.status = { $ne: 'draft' };
    const search = String(req.query.search || '').trim().slice(0, 80);
    if (search) filter.$or = [{ 'store.name': { $regex: escapeRegex(search), $options: 'i' } }, { 'personal.legalName': { $regex: escapeRegex(search), $options: 'i' } }, { 'business.legalBusinessName': { $regex: escapeRegex(search), $options: 'i' } }, { 'personal.cnicLast4': search.replace(/\D/g, '').slice(-4) || '____' }];
    const [items, total] = await Promise.all([SellerApplication.find(filter).sort({ submittedAt: -1, updatedAt: -1 }).skip(skip).limit(pageSize).lean(), SellerApplication.countDocuments(filter)]);
    return res.json({ data: await Promise.all(items.map((item) => adminApplicationView(item))), meta: meta(page, pageSize, total) });
  } catch (error) { return next(error); }
});

router.get('/applications/:id', can(P.read), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Application not found.' });
    const application = await SellerApplication.findById(req.params.id).lean();
    return application ? res.json({ data: await adminApplicationView(application, { full: true }) }) : res.status(404).json({ code: 'not_found', message: 'Application not found.' });
  } catch (error) { return next(error); }
});

/** Full CNIC, shown only on request and always audited. */
router.post('/applications/:id/reveal-cnic', can(P.sellers), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Application not found.' });
    const application = await SellerApplication.findById(req.params.id).select('+personal.cnicEncrypted').lean();
    if (!application?.personal?.cnicEncrypted) return res.status(404).json({ code: 'not_found', message: 'No CNIC on this application.' });
    void audit.fromAdmin(req, 'seller_cnic_revealed', { targetType: 'SellerApplication', targetId: application._id });
    return res.json({ data: { cnic: protect.decrypt(application.personal.cnicEncrypted) } });
  } catch (error) { return next(error); }
});

const APPLICATION_ACTIONS = {
  start_review: { from: ['submitted', 'resubmitted'], to: 'under_review' },
  request_documents: { from: ['submitted', 'resubmitted', 'under_review'], to: 'documents_required' },
  approve: { from: ['submitted', 'resubmitted', 'under_review'], to: 'approved' },
  reject: { from: ['submitted', 'resubmitted', 'under_review', 'documents_required'], to: 'rejected' },
};

router.post('/applications/:id/decision', can(P.sellers), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Application not found.' });
    const action = String(req.body?.action || '');
    const rule = APPLICATION_ACTIONS[action];
    if (!rule) return res.status(400).json({ code: 'validation_error', message: 'Unknown action.' });
    const publicNote = String(req.body?.publicNote || '').trim().slice(0, 1000);
    const internalNote = String(req.body?.internalNote || '').trim().slice(0, 2000);
    if (['request_documents', 'reject'].includes(action) && publicNote.length < 10) return res.status(400).json({ code: 'validation_error', message: 'Tell the applicant what is needed or why (at least 10 characters).' });
    const application = await SellerApplication.findById(req.params.id);
    if (!application) return res.status(404).json({ code: 'not_found', message: 'Application not found.' });
    if (!rule.from.includes(application.status)) return res.status(409).json({ code: 'invalid_state', message: `The application is ${application.status.replace(/_/g, ' ')}.` });

    let merchant = null;
    if (action === 'approve') {
      const incomplete = await onboarding.verificationProblems(application.toObject());
      if (incomplete.length) return res.status(409).json({ code: 'incomplete', message: `The seller still has to add: ${incomplete.join(' ')}` });
      if (await onboarding.isBlockedIdentity(application._id)) return res.status(409).json({ code: 'identity_blocked', message: 'This CNIC or business belongs to a suspended seller account.' });
      const checklist = await onboarding.documentChecklist(application.toObject());
      const notApproved = checklist.filter((item) => item.required && item.status !== 'approved');
      if (notApproved.length) return res.status(409).json({ code: 'documents_pending', message: `Approve these documents first: ${notApproved.map((item) => item.label).join(', ')}.` });
      const typeInfo = requirements.SELLER_TYPES[application.sellerType];
      const requestedBadge = req.body?.badge;
      const badge = requestedBadge === 'verified_seller' ? 'verified_seller' : requestedBadge === 'verified_business' && typeInfo.group !== 'individual' ? 'verified_business' : typeInfo.badge;
      merchant = await Merchant.findOne({ ownerUserId: application.userId, kind: 'third_party' });
      if (!merchant) {
        const store = application.store || {};
        merchant = await Merchant.create({
          kind: 'third_party', protected: false, slug: store.slug, name: store.name, displayName: store.name, legalName: application.business?.legalBusinessName || application.personal?.legalName || '',
          ownerUserId: application.userId, applicationId: application._id, sellerType: application.sellerType, status: 'active', badge, withdrawalsApplicable: true,
          description: store.description, logo: store.logo, banner: store.banner, contactEmail: store.contactEmail, contactPhone: store.contactPhone,
          operatingAddress: store.operatingAddress, returnAddress: store.returnAddress, pickupAddress: store.pickupAddress, shippingMode: 'seller_managed', approvedAt: new Date(), approvedBy: req.admin._id,
        });
      } else {
        await Merchant.updateOne({ _id: merchant._id, kind: 'third_party' }, { $set: { status: 'active', badge, statusReason: '' } });
      }
      // The bank account may come later; it is only needed to withdraw.
      if (application.bankAccountId) await SellerBankAccount.updateOne({ _id: application.bankAccountId }, { $set: { merchantId: merchant._id } });
      await SellerDocument.updateMany({ applicationId: application._id }, { $set: { merchantId: merchant._id } });
      application.merchantId = merchant._id;
    }

    const from = application.status;
    application.status = rule.to;
    application.publicMessage = publicNote || application.publicMessage;
    if (['approve', 'reject'].includes(action)) { application.decidedAt = new Date(); application.decidedBy = req.admin._id; }
    application.history.push({ action, fromStatus: from, toStatus: rule.to, actor: 'admin', actorId: req.admin._id, actorEmail: req.admin.email, publicNote, internalNote });
    await application.save();
    if (merchant) { await visibility.syncMerchantVisibility(merchant._id); publicSellers.invalidate(); }

    void audit.fromAdmin(req, `seller_application_${action}`, { merchantId: merchant?._id || null, targetType: 'SellerApplication', targetId: application._id, metadata: { from, to: rule.to } });
    const messages = {
      start_review: ['Application under review', 'Our team has started reviewing your application.'],
      request_documents: ['Action needed on your application', publicNote],
      approve: ['Your seller account is approved', 'Welcome to the FASTXHORIZON Marketplace. You can now set up your products.'],
      reject: ['Seller application not approved', publicNote],
    };
    void notify.toSeller({ userId: application.userId, merchantId: merchant?._id || null, type: `application_${action}`, title: messages[action][0], body: messages[action][1], link: merchant ? '/seller' : '/seller/onboarding', dedupeKey: `app:${application._id}:${action}:${application.history.length}` });
    void sellerEmails.applicationDecided(application.toObject(), action, { merchantId: merchant?._id || null, publicNote });
    return res.json({ data: await adminApplicationView(application.toObject(), { full: true }) });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== documents
router.get('/documents/:id/file', can(P.documents), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Document not found.' });
    const doc = await SellerDocument.findById(req.params.id).select('+storageKey').lean();
    if (!doc) return res.status(404).json({ code: 'not_found', message: 'Document not found.' });
    await audit.fromAdmin(req, 'seller_document_viewed', { merchantId: doc.merchantId, targetType: 'SellerDocument', targetId: doc._id, metadata: { docType: doc.docType } });
    return documents.send(res, doc);
  } catch (error) { return next(error); }
});

router.post('/documents/:id/review', can(P.sellers), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Document not found.' });
    const decision = String(req.body?.decision || '');
    const to = { approve: 'approved', reject: 'rejected', request_replacement: 'replacement_requested' }[decision];
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!to) return res.status(400).json({ code: 'validation_error', message: 'Choose approve, reject or request a replacement.' });
    if (to !== 'approved' && note.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Tell the seller what is wrong with the document.' });
    // Only this document changes. Other documents keep their own decisions.
    const doc = await SellerDocument.findOneAndUpdate(
      { _id: req.params.id, status: { $in: ['pending', 'approved', 'rejected', 'replacement_requested'] } },
      { $set: { status: to, reviewNote: note, reviewedBy: req.admin._id, reviewedAt: new Date() }, $push: { history: { action: to, actor: 'admin', actorEmail: req.admin.email, note } } },
      { new: true },
    ).lean();
    if (!doc) return res.status(409).json({ code: 'invalid_state', message: 'This document was replaced by a newer upload.' });
    void audit.fromAdmin(req, 'seller_document_reviewed', { merchantId: doc.merchantId, targetType: 'SellerDocument', targetId: doc._id, metadata: { docType: doc.docType, decision: to } });
    if (to !== 'approved') void notify.toSeller({ userId: doc.userId, type: 'document_rejected', title: `Document needs attention: ${requirements.DOCS[doc.docType] || doc.docType}`, body: note, link: doc.merchantId ? '/seller/documents' : '/seller/onboarding', dedupeKey: `doc:${doc._id}:${to}:${doc.history.length}` });
    if (to !== 'approved') void sellerEmails.documentNeedsAttention(doc, { label: requirements.DOCS[doc.docType] || doc.docType, note });
    return res.json({ data: { id: String(doc._id), status: doc.status, reviewNote: doc.reviewNote } });
  } catch (error) { return next(error); }
});

// =================================================================== bank accounts
router.get('/bank-accounts', can(P.read), async (req, res, next) => {
  try {
    const status = ['pending_verification', 'verified', 'rejected', 'superseded'].includes(req.query.status) ? req.query.status : 'pending_verification';
    const items = await SellerBankAccount.find({ status }).sort({ createdAt: -1 }).limit(200).lean();
    const merchants = new Map((await Merchant.find({ _id: { $in: items.map((i) => i.merchantId).filter(Boolean) } }).select('displayName slug').lean()).map((m) => [String(m._id), m]));
    return res.json({ data: items.map((bank) => ({ id: String(bank._id), merchant: bank.merchantId ? merchants.get(String(bank.merchantId))?.displayName || '' : '', applicationId: bank.applicationId ? String(bank.applicationId) : null, bankName: bank.bankName, accountHolderName: bank.accountHolderName, accountNumberMasked: bank.accountNumberMasked, ibanMasked: bank.ibanMasked, branchName: bank.branchName, status: bank.status, ownershipDocumentId: bank.ownershipDocumentId ? String(bank.ownershipDocumentId) : null, createdAt: bank.createdAt })) });
  } catch (error) { return next(error); }
});

router.post('/bank-accounts/:id/reveal', can(P.finance), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Not found.' });
    const bank = await SellerBankAccount.findById(req.params.id).select('+accountNumberEncrypted +ibanEncrypted').lean();
    if (!bank) return res.status(404).json({ code: 'not_found', message: 'Not found.' });
    void audit.fromAdmin(req, 'seller_bank_revealed', { merchantId: bank.merchantId, targetType: 'SellerBankAccount', targetId: bank._id });
    return res.json({ data: { accountNumber: protect.decrypt(bank.accountNumberEncrypted), iban: protect.decrypt(bank.ibanEncrypted) } });
  } catch (error) { return next(error); }
});

router.post('/bank-accounts/:id/decision', can(P.finance), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Not found.' });
    const decision = req.body?.decision;
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!['verify', 'reject'].includes(decision)) return res.status(400).json({ code: 'validation_error', message: 'Choose verify or reject.' });
    if (decision === 'reject' && note.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Give the reason.' });
    const bank = await SellerBankAccount.findOne({ _id: req.params.id, status: 'pending_verification' });
    if (!bank) return res.status(409).json({ code: 'invalid_state', message: 'This account is not waiting for verification.' });
    if (decision === 'verify') {
      if (bank.ownershipDocumentId) {
        const doc = await SellerDocument.findById(bank.ownershipDocumentId).select('status').lean();
        if (doc && doc.status !== 'approved') await SellerDocument.updateOne({ _id: doc._id }, { $set: { status: 'approved', reviewedBy: req.admin._id, reviewedAt: new Date() }, $push: { history: { action: 'approved', actor: 'admin', actorEmail: req.admin.email, note: 'Approved with bank verification' } } });
      }
      // The previous verified account (if any) is superseded first so the
      // unique "one verified account per merchant" index holds.
      if (bank.merchantId) await SellerBankAccount.updateMany({ merchantId: bank.merchantId, status: 'verified', _id: { $ne: bank._id } }, { $set: { status: 'superseded' } });
      bank.status = 'verified'; bank.verifiedBy = req.admin._id; bank.verifiedAt = new Date(); bank.reviewNote = note;
    } else { bank.status = 'rejected'; bank.reviewNote = note; }
    await bank.save();
    void audit.fromAdmin(req, `seller_bank_${decision}`, { merchantId: bank.merchantId, targetType: 'SellerBankAccount', targetId: bank._id, metadata: { accountNumberMasked: bank.accountNumberMasked } });
    void notify.toSeller({ userId: bank.userId, merchantId: bank.merchantId, type: `bank_${decision}`, title: decision === 'verify' ? 'Bank account verified' : 'Bank account not verified', body: decision === 'verify' ? `Payouts will go to ${bank.bankName} ${bank.accountNumberMasked}.` : note, link: bank.merchantId ? '/seller/finance' : '/seller/onboarding', dedupeKey: `bank:${bank._id}:${decision}` });
    void sellerEmails.bankDecided(bank.toObject(), decision, note);
    return res.json({ data: { id: String(bank._id), status: bank.status } });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== merchants
function adminMerchantView(merchant, extra = {}) {
  return { ...require('./seller/portal').storeView(merchant), kind: merchant.kind, protected: merchant.protected, legalName: merchant.legalName, ownerUserId: merchant.ownerUserId ? String(merchant.ownerUserId) : null, applicationId: merchant.applicationId ? String(merchant.applicationId) : null, createdAt: merchant.createdAt, ...extra };
}

router.get('/merchants', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req);
    const filter = {};
    if (req.query.kind === 'official') filter.kind = 'official'; else if (req.query.kind !== 'all') filter.kind = 'third_party';
    if (['pending', 'active', 'restricted', 'suspended', 'terminated'].includes(req.query.status)) filter.status = req.query.status;
    const search = String(req.query.search || '').trim().slice(0, 80);
    if (search) filter.$or = [{ displayName: { $regex: escapeRegex(search), $options: 'i' } }, { slug: { $regex: escapeRegex(search), $options: 'i' } }, { legalName: { $regex: escapeRegex(search), $options: 'i' } }];
    const [items, total] = await Promise.all([Merchant.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), Merchant.countDocuments(filter)]);
    const counts = new Map((await Product.aggregate([{ $match: { merchantId: { $in: items.map((m) => m._id) } } }, { $group: { _id: '$merchantId', n: { $sum: 1 }, live: { $sum: { $cond: [{ $eq: ['$approvalStatus', 'published'] }, 1, 0] } } } }])).map((row) => [String(row._id), row]));
    return res.json({ data: items.map((m) => adminMerchantView(m, { productCount: counts.get(String(m._id))?.n || 0, publishedCount: counts.get(String(m._id))?.live || 0 })), meta: meta(page, pageSize, total) });
  } catch (error) { return next(error); }
});

/**
 * Opens a store directly for an existing customer account, without the
 * onboarding application (Super Admin only). The approved application record
 * notes that documents, bank account and agreements were not collected, so
 * payouts still need a verified bank account like for any other seller.
 */
router.post('/merchants', superAdmin, async (req, res, next) => {
  try {
    const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 160);
    const name = String(req.body?.storeName || '').trim().replace(/\s+/g, ' ').slice(0, 80);
    const sellerType = String(req.body?.sellerType || '');
    const badge = req.body?.verified === true ? 'verified_seller' : null;
    const slug = requirements.normalizeSlug(name);
    const fields = {};
    if (!email.includes('@')) fields.email = 'Enter the email of an existing customer account.';
    if (name.length < 3 || !slug) fields.storeName = 'Store name must have at least 3 letters or numbers.';
    else if (requirements.impersonatesPlatform(name) || requirements.RESERVED_SLUGS.has(slug)) fields.storeName = 'This name is reserved or could be confused with FASTXHORIZON.';
    // Registered businesses need their registration papers, so they always apply.
    if (requirements.SELLER_TYPES[sellerType]?.group !== 'individual') fields.sellerType = 'Choose individual, local shopkeeper or home-based business.';
    if (Object.keys(fields).length) return res.status(400).json({ code: 'validation_error', message: 'Please correct the highlighted fields.', fields });

    const user = await User.findOne({ email: { $regex: `^${escapeRegex(email)}$`, $options: 'i' } }).select('name email status').lean();
    if (!user) return res.status(404).json({ code: 'not_found', message: 'No customer account uses this email. Ask the seller to register first.' });
    if (user.status !== 'active') return res.status(409).json({ code: 'invalid_state', message: 'This customer account is not active.' });
    if (await Merchant.exists({ ownerUserId: user._id })) return res.status(409).json({ code: 'conflict', message: 'This customer already has a store.' });
    const existing = await SellerApplication.findOne({ userId: user._id });
    if (existing && existing.status !== 'draft') return res.status(409).json({ code: 'invalid_state', message: 'This customer already has a seller application. Decide it under Applications.' });
    const squashed = requirements.squash(name);
    const [stores, slugTaken] = await Promise.all([
      Merchant.find({}).select('name displayName slug').lean(),
      SellerApplication.exists({ 'store.slug': slug, userId: { $ne: user._id } }),
    ]);
    if (slugTaken || stores.some((m) => m.slug === slug || requirements.squash(m.name) === squashed || requirements.squash(m.displayName) === squashed)) return res.status(409).json({ code: 'conflict', message: 'Another store already uses this name.' });

    const application = existing || new SellerApplication({ userId: user._id });
    const now = new Date();
    // Keep whatever the customer already filled in on a draft application.
    const draft = application.toObject().store || {};
    const fromDraft = Object.fromEntries(['description', 'logo', 'banner', 'contactPhone', 'operatingAddress', 'returnAddress', 'pickupAddress'].filter((key) => draft[key]).map((key) => [key, draft[key]]));
    const merchant = await Merchant.create({
      ...fromDraft,
      kind: 'third_party', protected: false, slug, name, displayName: name, legalName: application.personal?.legalName || '',
      ownerUserId: user._id, applicationId: application._id, sellerType, status: 'active', badge, withdrawalsApplicable: true,
      contactEmail: user.email, shippingMode: 'seller_managed', approvedAt: now, approvedBy: req.admin._id,
    });
    try {
      application.set({ status: 'approved', sellerType, merchantId: merchant._id, decidedAt: now, decidedBy: req.admin._id, 'store.name': name, 'store.slug': slug, 'store.contactEmail': user.email });
      application.history.push({ action: 'created_by_admin', fromStatus: existing ? 'draft' : '', toStatus: 'approved', actor: 'admin', actorId: req.admin._id, actorEmail: req.admin.email, internalNote: 'Store opened directly by a Super Admin without onboarding documents, bank account or agreements.' });
      await application.save();
      if (existing) {
        if (application.bankAccountId) await SellerBankAccount.updateOne({ _id: application.bankAccountId }, { $set: { merchantId: merchant._id } });
        await SellerDocument.updateMany({ applicationId: application._id }, { $set: { merchantId: merchant._id } });
      }
    } catch (error) {
      await Merchant.deleteOne({ _id: merchant._id, kind: 'third_party' });
      throw error;
    }
    publicSellers.invalidate();
    void audit.fromAdmin(req, 'merchant_created_by_admin', { merchantId: merchant._id, targetType: 'Merchant', targetId: merchant._id, metadata: { sellerType, badge, onboardingSkipped: true } });
    void notify.toSeller({ userId: user._id, merchantId: merchant._id, type: 'application_approve', title: 'Your seller account is ready', body: 'Welcome to the FASTXHORIZON Marketplace. You can now set up your products.', link: '/seller', dedupeKey: `merchant-created:${merchant._id}` });
    void sellerEmails.storeCreatedByAdmin(merchant);
    return res.status(201).json({ data: adminMerchantView(merchant.toObject()) });
  } catch (error) { return fail(res, error, next); }
});

router.get('/merchants/:id', can(P.read), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Seller not found.' });
    const merchant = await Merchant.findById(req.params.id).lean();
    if (!merchant) return res.status(404).json({ code: 'not_found', message: 'Seller not found.' });
    const [balances, totals, bank, owner] = await Promise.all([ledger.balances(merchant._id), ledger.totalsByType(merchant._id), SellerBankAccount.findOne({ merchantId: merchant._id, status: 'verified' }).lean(), merchant.ownerUserId ? User.findById(merchant.ownerUserId).select('name email').lean() : null]);
    return res.json({ data: adminMerchantView(merchant, { balances, totals, owner: owner ? { name: owner.name, email: owner.email } : null, verifiedBank: bank ? { bankName: bank.bankName, accountNumberMasked: bank.accountNumberMasked, ibanMasked: bank.ibanMasked } : null }) });
  } catch (error) { return next(error); }
});

/** Changes a store's status everywhere: application, products, audit, notice. */
async function setMerchantStatus(req, current, status, reason) {
  const updated = await Merchant.findOneAndUpdate({ _id: current._id, kind: 'third_party' }, { $set: { status, statusReason: status === 'active' ? '' : reason } }, { new: true }).lean();
  const appStatus = { active: 'approved', restricted: 'restricted', suspended: 'suspended', terminated: 'terminated' }[status];
  if (updated.applicationId) await SellerApplication.updateOne({ _id: updated.applicationId }, { $set: { status: appStatus }, $push: { history: { action: `merchant_${status}`, fromStatus: current.status, toStatus: appStatus, actor: 'admin', actorId: req.admin._id, actorEmail: req.admin.email, publicNote: reason } } });
  const vis = await visibility.syncMerchantVisibility(updated._id);
  publicSellers.invalidate();
  void audit.fromAdmin(req, 'merchant_status_changed', { merchantId: updated._id, targetType: 'Merchant', targetId: updated._id, metadata: { from: current.status, to: status, productsHidden: vis.hidden, productsChanged: vis.modified } });
  void notify.toSeller({ userId: updated.ownerUserId, merchantId: updated._id, type: `store_${status}`, title: status === 'active' ? 'Your store is active again' : `Your store is ${status}`, body: reason || 'You can sell on FASTXHORIZON again.', link: '/seller', dedupeKey: `merchant:${updated._id}:${status}:${Date.now()}` });
  void sellerEmails.storeStatusChanged(updated, current.status, status, reason);
  return updated;
}

router.post('/merchants/:id/status', can(P.sellers), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Seller not found.' });
    const status = String(req.body?.status || '');
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    if (!['active', 'restricted', 'suspended', 'terminated'].includes(status)) return res.status(400).json({ code: 'validation_error', message: 'Invalid status.' });
    if (status !== 'active' && reason.length < 10) return res.status(400).json({ code: 'validation_error', message: 'Give a reason (at least 10 characters).' });
    const current = await Merchant.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ code: 'not_found', message: 'Seller not found.' });
    if (current.kind === 'official' || current.protected) return res.status(403).json({ code: 'official_store_protected', message: 'The FASTXHORIZON Official Store cannot be suspended, restricted or terminated.' });
    if (current.status === 'terminated') return res.status(409).json({ code: 'invalid_state', message: 'This seller account is closed.' });
    const updated = await setMerchantStatus(req, current, status, reason);
    return res.json({ data: adminMerchantView(updated) });
  } catch (error) { return fail(res, error, next); }
});

/** Badge / shipping arrangement / display name (sellers can never change these). */
router.patch('/merchants/:id', can(P.sellers), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Seller not found.' });
    const current = await Merchant.findById(req.params.id).lean();
    if (!current) return res.status(404).json({ code: 'not_found', message: 'Seller not found.' });
    if (current.kind === 'official') return res.status(403).json({ code: 'official_store_protected', message: 'Edit the official store from Marketplace → Official Store.' });
    const set = {};
    if (req.body?.badge !== undefined) {
      if (![null, 'verified_seller', 'verified_business'].includes(req.body.badge)) return res.status(400).json({ code: 'validation_error', message: 'The official badge is reserved for FASTXHORIZON.' });
      if (req.body.badge === 'verified_business' && requirements.SELLER_TYPES[current.sellerType]?.group === 'individual') return res.status(400).json({ code: 'validation_error', message: 'Individual sellers cannot carry the registered business badge.' });
      set.badge = req.body.badge;
    }
    if (['seller_managed', 'platform_managed'].includes(req.body?.shippingMode)) set.shippingMode = req.body.shippingMode;
    if (req.body?.displayName) {
      const name = String(req.body.displayName).trim().replace(/\s+/g, ' ').slice(0, 100);
      const squashed = requirements.squash(name);
      if (squashed.length < 3) return res.status(400).json({ code: 'validation_error', message: 'Store name must have at least 3 letters or numbers.' });
      if (requirements.impersonatesPlatform(name)) return res.status(400).json({ code: 'validation_error', message: 'This name could be confused with FASTXHORIZON.' });
      const others = await Merchant.find({ _id: { $ne: current._id } }).select('name displayName').lean();
      if (others.some((m) => requirements.squash(m.name) === squashed || requirements.squash(m.displayName) === squashed)) return res.status(409).json({ code: 'conflict', message: 'Another store already uses this name.' });
      set.displayName = name;
    }
    const updated = await Merchant.findOneAndUpdate({ _id: current._id, kind: 'third_party' }, { $set: set }, { new: true }).lean();
    if (set.displayName) await Product.updateMany({ merchantId: current._id }, { $set: { storeName: set.displayName } });
    publicSellers.invalidate();
    void audit.fromAdmin(req, 'merchant_updated', { merchantId: current._id, targetType: 'Merchant', targetId: current._id, metadata: { fields: Object.keys(set), badgeFrom: current.badge, badgeTo: updated.badge } });
    return res.json({ data: adminMerchantView(updated) });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== reports of fake products
async function reportView(report) {
  const [merchant, user, confirmed] = await Promise.all([
    Merchant.findById(report.merchantId).select('displayName slug status').lean(),
    User.findById(report.userId).select('name email').lean(),
    CounterfeitReport.countDocuments({ merchantId: report.merchantId, status: 'confirmed' }),
  ]);
  return {
    id: String(report._id), status: report.status, productId: String(report.productId), productName: report.productName, details: report.details, bought: report.bought, photos: (report.photos || []).length,
    decisionNote: report.decisionNote, decidedBy: report.decidedBy, decidedAt: report.decidedAt, createdAt: report.createdAt,
    seller: merchant ? { id: String(merchant._id), name: merchant.displayName, status: merchant.status, confirmed } : null, customer: user ? { name: user.name, email: user.email } : null,
  };
}

router.get('/fake-reports', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req);
    const filter = ['open', 'confirmed', 'rejected'].includes(req.query.status) ? { status: req.query.status } : {};
    const [items, total] = await Promise.all([CounterfeitReport.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), CounterfeitReport.countDocuments(filter)]);
    return res.json({ data: await Promise.all(items.map(reportView)), meta: { ...meta(page, pageSize, total), steps: COUNTERFEIT_STEPS } });
  } catch (error) { return next(error); }
});

router.get('/fake-reports/:id/photos/:index', can(P.sellers), async (req, res, next) => {
  try {
    const report = valid(req.params.id) ? await CounterfeitReport.findById(req.params.id).select('+photos.documentKey').lean() : null;
    const photo = report?.photos?.[Number(req.params.index)];
    if (!photo) return res.status(404).json({ code: 'not_found', message: 'Photo not found.' });
    return documents.send(res, { storageKey: photo.documentKey, mimeType: photo.mimeType, originalName: photo.name });
  } catch (error) { return next(error); }
});

/** Only confirmed reports count: 3 = warning, 5 = last warning, 7 = suspended. */
router.post('/fake-reports/:id/decision', can(P.sellers), async (req, res, next) => {
  try {
    const status = { confirm: 'confirmed', reject: 'rejected' }[req.body?.decision];
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Report not found.' });
    if (!status) return res.status(400).json({ code: 'validation_error', message: 'Choose confirm or reject.' });
    if (note.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Write what your check showed.' });
    const report = await CounterfeitReport.findOneAndUpdate({ _id: req.params.id, status: 'open' }, { $set: { status, decisionNote: note, decidedBy: req.admin.email, decidedAt: new Date() } }, { new: true }).lean();
    if (!report) return res.status(409).json({ code: 'invalid_state', message: 'This report is already decided.' });
    void audit.fromAdmin(req, `fake_report_${status}`, { merchantId: report.merchantId, targetType: 'CounterfeitReport', targetId: report._id });
    let result = '';
    const merchant = status === 'confirmed' ? await Merchant.findOne({ _id: report.merchantId, kind: 'third_party' }).lean() : null;
    if (merchant) {
      await Product.updateOne({ _id: report.productId, merchantId: report.merchantId }, { $set: { approvalStatus: 'suspended', status: 'draft', approvalNote: 'Removed: confirmed as a fake product.' } });
      const count = await CounterfeitReport.countDocuments({ merchantId: report.merchantId, status: 'confirmed' });
      const { warning, lastWarning, suspension } = COUNTERFEIT_STEPS;
      if (count >= suspension) {
        result = 'suspended';
        if (!['suspended', 'terminated'].includes(merchant.status)) await setMerchantStatus(req, merchant, 'suspended', `${count} confirmed reports of fake products. Your CNIC and business cannot be used for another seller account.`);
      } else {
        const [key, step] = count >= lastWarning ? ['last_warning', 'Last warning'] : count >= warning ? ['warning', 'Warning'] : ['counted', 'Product removed'];
        result = key;
        void notify.toSeller({ userId: merchant.ownerUserId, merchantId: merchant._id, type: 'fake_product', title: `${step}: fake product`, body: `"${report.productName.slice(0, 120)}" was confirmed as fake and removed. Confirmed reports: ${count}. At ${suspension} your account, CNIC and business are suspended.`, link: '/seller', dedupeKey: `fake:${report._id}` });
      }
    }
    return res.json({ data: { ...(await reportView(report)), result } });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== customer wallets
/** Finds the customer by email or order number. */
async function walletCustomer(text) {
  const value = String(text || '').trim();
  const fields = 'name email';
  if (value.includes('@')) return { user: await User.findOne({ email: value.toLowerCase() }).select(fields).lean(), order: null };
  const order = value ? await Order.findOne({ orderNumber: value.replace(/^#/, '').toUpperCase() }).select('orderNumber userId').lean() : null;
  return { user: order?.userId ? await User.findById(order.userId).select(fields).lean() : null, order };
}

router.get('/wallets', can(P.finance), async (req, res, next) => {
  try {
    const { user, order } = await walletCustomer(req.query.customer);
    if (!user) return res.status(404).json({ code: 'not_found', message: 'No customer account found for this email or order number.' });
    return res.json({ data: { customer: { id: String(user._id), name: user.name, email: user.email }, orderNumber: order?.orderNumber || '', ...wallet.view(await Wallet.findOne({ userId: user._id }).lean(), { staff: true }) } });
  } catch (error) { return next(error); }
});

router.post('/wallets/:userId/credit', can(P.finance), async (req, res, next) => {
  try {
    const note = String(req.body?.note || '').trim().slice(0, 300);
    const eventId = String(req.body?.eventId || '');
    if (!valid(req.params.userId) || !(await User.exists({ _id: req.params.userId }))) return res.status(404).json({ code: 'not_found', message: 'Customer not found.' });
    if (note.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Write the reason (at least 5 characters). The customer sees it.' });
    if (!/^[\w-]{8,80}$/.test(eventId)) return res.status(400).json({ code: 'validation_error', message: 'Reload the page and try again.' });
    const result = await wallet.credit(req.params.userId, Number(req.body?.amount), { key: `admin:${eventId}`, note, orderNumber: String(req.body?.orderNumber || '').slice(0, 40), by: req.admin.email });
    if (result.changed) void audit.fromAdmin(req, 'wallet_credited', { targetType: 'User', targetId: req.params.userId, metadata: { amount: Number(req.body.amount), note } });
    return res.json({ data: wallet.view(await Wallet.findOne({ userId: req.params.userId }).lean(), { staff: true }) });
  } catch (error) {
    if (error instanceof wallet.WalletError) return res.status(error.status).json({ code: error.code, message: error.message });
    return next(error);
  }
});

// =================================================================== product approval
router.get('/products', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req);
    const official = await Merchant.findOne({ kind: 'official' }).select('_id').lean();
    const filter = { merchantId: { $exists: true, $ne: official?._id || null } };
    const queue = String(req.query.queue || 'pending_review');
    if (queue === 'revisions') filter.pendingRevision = { $exists: true };
    else if (queue !== 'all') filter.approvalStatus = queue;
    if (valid(req.query.merchantId)) filter.merchantId = new mongoose.Types.ObjectId(String(req.query.merchantId));
    const search = String(req.query.search || '').trim().slice(0, 80);
    if (search) filter.$or = [{ name: { $regex: escapeRegex(search), $options: 'i' } }, { sku: { $regex: escapeRegex(search), $options: 'i' } }];
    const [items, total] = await Promise.all([Product.find(filter).select('+pendingRevision').sort({ submittedForReviewAt: 1, updatedAt: -1 }).skip(skip).limit(pageSize).lean(), Product.countDocuments(filter)]);
    const merchants = new Map((await Merchant.find({ _id: { $in: items.map((p) => p.merchantId) } }).select('displayName slug status').lean()).map((m) => [String(m._id), m]));
    return res.json({ data: items.map((p) => ({ id: String(p._id), name: p.name, sku: p.sku, image: p.image, price: p.price, stock: p.stock, category: p.category, approvalStatus: p.approvalStatus, approvalNote: p.approvalNote || '', hasPendingRevision: Boolean(p.pendingRevision), submittedForReviewAt: p.submittedForReviewAt, merchant: merchants.get(String(p.merchantId)) ? { id: String(p.merchantId), name: merchants.get(String(p.merchantId)).displayName, status: merchants.get(String(p.merchantId)).status } : null })), meta: meta(page, pageSize, total) });
  } catch (error) { return next(error); }
});

router.get('/products/:id', can(P.read), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const product = await Product.findById(req.params.id).select('+pendingRevision').lean();
    if (!product) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const [merchant, events] = await Promise.all([Merchant.findById(product.merchantId).select('displayName slug status badge kind').lean(), ProductApprovalEvent.find({ productId: product._id }).sort({ createdAt: -1 }).limit(50).lean()]);
    const revision = product.pendingRevision?.fields || null;
    const diff = revision ? Object.keys(revision).map((key) => ({ field: key, current: product[key] ?? null, proposed: revision[key] })) : [];
    return res.json({ data: { product: require('./admin').helpers.productView(product), approvalStatus: product.approvalStatus, approvalNote: product.approvalNote, merchant, revision: revision ? { submittedAt: product.pendingRevision.submittedAt, diff } : null, history: events } });
  } catch (error) { return next(error); }
});

router.post('/products/:id/decision', can(P.products), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const action = String(req.body?.action || '');
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    const product = await Product.findById(req.params.id).select('+pendingRevision');
    if (!product || !product.merchantId) return res.status(404).json({ code: 'not_found', message: 'Product not found.' });
    const merchant = await Merchant.findById(product.merchantId).lean();
    if (!merchant || merchant.kind === 'official') return res.status(400).json({ code: 'validation_error', message: 'Official store products are managed in Products and publish directly.' });
    if (['reject', 'request_changes', 'suspend', 'reject_revision'].includes(action) && note.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Tell the seller why.' });
    const flags = await settingsService.getFlags();
    const from = product.approvalStatus;
    let set = {}; let unset = {};
    if (action === 'approve') {
      if (from !== 'pending_review') return res.status(409).json({ code: 'invalid_state', message: 'Only products waiting for review can be approved.' });
      const live = flags.sellerProductPublishingEnabled && merchant.status === 'active';
      set = { approvalStatus: live ? 'published' : 'approved', status: live ? 'active' : 'draft', approvalNote: note, reviewedAt: new Date() };
    } else if (action === 'publish') {
      if (from !== 'approved') return res.status(409).json({ code: 'invalid_state', message: 'Only approved products can be published.' });
      if (!flags.sellerProductPublishingEnabled) return res.status(409).json({ code: 'feature_disabled', message: 'Seller product publishing is switched off.' });
      if (merchant.status !== 'active') return res.status(409).json({ code: 'invalid_state', message: 'The seller is not active.' });
      set = { approvalStatus: 'published', status: 'active', reviewedAt: new Date() };
    } else if (action === 'reject' || action === 'request_changes') {
      if (!['pending_review', 'approved'].includes(from)) return res.status(409).json({ code: 'invalid_state', message: 'This product is not waiting for review.' });
      set = { approvalStatus: action === 'reject' ? 'rejected' : 'changes_requested', status: 'draft', approvalNote: note, reviewedAt: new Date() };
    } else if (action === 'suspend') {
      if (!['published', 'approved', 'out_of_stock'].includes(from)) return res.status(409).json({ code: 'invalid_state', message: 'Only live products can be suspended.' });
      set = { approvalStatus: 'suspended', status: 'draft', approvalNote: note };
    } else if (action === 'unsuspend') {
      if (from !== 'suspended') return res.status(409).json({ code: 'invalid_state', message: 'This product is not suspended.' });
      set = { approvalStatus: 'approved', approvalNote: note };
    } else if (action === 'approve_revision' || action === 'reject_revision') {
      if (!product.pendingRevision?.fields) return res.status(409).json({ code: 'invalid_state', message: 'No pending changes.' });
      if (action === 'approve_revision') {
        const allowed = new Set([...sellerProducts.SELLER_FIELDS, 'categoryPath', 'categoryKeys', 'availabilityStatus', 'longDescription', 'compareAtPriceVerified']);
        for (const [key, value] of Object.entries(product.pendingRevision.fields)) if (allowed.has(key)) set[key] = value;
      }
      set.approvalNote = note; set.reviewedAt = new Date(); unset = { pendingRevision: 1 };
    } else return res.status(400).json({ code: 'validation_error', message: 'Unknown action.' });

    const update = { $set: { ...set, updatedAt: new Date() }, ...(Object.keys(unset).length ? { $unset: unset } : {}) };
    // Optimistic: the decision applies to the state the reviewer saw.
    const updated = await Product.findOneAndUpdate({ _id: product._id, approvalStatus: from }, update, { new: true, runValidators: true }).lean();
    if (!updated) return res.status(409).json({ code: 'conflict', message: 'The product changed while you were reviewing. Reload it.' });
    await sellerProducts.logEvent({ product, merchantId: merchant._id, action, from, to: updated.approvalStatus, actor: adminActor(req), note, changedFields: action === 'approve_revision' ? Object.keys(set).filter((k) => !['approvalNote', 'reviewedAt'].includes(k)) : [] });
    void audit.fromAdmin(req, `product_${action}`, { merchantId: merchant._id, targetType: 'Product', targetId: product._id, metadata: { from, to: updated.approvalStatus } });
    const titles = { approve: 'Product approved', publish: 'Product published', reject: 'Product rejected', request_changes: 'Changes requested on a product', suspend: 'Product suspended', unsuspend: 'Product reinstated', approve_revision: 'Product changes approved', reject_revision: 'Product changes not approved' };
    void notify.toSeller({ userId: merchant.ownerUserId, merchantId: merchant._id, type: `product_${action}`, title: titles[action], body: `${product.name}${note ? `: ${note}` : ''}`.slice(0, 1000), link: `/seller/products/${product._id}`, dedupeKey: `product:${product._id}:${action}:${Date.now()}` });
    void sellerEmails.productDecided(product.toObject(), updated, action, note);
    return res.json({ data: { id: String(updated._id), approvalStatus: updated.approvalStatus, status: updated.status } });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== orders
async function adminSubOrderView(order) {
  const merchant = await Merchant.findById(order.merchantId).select('displayName slug kind').lean();
  const parent = await Order.findById(order.parentOrderId).select('email paymentStatus paymentMethod total').lean();
  return { ...require('./seller/portal').sellerOrderView(order, { detail: true }), shipTo: order.shipTo, merchant, merchantKind: order.merchantKind, customerEmail: parent?.email || '', parentPaymentStatus: parent?.paymentStatus || '', codCollectedAt: order.codCollectedAt, earningsRecordedAt: order.earningsRecordedAt, openReturn: order.openReturn };
}

router.get('/orders', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req);
    const filter = {};
    if (req.query.status) filter.status = String(req.query.status);
    if (valid(req.query.merchantId)) filter.merchantId = req.query.merchantId;
    if (req.query.returns === 'true') filter.openReturn = true;
    const search = String(req.query.search || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 30);
    if (search) filter.$or = [{ subOrderNumber: { $regex: search } }, { parentOrderNumber: { $regex: search } }];
    const [items, total] = await Promise.all([SellerOrder.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), SellerOrder.countDocuments(filter)]);
    const merchants = new Map((await Merchant.find({ _id: { $in: items.map((o) => o.merchantId) } }).select('displayName').lean()).map((m) => [String(m._id), m.displayName]));
    return res.json({ data: items.map((o) => ({ ...require('./seller/portal').sellerOrderView(o), merchantName: merchants.get(String(o.merchantId)) || '', merchantKind: o.merchantKind, openReturn: o.openReturn })), meta: meta(page, pageSize, total) });
  } catch (error) { return next(error); }
});

router.get('/orders/:id', can(P.read), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const order = await SellerOrder.findById(req.params.id).lean();
    return order ? res.json({ data: await adminSubOrderView(order) }) : res.status(404).json({ code: 'not_found', message: 'Order not found.' });
  } catch (error) { return next(error); }
});

router.post('/orders/:id/status', can(P.orders), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const updated = await marketplaceOrders.changeStatus({ sellerOrderId: req.params.id, to: String(req.body?.status || ''), actor: adminActor(req), note: req.body?.note || '', shipment: req.body?.shipment || null });
    void audit.fromAdmin(req, 'sub_order_status', { merchantId: updated.merchantId, targetType: 'SellerOrder', targetId: updated._id, metadata: { to: updated.status } });
    return res.json({ data: await adminSubOrderView(updated) });
  } catch (error) { return fail(res, error, next); }
});

/** COD reconciliation: cash for this customer order reached FASTXHORIZON. */
router.post('/parent-orders/:orderNumber/cod-received', can(P.finance), async (req, res, next) => {
  try {
    const order = await Order.findOne({ orderNumber: String(req.params.orderNumber).toUpperCase().slice(0, 30) }).lean();
    if (!order || !order.marketplace) return res.status(404).json({ code: 'not_found', message: 'Marketplace order not found.' });
    if (order.paymentMethod !== 'cod') return res.status(400).json({ code: 'validation_error', message: 'This order was not cash on delivery.' });
    const reference = String(req.body?.reference || '').trim().slice(0, 120);
    const received = Number(req.body?.receivedAmount);
    if (!reference || !Number.isFinite(received) || toMinor(received) !== toMinor(order.total)) return res.status(400).json({ code: 'validation_error', message: `Enter the courier remittance reference and the received amount (${formatPkr(toMinor(order.total))}).` });
    await Order.updateOne({ _id: order._id, paymentStatus: 'pending' }, { $set: { paymentStatus: 'verified', paymentLifecycle: 'VERIFIED', updatedAt: new Date() }, $push: { fulfillmentEvents: { code: 'COD_RECEIVED', note: `Remittance ${reference}`, by: req.admin.email } } });
    await marketplaceOrders.markPaymentVerified(order._id, { cod: true });
    void audit.fromAdmin(req, 'cod_received', { targetType: 'Order', targetId: order._id, metadata: { orderNumber: order.orderNumber, reference, amount: formatPkr(toMinor(order.total)) } });
    return res.json({ data: { orderNumber: order.orderNumber, paymentVerified: true } });
  } catch (error) { return fail(res, error, next); }
});

/** Re-runs the seller split for an order whose split failed (idempotent). */
router.post('/parent-orders/:orderNumber/split', can(P.orders), async (req, res, next) => {
  try {
    const order = await Order.findOne({ orderNumber: String(req.params.orderNumber).toUpperCase().slice(0, 30) });
    if (!order || !order.marketplace) return res.status(404).json({ code: 'not_found', message: 'Marketplace order not found.' });
    const created = await marketplaceOrders.createSubOrders(order);
    return res.json({ data: { created: created.length } });
  } catch (error) { return fail(res, error, next); }
});

router.post('/orders/:id/refund', can(P.finance), async (req, res, next) => {
  try {
    if (!valid(req.params.id) || !valid(req.body?.lineId)) return res.status(404).json({ code: 'not_found', message: 'Order line not found.' });
    const amount = sellerProducts.inputNumber(req.body?.amount);
    if (!Number.isFinite(amount) || amount <= 0) return res.status(400).json({ code: 'validation_error', message: 'Enter the refund amount as a number, e.g. 1500.' });
    const amountMinor = toMinor(amount);
    const reference = String(req.body?.reference || '').trim().slice(0, 120);
    // A customer with an account is always refunded into the FXH Wallet, never
    // to a bank account. Only a legacy guest order is paid back outside the site.
    const sub = await SellerOrder.findById(req.params.id).select('parentOrderId').lean();
    const customerId = sub ? (await Order.findById(sub.parentOrderId).select('userId').lean())?.userId || null : null;
    const toWallet = Boolean(customerId);
    if (toWallet && !Number.isInteger(amount)) return res.status(400).json({ code: 'validation_error', message: 'FXH Wallet refunds are whole rupees.' });
    if (!reference) return res.status(400).json({ code: 'validation_error', message: toWallet ? 'Enter a refund note, for example: return checked 21 Dec.' : 'Enter the refund reference (bank / wallet transaction).' });
    const result = await ledger.refundLine({ sellerOrderId: req.params.id, lineId: req.body.lineId, quantity: Number.parseInt(req.body?.quantity, 10) || 0, amountMinor, restock: req.body?.restock === true, refundKey: `${req.params.id}:${reference}`, actor: adminActor(req) });
    if (toWallet) await wallet.credit(customerId, amount, { type: 'refund', key: `refund:${req.params.id}:${reference}`, note: `Refund: ${reference}`, by: req.admin.email });
    void audit.fromAdmin(req, 'marketplace_refund', { targetType: 'SellerOrder', targetId: req.params.id, metadata: { lineId: req.body.lineId, amount: formatPkr(amountMinor), reference, toWallet, ...result } });
    const order = await SellerOrder.findById(req.params.id).lean();
    if (!result.replay && order.merchantKind === 'third_party') void sellerEmails.refundRecorded(order, order.lines.find((line) => String(line._id) === String(req.body.lineId)), { refundKey: reference, amountMinor, commissionMinor: result.commissionReversedMinor });
    return res.json({ data: { ...result, toWallet, order: await adminSubOrderView(order) } });
  } catch (error) { return fail(res, error, next); }
});

router.post('/orders/:id/returns/:returnId/decision', can(P.orders), async (req, res, next) => {
  try {
    if (!valid(req.params.id) || !valid(req.params.returnId)) return res.status(404).json({ code: 'not_found', message: 'Return not found.' });
    const decision = String(req.body?.decision || '');
    const map = { approve: { from: ['requested', 'seller_accepted', 'seller_disputed'], to: 'approved' }, reject: { from: ['requested', 'seller_accepted', 'seller_disputed'], to: 'rejected' }, received: { from: ['approved'], to: 'received' } };
    const rule = map[decision];
    const note = String(req.body?.note || '').trim().slice(0, 1000);
    if (!rule) return res.status(400).json({ code: 'validation_error', message: 'Unknown decision.' });
    if (decision === 'reject' && note.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Give the reason.' });
    const updated = await SellerOrder.findOneAndUpdate({ _id: req.params.id, returnRequests: { $elemMatch: { _id: req.params.returnId, status: { $in: rule.from } } } }, { $set: { 'returnRequests.$.status': rule.to, 'returnRequests.$.adminDecision': note }, $push: { history: { status: `return_${rule.to}`, actor: 'admin', actorEmail: req.admin.email, note } } }, { new: true }).lean();
    if (!updated) return res.status(409).json({ code: 'invalid_state', message: 'The return is not in a state that allows this decision.' });
    const open = updated.returnRequests.some((r) => ['requested', 'seller_accepted', 'seller_disputed', 'approved'].includes(r.status));
    await SellerOrder.updateOne({ _id: updated._id }, { $set: { openReturn: open, ...(open ? {} : { status: updated.status === 'return_requested' ? (updated.returnRequests.some((r) => r.status === 'received') ? 'returned' : 'delivered') : updated.status }) } });
    void audit.fromAdmin(req, `return_${decision}`, { merchantId: updated.merchantId, targetType: 'SellerOrder', targetId: updated._id, metadata: { returnId: req.params.returnId } });
    if (updated.merchantKind === 'third_party') void sellerEmails.returnDecided(updated, req.params.returnId, rule.to, note);
    return res.json({ data: await adminSubOrderView(await SellerOrder.findById(updated._id).lean()) });
  } catch (error) { return fail(res, error, next); }
});

router.get('/orders/:id/returns/:returnId/photos/:index', can(P.orders), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).end();
    const order = await SellerOrder.findById(req.params.id).select('+returnRequests.photos.documentKey').lean();
    const request = order?.returnRequests?.find((r) => String(r._id) === req.params.returnId);
    const photo = request?.photos?.[Number(req.params.index)];
    if (!photo) return res.status(404).json({ code: 'not_found', message: 'Photo not found.' });
    return documents.send(res, { storageKey: photo.documentKey, mimeType: photo.mimeType, originalName: photo.name });
  } catch (error) { return next(error); }
});

// =================================================================== finance
router.get('/finance/sellers', can(P.read), async (req, res, next) => {
  try {
    const rows = await LedgerEntry.aggregate([{ $group: { _id: { m: '$merchantId', b: '$bucket' }, total: { $sum: '$amountMinor' } } }]);
    const byMerchant = new Map();
    for (const row of rows) { const key = String(row._id.m); if (!byMerchant.has(key)) byMerchant.set(key, { pending: 0, available: 0, reserved: 0, paid_out: 0 }); byMerchant.get(key)[row._id.b] = row.total; }
    const merchants = await Merchant.find({ _id: { $in: [...byMerchant.keys()] } }).select('displayName slug status').lean();
    return res.json({ data: merchants.map((m) => ({ id: String(m._id), name: m.displayName, slug: m.slug, status: m.status, balances: byMerchant.get(String(m._id)) })) });
  } catch (error) { return next(error); }
});

router.get('/finance/ledger', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req, 200);
    const filter = { amountMinor: { $ne: 0 } };
    if (valid(req.query.merchantId)) filter.merchantId = req.query.merchantId;
    if (typeof req.query.type === 'string' && LedgerEntry.LEDGER_TYPES.includes(req.query.type)) filter.type = req.query.type;
    const [items, total] = await Promise.all([LedgerEntry.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(pageSize).lean(), LedgerEntry.countDocuments(filter)]);
    return res.json({ data: items.map((e) => ({ id: String(e._id), merchantId: String(e.merchantId), type: e.type, bucket: e.bucket, amountMinor: e.amountMinor, parentOrderNumber: e.parentOrderNumber, description: e.description, reason: e.reason, createdByType: e.createdByType, createdByEmail: e.createdByEmail, createdAt: e.createdAt })), meta: meta(page, pageSize, total) });
  } catch (error) { return next(error); }
});

router.post('/finance/adjustments', can(P.finance), async (req, res, next) => {
  try {
    if (!valid(req.body?.merchantId)) return res.status(400).json({ code: 'validation_error', message: 'Choose a seller.' });
    const merchant = await Merchant.findById(req.body.merchantId).lean();
    if (!merchant || merchant.kind !== 'third_party') return res.status(400).json({ code: 'validation_error', message: 'Adjustments apply to marketplace sellers only.' });
    const amountMinor = Math.round(Number(req.body?.amount) * 100);
    if (!Number.isSafeInteger(amountMinor) || amountMinor === 0) return res.status(400).json({ code: 'validation_error', message: 'Enter a non-zero amount (negative to debit).' });
    const result = await ledger.adjustment({ merchantId: merchant._id, amountMinor, bucket: req.body?.bucket || 'available', reason: req.body?.reason, admin: req.admin, key: req.body?.idempotencyKey });
    void audit.fromAdmin(req, 'ledger_adjustment', { merchantId: merchant._id, targetType: 'LedgerEntry', metadata: { amount: formatPkr(amountMinor), bucket: req.body?.bucket || 'available', reason: String(req.body?.reason || '').slice(0, 300), key: result.idempotencyKey } });
    return res.status(201).json({ data: result });
  } catch (error) { return fail(res, error, next); }
});

router.post('/finance/release-due', can(P.finance), async (req, res, next) => {
  try {
    const result = await ledger.releaseDueEarnings();
    void audit.fromAdmin(req, 'settlement_release_run', { metadata: result });
    return res.json({ data: result });
  } catch (error) { return fail(res, error, next); }
});

router.get('/withdrawals', can(P.read), async (req, res, next) => {
  try {
    const filter = {};
    if (req.query.status === 'open') filter.status = { $in: ['requested', 'under_review', 'approved', 'processing'] };
    else if (req.query.status) filter.status = String(req.query.status);
    const items = await WithdrawalRequest.find(filter).sort({ createdAt: -1 }).limit(200).lean();
    const merchants = new Map((await Merchant.find({ _id: { $in: items.map((w) => w.merchantId) } }).select('displayName slug').lean()).map((m) => [String(m._id), m]));
    const balances = new Map(await Promise.all([...new Set(items.map((w) => String(w.merchantId)))].map(async (id) => [id, await ledger.balances(id)])));
    return res.json({ data: items.map((w) => ({ ...withdrawals.view(w), merchant: merchants.get(String(w.merchantId)) ? { id: String(w.merchantId), name: merchants.get(String(w.merchantId)).displayName } : null, adminNotes: w.adminNotes, balances: balances.get(String(w.merchantId)) })) });
  } catch (error) { return next(error); }
});

router.post('/withdrawals/:id/:action', can(P.finance), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Request not found.' });
    const updated = await withdrawals.transition({ withdrawalId: req.params.id, action: req.params.action, admin: req.admin, note: req.body?.note, transactionReference: req.body?.transactionReference });
    void audit.fromAdmin(req, `withdrawal_${req.params.action}`, { merchantId: updated.merchantId, targetType: 'WithdrawalRequest', targetId: updated._id, metadata: { amount: formatPkr(updated.amountMinor), status: updated.status, reference: updated.transactionReference } });
    const merchant = await Merchant.findById(updated.merchantId).select('ownerUserId').lean();
    void notify.toSeller({ userId: merchant?.ownerUserId, merchantId: updated.merchantId, type: `withdrawal_${updated.status}`, title: `Withdrawal ${updated.status.replace(/_/g, ' ')}`, body: `${formatPkr(updated.amountMinor)}${updated.transactionReference ? ` — reference ${updated.transactionReference}` : ''}${req.body?.note ? ` — ${String(req.body.note).slice(0, 300)}` : ''}`, link: '/seller/finance', dedupeKey: `withdrawal:${updated._id}:${updated.status}` });
    void sellerEmails.withdrawalStatusChanged(updated, req.body?.note);
    return res.json({ data: withdrawals.view(updated) });
  } catch (error) { return fail(res, error, next); }
});

// =================================================================== support
router.get('/tickets', can(P.read), async (req, res, next) => {
  try {
    const filter = req.query.status ? { status: String(req.query.status) } : { status: { $ne: 'closed' } };
    const items = await SellerTicket.find(filter).sort({ lastMessageAt: -1 }).limit(200).lean();
    const merchants = new Map((await Merchant.find({ _id: { $in: items.map((t) => t.merchantId).filter(Boolean) } }).select('displayName').lean()).map((m) => [String(m._id), m.displayName]));
    return res.json({ data: items.map((t) => ({ id: String(t._id), number: t.ticketNumber, category: t.category, subject: t.subject, status: t.status, merchant: merchants.get(String(t.merchantId)) || 'Applicant', lastMessageAt: t.lastMessageAt, messages: t.messages.length })) });
  } catch (error) { return next(error); }
});

router.get('/tickets/:id', can(P.read), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
    const t = await SellerTicket.findById(req.params.id).lean();
    if (!t) return res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
    return res.json({ data: { id: String(t._id), number: t.ticketNumber, category: t.category, subject: t.subject, status: t.status, messages: t.messages.map((m) => ({ id: String(m._id), authorType: m.authorType, authorName: m.authorName, body: m.body, attachments: (m.attachments || []).map((a, index) => ({ index, name: a.name, mimeType: a.mimeType, size: a.size })), at: m.at })) } });
  } catch (error) { return next(error); }
});

router.post('/tickets/:id/messages', can(P.support), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
    const body = String(req.body?.message || '').trim().slice(0, 5000);
    const status = ['awaiting_seller', 'resolved', 'closed'].includes(req.body?.status) ? req.body.status : 'awaiting_seller';
    if (body.length < 2) return res.status(400).json({ code: 'validation_error', message: 'Write a message.' });
    const t = await SellerTicket.findByIdAndUpdate(req.params.id, { $push: { messages: { authorType: 'admin', authorName: 'FASTXHORIZON Seller Support', body } }, $set: { status, lastMessageAt: new Date() } }, { new: true }).lean();
    if (!t) return res.status(404).json({ code: 'not_found', message: 'Ticket not found.' });
    void notify.toSeller({ userId: t.userId, merchantId: t.merchantId, type: 'ticket_reply', title: `Reply on ${t.ticketNumber}`, body: body.slice(0, 300), link: `/seller/support/${t._id}`, dedupeKey: `ticket:${t._id}:${t.messages.length}` });
    void sellerEmails.ticketAnswered(t);
    return res.json({ data: { id: String(t._id), status: t.status } });
  } catch (error) { return next(error); }
});

router.get('/tickets/:id/messages/:messageId/attachments/:index', can(P.read), async (req, res, next) => {
  try {
    if (!valid(req.params.id)) return res.status(404).end();
    const t = await SellerTicket.findById(req.params.id).select('+messages.attachments.documentKey').lean();
    const attachment = t?.messages?.find((m) => String(m._id) === req.params.messageId)?.attachments?.[Number(req.params.index)];
    if (!attachment) return res.status(404).json({ code: 'not_found', message: 'Attachment not found.' });
    return documents.send(res, { storageKey: attachment.documentKey, mimeType: attachment.mimeType, originalName: attachment.name });
  } catch (error) { return next(error); }
});

// =================================================================== store chat
router.get('/chats', can(P.read), async (req, res, next) => {
  try { return res.json({ data: await chat.list(req.query.store === 'sellers' ? { official: false } : { official: true }, 'staff') }); } catch (error) { return next(error); }
});

const chatById = (req) => (valid(req.params.id) ? chat.ChatThread.findById(req.params.id).lean() : null);

router.get('/chats/:id', can(P.read), async (req, res, next) => {
  try { return res.json({ data: await chat.read(await chatById(req), 'staff', { after: req.query.after }) }); } catch (error) { return chat.fail(res, error, next); }
});

/** Staff answer for the Official Store only; a seller answers for the seller's own store. */
router.post('/chats/:id/messages', can(P.support), async (req, res, next) => {
  try {
    const thread = await chatById(req);
    if (thread && !thread.official) return res.status(409).json({ code: 'invalid_state', message: 'Only the seller can answer in this chat.' });
    return res.status(201).json({ data: await chat.fromStore(thread, req.body?.body, req.admin.email) });
  } catch (error) { return chat.fail(res, error, next); }
});

router.post('/chats/:id/block', can(P.support), async (req, res, next) => {
  try {
    const blocked = req.body?.blocked === true;
    const thread = valid(req.params.id) ? await chat.ChatThread.findByIdAndUpdate(req.params.id, { $set: { blockedAt: blocked ? new Date() : null, blockedBy: blocked ? req.admin.email : '' } }, { new: true }).lean() : null;
    if (!thread) return res.status(404).json({ code: 'not_found', message: 'Conversation not found.' });
    void audit.fromAdmin(req, blocked ? 'chat_blocked' : 'chat_unblocked', { merchantId: thread.merchantId, targetType: 'ChatThread', targetId: thread._id });
    return res.json({ data: (await chat.threadViews([thread], 'staff'))[0] });
  } catch (error) { return next(error); }
});

// =================================================================== audit + reports
router.get('/audit', can(P.read), async (req, res, next) => {
  try {
    const { page, pageSize, skip } = pageOf(req, 100);
    const filter = {};
    if (valid(req.query.merchantId)) filter.merchantId = req.query.merchantId;
    if (typeof req.query.action === 'string' && /^[a-z_]{3,80}$/.test(req.query.action)) filter.action = req.query.action;
    const [items, total] = await Promise.all([MarketplaceAudit.find(filter).sort({ createdAt: -1 }).skip(skip).limit(pageSize).lean(), MarketplaceAudit.countDocuments(filter)]);
    return res.json({ data: items.map((a) => ({ id: String(a._id), actorType: a.actorType, actorEmail: a.actorEmail, action: a.action, merchantId: a.merchantId ? String(a.merchantId) : null, targetType: a.targetType, targetId: a.targetId, metadata: a.metadata, createdAt: a.createdAt })), meta: meta(page, pageSize, total) });
  } catch (error) { return next(error); }
});

router.get('/reports/export.csv', can(P.read), async (req, res, next) => {
  try {
    const type = String(req.query.type || 'sub_orders');
    const { from, to } = dateRange(req);
    const created = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
    let header; let rows;
    if (type === 'sub_orders' || type === 'commissions') {
      const orders = await SellerOrder.find(created).sort({ createdAt: 1 }).limit(50000).lean();
      const merchants = new Map((await Merchant.find({ _id: { $in: orders.map((o) => o.merchantId) } }).select('displayName').lean()).map((m) => [String(m._id), m.displayName]));
      header = ['Date', 'Order', 'Sub-order', 'Seller', 'Store type', 'Status', 'Payment', 'Gross (PKR)', 'Commission (PKR)', 'Refunded (PKR)', 'Commission reversed (PKR)', 'Seller net before tax (PKR)'];
      rows = orders.map((o) => { const refunded = o.lines.reduce((s, l) => s + l.refundedMinor, 0); const reversed = o.lines.reduce((s, l) => s + l.commissionReversedMinor, 0); return [o.createdAt.toISOString(), o.parentOrderNumber, o.subOrderNumber, merchants.get(String(o.merchantId)) || '', o.merchantKind, o.status, o.paymentMethod, o.itemsGrossMinor / 100, o.commissionMinor / 100, refunded / 100, reversed / 100, (o.itemsGrossMinor - o.commissionMinor - refunded + reversed) / 100]; });
    } else if (type === 'sellers') {
      const merchants = await Merchant.find({ kind: 'third_party' }).lean();
      header = ['Store', 'Slug', 'Seller type', 'Status', 'Badge', 'Pending (PKR)', 'Available (PKR)', 'Reserved (PKR)', 'Paid out (PKR)', 'Approved at'];
      rows = await Promise.all(merchants.map(async (m) => { const b = await ledger.balances(m._id); return [m.displayName, m.slug, m.sellerType, m.status, m.badge || '', b.pending / 100, b.available / 100, b.reserved / 100, b.paid_out / 100, m.approvedAt ? m.approvedAt.toISOString() : '']; }));
    } else if (type === 'withdrawals') {
      const items = await WithdrawalRequest.find(created).sort({ createdAt: 1 }).lean();
      const merchants = new Map((await Merchant.find({ _id: { $in: items.map((w) => w.merchantId) } }).select('displayName').lean()).map((m) => [String(m._id), m.displayName]));
      header = ['Requested', 'Seller', 'Amount (PKR)', 'Status', 'Bank', 'Account', 'Reference', 'Paid at'];
      rows = items.map((w) => [w.createdAt.toISOString(), merchants.get(String(w.merchantId)) || '', w.amountMinor / 100, w.status, w.bankSnapshot?.bankName || '', w.bankSnapshot?.accountNumberMasked || '', w.transactionReference, w.paidAt ? w.paidAt.toISOString() : '']);
    } else return res.status(400).json({ code: 'validation_error', message: 'Unknown report.' });
    void audit.fromAdmin(req, 'marketplace_report_exported', { metadata: { type, rows: rows.length } });
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="fastxhorizon-marketplace-${type}.csv"`);
    return res.send(`﻿${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}`);
  } catch (error) { return next(error); }
});

router.get('/reports/top', can(P.read), async (req, res, next) => {
  try {
    const { from, to } = dateRange(req);
    const created = from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lte: to } : {}) } } : {};
    const [products, sellers, categories] = await Promise.all([
      SellerOrder.aggregate([{ $match: { status: { $nin: ['cancelled'] }, ...created } }, { $unwind: '$lines' }, { $group: { _id: '$lines.productId', name: { $first: '$lines.name' }, units: { $sum: '$lines.quantity' }, grossMinor: { $sum: '$lines.grossMinor' } } }, { $sort: { grossMinor: -1 } }, { $limit: 20 }]),
      SellerOrder.aggregate([{ $match: { status: { $nin: ['cancelled'] }, ...created } }, { $group: { _id: '$merchantId', orders: { $sum: 1 }, grossMinor: { $sum: '$itemsGrossMinor' }, commissionMinor: { $sum: '$commissionMinor' }, cancelled: { $sum: 0 } } }, { $sort: { grossMinor: -1 } }, { $limit: 20 }]),
      SellerOrder.aggregate([{ $match: { status: { $nin: ['cancelled'] }, ...created } }, { $unwind: '$lines' }, { $lookup: { from: 'products', localField: 'lines.productId', foreignField: '_id', as: 'p' } }, { $group: { _id: { $ifNull: [{ $first: '$p.category' }, 'Unknown'] }, grossMinor: { $sum: '$lines.grossMinor' }, units: { $sum: '$lines.quantity' } } }, { $sort: { grossMinor: -1 } }, { $limit: 20 }]),
    ]);
    const returns = await SellerOrder.aggregate([{ $match: created }, { $group: { _id: '$merchantId', cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } }, returns: { $sum: { $size: { $ifNull: ['$returnRequests', []] } } }, total: { $sum: 1 } } }]);
    const merchantNames = new Map((await Merchant.find({ _id: { $in: [...sellers, ...returns].map((s) => s._id) } }).select('displayName').lean()).map((m) => [String(m._id), m.displayName]));
    const returnMap = new Map(returns.map((r) => [String(r._id), r]));
    return res.json({ data: {
      products: products.map((p) => ({ id: String(p._id), name: p.name, units: p.units, grossMinor: p.grossMinor })),
      sellers: sellers.map((s) => ({ id: String(s._id), name: merchantNames.get(String(s._id)) || '', orders: s.orders, grossMinor: s.grossMinor, commissionMinor: s.commissionMinor, cancelled: returnMap.get(String(s._id))?.cancelled || 0, returns: returnMap.get(String(s._id))?.returns || 0 })),
      categories: categories.map((c) => ({ name: c._id, grossMinor: c.grossMinor, units: c.units })),
    } });
  } catch (error) { return next(error); }
});

module.exports = router;
module.exports.MARKETPLACE_PERMISSIONS = P;
module.exports.hasAdminPermission = hasAdminPermission;
