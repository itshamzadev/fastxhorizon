const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const mongoose = require('mongoose');
const PaymentConfiguration = require('../models/paymentConfiguration');
const PaymentSubmission = require('../models/paymentSubmission');
const { enqueueAdminNotification } = require('../services/adminNotifications');
const Order = require('../models/order');
const User = require('../models/user');
const AdminAuditLog = require('../models/adminAuditLog');
const auth = require('../middleware/auth');
const { customerOrderFilter } = require('../services/customerOrders');
const { sendTikTokEvent } = require('../services/tiktokEventsApi');
const { sendMetaEvent } = require('../services/metaConversionsApi');
const emailEvents = require('../services/email/events');
const { requireAdminSession, requireAdminPermission } = require('../middleware/adminAuth');
const {
  ACCOUNT_TYPES, PROVIDERS, CHANNELS, PaymentValidationError, isValidIban, normalizeIban, normalizeMobile,
  isValidPkMobile, methodReadinessProblems, publicMethod, defaultProofFields, methodKeyFromName, sniffMime, validateProof, unverifiedMethodsAllowed, isMethodLive, isTestingOnly,
} = require('../services/manualPayments');
const { CHARGES } = require('../utils/orderCharges');
const { storeQrImage } = require('../services/paymentQr');
const walletService = require('../services/wallet');

const router = express.Router();
const STATES = new Set(['PENDING_SUBMISSION', 'PENDING_VERIFICATION', 'VERIFIED', 'REJECTED', 'CANCELLED']);
const ACCOUNT_FIELDS = ['accountTitle', 'accountNumber', 'mobileNumber', 'iban', 'bankName', 'accountType'];
const LOGO_MIMES = new Set(['image/png', 'image/jpeg', 'image/webp']);
const mediaRoot = () => path.resolve(process.env.MEDIA_STORAGE_ROOT || path.join(process.cwd(), 'data', 'media'));

async function getConfig() {
  return PaymentConfiguration.findOneAndUpdate({ key: 'v1' }, { $setOnInsert: { key: 'v1', automaticEnabled: false, manualEnabled: false, codEnabled: false, ordersEnabled: false, manualMethods: [] } }, { upsert: true, new: true, setDefaultsOnInsert: true }).lean();
}

function publicConfig(config) {
  return {
    ordersEnabled: config.ordersEnabled === true,
    orderingDisabledMessage: config.orderingDisabledMessage || 'Online ordering is temporarily unavailable.',
    // No card gateway is connected yet, so checkout always shows "Coming soon".
    automatic: { enabled: false },
    manual: { enabled: Boolean(config.manualEnabled), methods: (config.manualMethods || []).filter(isMethodLive).sort((a, b) => a.order - b.order).map(publicMethod) },
    cod: { enabled: Boolean(config.codEnabled) },
    charges: CHARGES,
  };
}

const audit = (req, action, metadata = {}, success = true) => AdminAuditLog.create({ adminId: req.admin?._id || null, email: req.admin?.email, action, success, ip: req.ip, userAgent: String(req.get('user-agent') || '').slice(0, 300), metadata }).catch(error => console.error('Payment audit log failed:', error.message));

function sendError(res, error, next) {
  if (error instanceof PaymentValidationError) return res.status(error.status).json({ code: error.code, message: error.message });
  return next(error);
}

// ---------------------------------------------------------------------------
// Customer endpoints
// ---------------------------------------------------------------------------

router.get('/config', async (req, res, next) => { try { return res.json({ data: publicConfig(await getConfig()) }); } catch (error) { return next(error); } });

async function customerFilter(req) {
  if (!mongoose.Types.ObjectId.isValid(req.user?.id)) return null;
  const user = await User.findById(req.user.id).select('email emailVerifiedAt').lean();
  if (!user) return null;
  return customerOrderFilter(user, req.user.id);
}

function customerSubmissionView(submission) {
  if (!submission) return null;
  return { id: String(submission._id), state: submission.state, methodKey: submission.methodKey, methodName: submission.methodSnapshot?.name || submission.methodKey, amount: submission.amount, attempt: submission.attempt || 1, rejectionReason: submission.state === 'REJECTED' ? submission.rejectionReason : '', submittedAt: submission.createdAt, decidedAt: submission.decidedAt };
}

/** The signed-in customer's recent manual-payment orders and their proof status. */
router.get('/my-orders', auth, async (req, res, next) => {
  try {
    const filter = await customerFilter(req);
    if (!filter) return res.status(401).json({ code: 'unauthorized', message: 'Please sign in again.' });
    const orders = await Order.find({ ...filter, paymentMethod: 'manual' }).sort({ createdAt: -1 }).limit(20).select('orderNumber total currency createdAt paymentStatus paymentLifecycle paymentSubmissionId items.name items.quantity').lean();
    const submissions = await PaymentSubmission.find({ _id: { $in: orders.map(order => order.paymentSubmissionId).filter(Boolean) } }).select('-evidence.data -values').lean();
    const byId = new Map(submissions.map(item => [String(item._id), item]));
    return res.json({ data: orders.map(order => {
      const latest = byId.get(String(order.paymentSubmissionId)) || null;
      return { orderNumber: order.orderNumber, total: order.total, currency: order.currency || 'PKR', createdAt: order.createdAt, paymentStatus: order.paymentStatus, paymentLifecycle: order.paymentLifecycle, itemCount: (order.items || []).reduce((sum, item) => sum + (item.quantity || 0), 0), submission: customerSubmissionView(latest), canSubmitProof: ['pending', 'failed'].includes(order.paymentStatus) && (!latest || latest.state === 'REJECTED') };
    }) });
  } catch (error) { return next(error); }
});

/** Submit (or resubmit after a rejection) payment proof for an existing order. */
router.post('/submit', auth, async (req, res, next) => {
  let created = null;
  try {
    const { orderNumber, methodKey, values = {}, evidence = [] } = req.body || {};
    const filter = await customerFilter(req);
    if (!filter) return res.status(401).json({ code: 'unauthorized', message: 'Please sign in again.' });
    const order = typeof orderNumber === 'string' && /^FE-[0-9]{6,14}$/.test(orderNumber) ? await Order.findOne({ ...filter, orderNumber }).lean() : null;
    if (!order || order.paymentMethod !== 'manual') return res.status(404).json({ code: 'not_found', message: 'Order not found.' });
    const latest = order.paymentSubmissionId ? await PaymentSubmission.findById(order.paymentSubmissionId).select('state attempt').lean() : null;
    if (latest?.state === 'VERIFIED' || order.paymentStatus === 'verified') return res.status(409).json({ code: 'already_verified', message: 'Payment for this order has already been verified.' });
    if (latest && latest.state !== 'REJECTED') return res.status(409).json({ code: 'pending_verification', message: 'Your payment proof is already awaiting verification.' });
    if (!['pending', 'failed'].includes(order.paymentStatus)) return res.status(409).json({ code: 'conflict', message: 'Payment proof cannot be submitted for this order.' });
    const config = await getConfig();
    const method = (config.manualMethods || []).find(item => item.key === methodKey && isMethodLive(item));
    if (!config.manualEnabled || !method) return res.status(400).json({ code: 'payment_method_unavailable', message: 'That payment method is unavailable.' });
    const proof = validateProof(method, values, evidence);
    if (proof.fingerprint && await PaymentSubmission.exists({ activeReference: proof.fingerprint })) return res.status(409).json({ code: 'duplicate_reference', message: 'This transaction reference has already been submitted.' });
    try {
      created = await PaymentSubmission.create({
        orderId: order._id, orderNumber: order.orderNumber, email: order.email, methodKey: method.key, amount: order.total, currency: order.currency || 'PKR',
        state: 'PENDING_VERIFICATION', methodSnapshot: publicMethod(method), values: proof.values, evidence: proof.evidence,
        referenceFingerprint: proof.fingerprint, activeReference: proof.fingerprint, attempt: (latest?.attempt || (latest ? 1 : 0)) + 1, previousSubmissionId: latest?._id || null,
        history: [{ action: latest ? 'resubmitted' : 'submitted', actor: 'customer' }],
      });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ code: 'duplicate_reference', message: 'This transaction reference has already been submitted.' });
      throw error;
    }
    const updated = await Order.findOneAndUpdate(
      { _id: order._id, paymentSubmissionId: latest?._id || null, paymentStatus: { $in: ['pending', 'failed'] } },
      { $set: { paymentSubmissionId: created._id, paymentStatus: 'pending', paymentLifecycle: 'PENDING_PAYMENT_VERIFICATION', updatedAt: new Date() } },
      { new: true },
    );
    if (!updated) { await PaymentSubmission.deleteOne({ _id: created._id }); return res.status(409).json({ code: 'conflict', message: 'This order changed while you were submitting. Please refresh and try again.' }); }
    void enqueueAdminNotification({ type: 'payment_submitted', title: 'Payment proof submitted', body: `Order #${order.orderNumber} — ${method.name} — PKR ${Number(order.total).toLocaleString('en-PK')} awaiting verification`, orderId: order._id, data: { orderId: String(order._id), orderNumber: order.orderNumber, submissionId: String(created._id) }, dedupeKey: `payment:${created._id}:submitted` }).catch(() => {});
    void emailEvents.paymentSubmitted(created.toObject ? created.toObject() : created, updated.toObject ? updated.toObject() : updated);
    return res.status(201).json({ data: { id: String(created._id), orderNumber: order.orderNumber, state: created.state, paymentStatus: updated.paymentStatus }, message: 'Payment proof submitted and is pending verification.' });
  } catch (error) { return sendError(res, error, next); }
});

// ---------------------------------------------------------------------------
// FXH Wallet top-up: the customer sends money to one of the live receiving
// accounts and submits the proof. Nothing is added to the wallet until an
// admin has seen the money arrive and approved it in the payment reviews.
// ---------------------------------------------------------------------------

function topupView(item) {
  return { id: String(item._id), number: item.orderNumber, amount: item.amount, state: item.state, methodName: item.methodSnapshot?.name || item.methodKey, rejectionReason: item.state === 'REJECTED' ? item.rejectionReason : '', submittedAt: item.createdAt, decidedAt: item.decidedAt };
}

async function signedInCustomer(req) {
  if (!mongoose.Types.ObjectId.isValid(req.user?.id)) return null;
  return User.findById(req.user.id).select('email name').lean();
}

router.get('/wallet-topups', auth, async (req, res, next) => {
  try {
    const user = await signedInCustomer(req);
    if (!user) return res.status(401).json({ code: 'unauthorized', message: 'Please sign in again.' });
    const items = await PaymentSubmission.find({ kind: 'wallet_topup', userId: user._id }).sort({ createdAt: -1 }).limit(20).select('-evidence -values -activeReference').lean();
    return res.json({ data: { min: walletService.TOPUP_MIN, max: walletService.TOPUP_MAX, items: items.map(topupView) } });
  } catch (error) { return next(error); }
});

router.post('/wallet-topups', auth, async (req, res, next) => {
  try {
    const { amount: rawAmount, methodKey, values = {}, evidence = [] } = req.body || {};
    const user = await signedInCustomer(req);
    if (!user) return res.status(401).json({ code: 'unauthorized', message: 'Please sign in again.' });
    const amount = walletService.topupAmount(rawAmount);
    if (!amount) return res.status(400).json({ code: 'validation_error', message: `Enter a whole amount from Rs. ${walletService.TOPUP_MIN} to Rs. ${walletService.TOPUP_MAX.toLocaleString('en-PK')}.` });
    if (await PaymentSubmission.countDocuments({ kind: 'wallet_topup', userId: user._id, state: 'PENDING_VERIFICATION' }) >= walletService.MAX_PENDING_TOPUPS) return res.status(429).json({ code: 'too_many_pending', message: 'You already have top-ups waiting to be checked. Please wait until they are verified.' });
    const config = await getConfig();
    const method = (config.manualMethods || []).find(item => item.key === methodKey && isMethodLive(item));
    if (!config.manualEnabled || !method) return res.status(400).json({ code: 'payment_method_unavailable', message: 'That payment method is unavailable.' });
    const proof = validateProof(method, values, evidence);
    // The same transaction can never be used for an order and a top-up, or twice.
    if (proof.fingerprint && await PaymentSubmission.exists({ activeReference: proof.fingerprint })) return res.status(409).json({ code: 'duplicate_reference', message: 'This transaction reference has already been submitted.' });
    let created;
    try {
      created = await PaymentSubmission.create({
        kind: 'wallet_topup', userId: user._id, orderNumber: `TU-${Date.now().toString().slice(-8)}${crypto.randomInt(10, 100)}`, email: user.email, methodKey: method.key, amount, currency: 'PKR',
        state: 'PENDING_VERIFICATION', methodSnapshot: publicMethod(method), values: proof.values, evidence: proof.evidence,
        referenceFingerprint: proof.fingerprint, activeReference: proof.fingerprint, history: [{ action: 'submitted', actor: 'customer' }],
      });
    } catch (error) {
      if (error?.code === 11000) return res.status(409).json({ code: 'duplicate_reference', message: 'This transaction reference has already been submitted.' });
      throw error;
    }
    void enqueueAdminNotification({ type: 'payment_submitted', title: 'FXH Wallet top-up to verify', body: `${created.orderNumber} — ${method.name} — PKR ${amount.toLocaleString('en-PK')} awaiting verification`, data: { submissionId: String(created._id), number: created.orderNumber }, dedupeKey: `payment:${created._id}:submitted` }).catch(() => {});
    return res.status(201).json({ data: topupView(created), message: 'Top-up submitted. It is added to your FXH Wallet once the payment is verified.' });
  } catch (error) { return sendError(res, error, next); }
});

// ---------------------------------------------------------------------------
// Admin endpoints
// ---------------------------------------------------------------------------

const admin = express.Router();
admin.use(requireAdminSession);

admin.get('/config', requireAdminPermission('payments.read'), async (req, res, next) => {
  try {
    // Methods saved before the account fields existed get their empty defaults.
    const config = PaymentConfiguration.hydrate(await getConfig()).toObject();
    return res.json({ data: { ...config, unverifiedMethodsAllowed: unverifiedMethodsAllowed(), manualMethods: (config.manualMethods || []).sort((a, b) => a.order - b.order).map(method => ({ ...method, readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) })) } });
  } catch (error) { return next(error); }
});

/** Payment type switches (manual / COD). Card stays off until a gateway is connected. */
admin.put('/types', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const body = req.body || {};
    if (!['automaticEnabled', 'manualEnabled', 'codEnabled'].every(key => typeof body[key] === 'boolean')) return res.status(400).json({ code: 'validation_error', message: 'Invalid payment type settings.' });
    const before = await getConfig();
    const saved = await PaymentConfiguration.findOneAndUpdate({ key: 'v1' }, { $set: { automaticEnabled: false, manualEnabled: body.manualEnabled, codEnabled: body.codEnabled } }, { new: true, runValidators: true }).lean();
    await audit(req, 'payment_types_updated', { before: { automaticEnabled: before.automaticEnabled, manualEnabled: before.manualEnabled, codEnabled: before.codEnabled }, after: { automaticEnabled: saved.automaticEnabled, manualEnabled: saved.manualEnabled, codEnabled: saved.codEnabled } });
    return res.json({ data: { automaticEnabled: saved.automaticEnabled, manualEnabled: saved.manualEnabled, codEnabled: saved.codEnabled } });
  } catch (error) { return next(error); }
});

const EDITABLE = {
  name: v => String(v).trim().slice(0, 80),
  instructions: v => String(v).trim().slice(0, 2000),
  recipientDetails: v => String(v).trim().slice(0, 1000),
  bankName: v => String(v).trim().slice(0, 120),
  accountTitle: v => String(v).trim().slice(0, 120),
  accountNumber: v => String(v).replace(/\s+/g, '').slice(0, 40),
  mobileNumber: v => normalizeMobile(v).slice(0, 20),
  iban: v => normalizeIban(v).slice(0, 40),
  accountType: v => String(v),
  provider: v => String(v),
  channel: v => String(v),
  verificationNote: v => String(v).trim().slice(0, 500),
};

function validateMethodPatch(patch) {
  if (patch.name !== undefined && !patch.name) return 'Method name is required.';
  if (patch.accountType !== undefined && patch.accountType && !ACCOUNT_TYPES.includes(patch.accountType)) return 'Invalid account type.';
  if (patch.provider !== undefined && patch.provider && !PROVIDERS.includes(patch.provider)) return 'Invalid provider.';
  if (patch.channel !== undefined && !CHANNELS.includes(patch.channel)) return 'Invalid payment channel.';
  if (patch.iban && !isValidIban(patch.iban)) return 'IBAN is not valid (checksum failed).';
  if (patch.mobileNumber && !isValidPkMobile(patch.mobileNumber)) return 'Mobile number must be in the format 03XXXXXXXXX.';
  if (patch.accountNumber && !/^[0-9A-Za-z-]{4,40}$/.test(patch.accountNumber)) return 'Account number may contain only letters, digits and dashes.';
  return null;
}

const MAX_METHODS = 12;

/** Add a receiving account. It starts hidden and unverified; an admin verifies and enables it afterwards. */
admin.post('/methods', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const patch = {};
    for (const [field, clean] of Object.entries(EDITABLE)) if (body[field] !== undefined && body[field] !== null) patch[field] = clean(body[field]);
    const problem = (!patch.name && 'Method name is required.') || (!patch.accountTitle && 'Account title is required.') || (!patch.accountType && 'Account type is required.') || validateMethodPatch(patch)
      || (!patch.accountNumber && !patch.mobileNumber && !patch.iban && 'Enter an account number, mobile number or IBAN.');
    if (problem) return res.status(400).json({ code: 'validation_error', message: problem });
    const key = methodKeyFromName(patch.name);
    if (!/^[a-z0-9][a-z0-9_-]{1,39}$/.test(key)) return res.status(400).json({ code: 'validation_error', message: 'Use at least two letters or numbers in the method name.' });
    await getConfig();
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    if (config.manualMethods.some(item => item.key === key)) return res.status(409).json({ code: 'conflict', message: `${patch.name} already exists. Edit it in the list instead.` });
    if (config.manualMethods.length >= MAX_METHODS) return res.status(400).json({ code: 'validation_error', message: `At most ${MAX_METHODS} payment methods are allowed.` });
    const order = Math.max(-1, ...config.manualMethods.map(item => item.order || 0)) + 1;
    config.manualMethods.push({ ...patch, key, enabled: false, detailsVerified: false, order, version: 1, fields: defaultProofFields() });
    await config.save();
    const method = config.manualMethods.find(item => item.key === key);
    await audit(req, 'payment_method_created', { methodKey: key, name: patch.name });
    return res.status(201).json({ data: { ...method.toObject(), readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) } });
  } catch (error) { return next(error); }
});

/** Remove a method from checkout and settings. Past orders keep their own copy of the account details. */
admin.delete('/methods/:key', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const method = config?.manualMethods?.find(item => item.key === req.params.key);
    if (!method) return res.status(404).json({ code: 'not_found', message: 'Payment method not found.' });
    const { name, accountTitle, accountNumber, mobileNumber, iban, enabled } = method;
    config.manualMethods = config.manualMethods.filter(item => item.key !== req.params.key);
    [...config.manualMethods].sort((a, b) => a.order - b.order).forEach((item, index) => { item.order = index; });
    await config.save();
    await audit(req, 'payment_method_deleted', { methodKey: req.params.key, name, accountTitle, accountNumber, mobileNumber, iban, wasEnabled: enabled });
    return res.json({ data: { key: req.params.key } });
  } catch (error) { return next(error); }
});

/** Edit one method: account details, instructions, verification and enable/disable. */
admin.patch('/methods/:key', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const body = req.body || {};
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const method = config?.manualMethods?.find(item => item.key === req.params.key);
    if (!method) return res.status(404).json({ code: 'not_found', message: 'Payment method not found.' });
    const patch = {};
    for (const [field, clean] of Object.entries(EDITABLE)) if (body[field] !== undefined && body[field] !== null) patch[field] = clean(body[field]);
    const problem = validateMethodPatch(patch);
    if (problem) return res.status(400).json({ code: 'validation_error', message: problem });
    if (body.enabled !== undefined && typeof body.enabled !== 'boolean') return res.status(400).json({ code: 'validation_error', message: 'enabled must be true or false.' });
    if (body.detailsVerified !== undefined && typeof body.detailsVerified !== 'boolean') return res.status(400).json({ code: 'validation_error', message: 'detailsVerified must be true or false.' });

    const before = method.toObject();
    const changes = {};
    for (const [field, value] of Object.entries(patch)) if (String(before[field] ?? '') !== String(value)) { changes[field] = { from: before[field] ?? '', to: value }; method[field] = value; }
    const accountChanged = ACCOUNT_FIELDS.some(field => changes[field]);
    if (accountChanged) {
      method.version = (method.version || 1) + 1;
      // Changed receiving details must be confirmed again before going live,
      // unless this same request confirms them.
      if (body.detailsVerified !== true) { method.detailsVerified = false; method.enabled = false; }
    }
    if (body.detailsVerified !== undefined && body.detailsVerified !== before.detailsVerified) changes.detailsVerified = { from: before.detailsVerified, to: body.detailsVerified };
    if (body.detailsVerified === true && (!before.detailsVerified || accountChanged)) { method.detailsVerified = true; method.detailsVerifiedAt = new Date(); method.detailsVerifiedBy = req.admin.email || String(req.admin._id); }
    if (body.detailsVerified === false) { method.detailsVerified = false; method.enabled = false; }
    if (body.enabled === true) {
      const problems = methodReadinessProblems(method);
      if (problems.length) return res.status(400).json({ code: 'method_not_ready', message: `Cannot enable ${method.name}: ${problems.join(' ')}`, problems });
      method.enabled = true;
    } else if (body.enabled === false) method.enabled = false;
    if (method.enabled !== before.enabled) changes.enabled = { from: before.enabled, to: method.enabled };
    if (!Object.keys(changes).length) return res.json({ data: { ...method.toObject(), readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) }, message: 'No changes.' });
    await config.save();
    await audit(req, 'payment_method_updated', { methodKey: method.key, changes, ...(isTestingOnly(method) ? { testingOnly: true } : {}) });
    return res.json({ data: { ...method.toObject(), readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) } });
  } catch (error) { return next(error); }
});

/** Set the display order of methods: { keys: [...] } top to bottom. */
admin.post('/methods/order', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const keys = req.body?.keys;
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const existing = (config?.manualMethods || []).map(item => item.key);
    if (!Array.isArray(keys) || keys.length !== existing.length || new Set(keys).size !== keys.length || keys.some(key => !existing.includes(key))) return res.status(400).json({ code: 'validation_error', message: 'Send every method key exactly once.' });
    const before = [...config.manualMethods].sort((a, b) => a.order - b.order).map(item => item.key);
    keys.forEach((key, index) => { config.manualMethods.find(item => item.key === key).order = index; });
    await config.save();
    await audit(req, 'payment_methods_reordered', { before, after: keys });
    return res.json({ data: keys });
  } catch (error) { return next(error); }
});

/** Upload or replace a method's logo (PNG, JPG or WebP; re-encoded to WebP). */
admin.post('/methods/:key/logo', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const dataUrl = String(req.body?.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match || !LOGO_MIMES.has(match[1])) return res.status(400).json({ code: 'validation_error', message: 'Upload a PNG, JPG or WebP logo.' });
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 2 * 1024 * 1024) return res.status(400).json({ code: 'validation_error', message: 'Logo must be under 2 MB.' });
    if (sniffMime(buffer) !== match[1]) return res.status(400).json({ code: 'validation_error', message: 'Logo file type does not match its contents.' });
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const method = config?.manualMethods?.find(item => item.key === req.params.key);
    if (!method) return res.status(404).json({ code: 'not_found', message: 'Payment method not found.' });
    const sharp = require('sharp');
    const webp = await sharp(buffer, { failOn: 'error' }).rotate().resize({ width: 480, height: 240, fit: 'inside', withoutEnlargement: true }).webp({ quality: 92, alphaQuality: 100 }).toBuffer();
    const filename = `${crypto.createHash('sha256').update(webp).digest('hex')}.webp`;
    const dir = path.join(mediaRoot(), 'payment-logos');
    fs.mkdirSync(dir, { recursive: true });
    const target = path.join(dir, filename);
    if (!fs.existsSync(target)) fs.writeFileSync(target, webp, { flag: 'wx' });
    const previous = method.logoUrl;
    method.logoUrl = `/media/payment-logos/${filename}`;
    await config.save();
    await audit(req, 'payment_method_logo_updated', { methodKey: method.key, from: previous, to: method.logoUrl });
    return res.json({ data: { logoUrl: method.logoUrl } });
  } catch (error) {
    if (/unsupported image|Input buffer/i.test(error?.message || '')) return res.status(400).json({ code: 'validation_error', message: 'The logo image could not be read.' });
    return next(error);
  }
});

admin.delete('/methods/:key/logo', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const method = config?.manualMethods?.find(item => item.key === req.params.key);
    if (!method) return res.status(404).json({ code: 'not_found', message: 'Payment method not found.' });
    const previous = method.logoUrl;
    method.logoUrl = '';
    await config.save();
    await audit(req, 'payment_method_logo_removed', { methodKey: method.key, from: previous });
    return res.json({ data: { logoUrl: '' } });
  } catch (error) { return next(error); }
});

// A QR identifies the receiving account, so changing or removing it is an
// account change: the method is disabled until an admin verifies it again.
function invalidateVerification(method) {
  method.version = (method.version || 1) + 1;
  method.detailsVerified = false;
  method.detailsVerifiedAt = null;
  method.detailsVerifiedBy = '';
  method.enabled = false;
}

/** Upload or replace a method's receive-money QR (PNG, JPG or WebP; stored as lossless PNG). */
admin.post('/methods/:key/qr', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const dataUrl = String(req.body?.dataUrl || '');
    const match = dataUrl.match(/^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/]+={0,2})$/);
    if (!match || !LOGO_MIMES.has(match[1])) return res.status(400).json({ code: 'validation_error', message: 'Upload the QR code as a PNG, JPG or WebP image.' });
    const buffer = Buffer.from(match[2], 'base64');
    if (!buffer.length || buffer.length > 3 * 1024 * 1024) return res.status(400).json({ code: 'validation_error', message: 'QR image must be under 3 MB.' });
    if (sniffMime(buffer) !== match[1]) return res.status(400).json({ code: 'validation_error', message: 'QR image file type does not match its contents.' });
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const method = config?.manualMethods?.find(item => item.key === req.params.key);
    if (!method) return res.status(404).json({ code: 'not_found', message: 'Payment method not found.' });
    const stored = await storeQrImage(buffer, mediaRoot());
    const previous = method.qrImageUrl;
    if (previous === stored.url) return res.json({ data: { ...method.toObject(), readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) }, message: 'No changes.' });
    method.qrImageUrl = stored.url;
    invalidateVerification(method);
    await config.save();
    await audit(req, 'payment_method_qr_updated', { methodKey: method.key, from: previous || '', to: method.qrImageUrl });
    return res.json({ data: { ...method.toObject(), readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) } });
  } catch (error) {
    if (/unsupported image|Input buffer/i.test(error?.message || '')) return res.status(400).json({ code: 'validation_error', message: 'The QR image could not be read.' });
    return next(error);
  }
});

admin.delete('/methods/:key/qr', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const config = await PaymentConfiguration.findOne({ key: 'v1' });
    const method = config?.manualMethods?.find(item => item.key === req.params.key);
    if (!method) return res.status(404).json({ code: 'not_found', message: 'Payment method not found.' });
    const previous = method.qrImageUrl;
    if (previous) {
      method.qrImageUrl = '';
      invalidateVerification(method);
      await config.save();
      await audit(req, 'payment_method_qr_removed', { methodKey: method.key, from: previous });
    }
    return res.json({ data: { ...method.toObject(), readinessProblems: methodReadinessProblems(method), testingOnly: isTestingOnly(method) } });
  } catch (error) { return next(error); }
});

function reviewFilter(query) {
  const filter = {};
  if (STATES.has(query.state)) filter.state = query.state;
  if (typeof query.methodKey === 'string' && /^[a-z0-9][a-z0-9_-]{1,39}$/.test(query.methodKey)) filter.methodKey = query.methodKey;
  if (typeof query.q === 'string' && query.q.trim()) {
    const q = query.q.trim().slice(0, 80);
    const escaped = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    filter.$or = [{ orderNumber: new RegExp(escaped, 'i') }, { email: new RegExp(escaped, 'i') }, { 'values.transactionId': q.replace(/\s+/g, '').toUpperCase() }];
  }
  return filter;
}

admin.get('/reviews', requireAdminPermission('payments.read'), async (req, res, next) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 100));
    const items = await PaymentSubmission.find(reviewFilter(req.query)).sort({ createdAt: -1 }).limit(limit).select('-evidence.data -activeReference').lean();
    return res.json({ data: items });
  } catch (error) { return next(error); }
});

admin.get('/reviews/:id', requireAdminPermission('payments.read'), async (req, res, next) => {
  try {
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Submission not found.' });
    const submission = await PaymentSubmission.findById(req.params.id).select('-evidence.data -activeReference').lean();
    if (!submission) return res.status(404).json({ code: 'not_found', message: 'Submission not found.' });
    if (submission.kind === 'wallet_topup') {
      const customer = await User.findById(submission.userId).select('name email phone').lean();
      return res.json({ data: { submission, order: null, customer: customer ? { name: customer.name, email: customer.email, phone: customer.phone || '' } : null, attempts: [] } });
    }
    const order = await Order.findById(submission.orderId).select('orderNumber name phone email total paymentStatus paymentLifecycle paymentSubmissionId createdAt').lean();
    const attempts = await PaymentSubmission.find({ orderId: submission.orderId }).sort({ createdAt: 1 }).select('state attempt createdAt rejectionReason methodKey').lean();
    return res.json({ data: { submission, order, attempts } });
  } catch (error) { return next(error); }
});

/** Receipt files are private: only served to signed-in admins, never cached. */
admin.get('/reviews/:id/evidence/:index', requireAdminPermission('payments.read'), async (req, res, next) => {
  try {
    const index = Number(req.params.index);
    if (!mongoose.Types.ObjectId.isValid(req.params.id) || !Number.isInteger(index) || index < 0) return res.status(404).json({ code: 'not_found', message: 'Evidence not found.' });
    const submission = await PaymentSubmission.findById(req.params.id).select('+evidence.data').lean();
    const evidence = submission?.evidence?.[index];
    if (!evidence?.data) return res.status(404).json({ code: 'not_found', message: 'Evidence not found.' });
    const buffer = Buffer.from(evidence.data.split(',')[1] || '', 'base64');
    const mime = sniffMime(buffer) || 'application/octet-stream';
    res.setHeader('Content-Type', mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader('Content-Disposition', `inline; filename="receipt-${submission.orderNumber}-${index + 1}${mime === 'application/pdf' ? '.pdf' : ''}"`);
    void audit(req, 'payment_receipt_viewed', { submissionId: String(submission._id), orderNumber: submission.orderNumber, index });
    return res.send(buffer);
  } catch (error) { return next(error); }
});

/**
 * Approve or reject a submission. Approval requires the admin to confirm the
 * funds actually arrived and the received amount to equal the order amount;
 * a screenshot alone never verifies a payment.
 */
admin.post('/reviews/:id/decision', requireAdminPermission('payments.manage'), async (req, res, next) => {
  try {
    const state = String(req.body?.state || '');
    if (!['VERIFIED', 'REJECTED'].includes(state)) return res.status(400).json({ code: 'validation_error', message: 'Payment decision must be VERIFIED or REJECTED.' });
    if (!mongoose.Types.ObjectId.isValid(req.params.id)) return res.status(404).json({ code: 'not_found', message: 'Submission not found.' });
    const note = String(req.body?.note || '').trim().slice(0, 500);
    const reason = String(req.body?.reason || '').trim().slice(0, 500);
    const current = await PaymentSubmission.findById(req.params.id).select('kind userId state amount orderId orderNumber methodKey').lean();
    if (!current) return res.status(404).json({ code: 'not_found', message: 'Submission not found.' });
    let receivedAmount = null;
    if (state === 'VERIFIED') {
      if (req.body?.fundsConfirmed !== true) return res.status(400).json({ code: 'funds_not_confirmed', message: 'Confirm that you checked the receiving account and the funds have arrived.' });
      receivedAmount = Number(req.body?.receivedAmount);
      if (!Number.isFinite(receivedAmount) || receivedAmount <= 0) return res.status(400).json({ code: 'validation_error', message: 'Enter the amount actually received.' });
      if (Math.round(receivedAmount * 100) !== Math.round(Number(current.amount) * 100)) return res.status(400).json({ code: 'amount_mismatch', message: `Received amount must equal the order amount (PKR ${Number(current.amount).toLocaleString('en-PK')}). Reject the payment or contact the customer instead.` });
      if (current.kind !== 'wallet_topup' && await PaymentSubmission.exists({ orderId: current.orderId, state: 'VERIFIED', _id: { $ne: current._id } })) return res.status(409).json({ code: 'already_verified', message: 'Another payment for this order is already verified.' });
    } else if (reason.length < 5) return res.status(400).json({ code: 'validation_error', message: 'Enter a rejection reason the customer will see (at least 5 characters).' });

    const set = { state, decidedBy: req.admin._id, decidedAt: new Date(), verificationNote: note, rejectionReason: state === 'REJECTED' ? reason : '', receivedAmount };
    const update = { $set: set, $push: { history: { action: state === 'VERIFIED' ? 'approved' : 'rejected', actor: 'admin', adminEmail: req.admin.email || '', note: state === 'REJECTED' ? reason : note, at: new Date() } } };
    if (state === 'REJECTED') update.$unset = { activeReference: '' };
    const submission = await PaymentSubmission.findOneAndUpdate({ _id: current._id, state: 'PENDING_VERIFICATION' }, update, { new: true });
    if (!submission) return res.status(409).json({ code: 'conflict', message: 'Payment is no longer awaiting verification.' });
    if (submission.kind === 'wallet_topup') {
      if (state === 'VERIFIED') {
        try {
          await walletService.credit(submission.userId, submission.amount, { type: 'topup', key: `topup:${submission._id}`, note: `Top-up ${submission.orderNumber} (${submission.methodSnapshot?.name || submission.methodKey})`, by: req.admin.email || '' });
        } catch (error) {
          // Never leave a verified top-up without its wallet credit.
          await PaymentSubmission.updateOne({ _id: submission._id, state }, { $set: { state: 'PENDING_VERIFICATION', decidedBy: null, decidedAt: null, receivedAmount: null }, $pop: { history: 1 } });
          throw error;
        }
      }
      await audit(req, `manual_payment_${state.toLowerCase()}`, { submissionId: String(submission._id), kind: 'wallet_topup', orderNumber: submission.orderNumber, userId: String(submission.userId), methodKey: submission.methodKey, amount: submission.amount, receivedAmount, note, reason: state === 'REJECTED' ? reason : '' });
      return res.json({ data: { id: String(submission._id), state, kind: 'wallet_topup' } });
    }
    const order = await Order.findOneAndUpdate({ _id: submission.orderId, paymentSubmissionId: submission._id, paymentStatus: 'pending' }, { $set: { paymentStatus: state === 'VERIFIED' ? 'verified' : 'failed', paymentLifecycle: state, updatedAt: new Date() } }, { new: true });
    if (!order) {
      // Roll the submission back so the order and submission never disagree.
      await PaymentSubmission.updateOne({ _id: submission._id, state }, { $set: { state: 'PENDING_VERIFICATION', decidedBy: null, decidedAt: null, receivedAmount: null }, $pop: { history: 1 } });
      if (state === 'REJECTED' && submission.referenceFingerprint) await PaymentSubmission.updateOne({ _id: submission._id }, { $set: { activeReference: submission.referenceFingerprint } }).catch(() => {});
      return res.status(409).json({ code: 'conflict', message: 'Order payment state has already changed.' });
    }
    if (state === 'VERIFIED' && order.marketplace) {
      await require('../services/marketplace/orders').markPaymentVerified(order._id).catch((error) => console.error('Marketplace payment sync failed:', error.message));
    }
    if (state === 'VERIFIED') {
      void sendTikTokEvent({ eventName: 'Purchase', eventId: `order:${order.orderNumber}:purchase`, properties: { contents: (order.items || []).map(item => ({ content_id: String(item.productId), content_type: 'product', content_name: item.name, quantity: item.quantity })), value: order.total, currency: order.currency || 'PKR', payment_status: 'verified', payment_lifecycle: 'VERIFIED' } }).catch(() => {});
      void sendMetaEvent({ eventName: 'Purchase', eventId: `order:${order.orderNumber}:purchase`, consent: order.marketingConsent === true, userData: { email: order.email }, customData: { content_ids: (order.items || []).map(item => String(item.productId)), contents: (order.items || []).map(item => ({ content_id: String(item.productId), content_name: item.name, quantity: item.quantity })), value: order.total, order_id: order.orderNumber } }).catch(() => {});
    }
    await audit(req, `manual_payment_${state.toLowerCase()}`, { submissionId: String(submission._id), orderId: String(order._id), orderNumber: order.orderNumber, methodKey: submission.methodKey, amount: submission.amount, receivedAmount, note, reason: state === 'REJECTED' ? reason : '' });
    // Only after the verified/rejected decision is stored: the customer email
    // (and the invoice for a verified payment) is queued, never sent inline.
    void emailEvents.paymentDecided(submission.toObject ? submission.toObject() : submission, order.toObject ? order.toObject() : order, state);
    return res.json({ data: { id: String(submission._id), state, orderPaymentStatus: order.paymentStatus } });
  } catch (error) { return next(error); }
});

/** Payment-related admin audit trail. */
admin.get('/audit', requireAdminPermission('payments.read'), async (req, res, next) => {
  try {
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const items = await AdminAuditLog.find({ action: /^(payment_|manual_payment_)/ }).sort({ createdAt: -1 }).limit(limit).select('email action success metadata createdAt').lean();
    return res.json({ data: items });
  } catch (error) { return next(error); }
});

module.exports = { publicRouter: router, adminRouter: admin, getConfig, publicConfig };
