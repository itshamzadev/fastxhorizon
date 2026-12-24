const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const express = require('express');
const { escapeRegex } = require('../utils/escapeRegex');
const { check, validationResult } = require('express-validator');
const Admin = require('../models/admin');
const AdminDeviceSession = require('../models/adminDeviceSession');
const AdminDevice = require('../models/adminDevice');
const AdminNotification = require('../models/adminNotification');
const Order = require('../models/order');
const walletService = require('../services/wallet');
const emailEvents = require('../services/email/events');
const AdminAuditLog = require('../models/adminAuditLog');
const { UnitError, findUnit, sellUnit } = require('../services/productUnits');
const { SaleError } = require('../services/shopSales');
const { consumeRecoveryCode, publicAdmin, decryptSecret, verifyTotp } = require('../services/adminSecurity');
const sharedRateLimit = require('../services/sharedRateLimit');
const { hashToken, hasAdminPermission } = require('../middleware/adminAuth');
const { requireMobileSession, requireMobilePermission } = require('../middleware/mobileAuth');

const router = express.Router();
const accessSecret = () => process.env.MOBILE_ACCESS_TOKEN_SECRET || process.env.JWT_SECRET;
// Counted from the last use: an app that is opened at least once a year stays signed in.
const refreshDays = 365;
const accessMinutes = 15;

function issueAccess(admin, sid) { return jwt.sign({ sub: String(admin._id), sid: String(sid), type: 'mobile_access' }, accessSecret(), { expiresIn: `${accessMinutes}m` }); }
function orderStatus(order) {
  if (order.statusIndex < 0) return 'cancelled';
  const code = order.statusHistory?.[Number(order.statusIndex || 0)]?.code;
  if (code === 'DELIVERED' || code === 'DELIVERY_CONFIRMED' || Number(order.statusIndex) >= 9) return 'delivered';
  if (['IN_TRANSIT', 'OUT_FOR_DELIVERY', 'HANDOFF_TO_CARRIER'].includes(code) || Number(order.statusIndex) >= 5) return 'shipped';
  return Number(order.statusIndex) > 0 ? 'processing' : 'pending';
}
function orderView(order) { return { id: String(order._id), number: order.orderNumber, customerName: order.name, customerEmail: order.email, phone: order.phone || '', shippingAddress: order.shippingAddress || '', items: (order.items || []).map((item) => ({ productId: String(item.productId), name: item.name, quantity: item.quantity, unitPrice: item.price, image: item.image || null })), subtotal: order.subtotal ?? order.total, shipping: order.shippingFee || 0, tax: order.taxAmount || 0, wallet: order.walletAmount || 0, total: order.total, currency: order.currency || 'PKR', status: orderStatus(order), paymentMethod: order.paymentMethod, paymentStatus: order.paymentStatus, paymentLifecycle: order.paymentLifecycle, availabilityStatus: order.availabilityStatus, placedAt: order.createdAt, updatedAt: order.updatedAt, statusHistory: order.statusHistory || [] }; }
function issueRefresh() { return crypto.randomBytes(48).toString('base64url'); }
function validationError(req, res) { const errors = validationResult(req); if (!errors.isEmpty()) { res.status(422).json({ code: 'validation_error', errors: errors.array() }); return true; } return false; }

router.post('/auth/login', [check('email').isEmail(), check('password').isString().isLength({ min: 8, max: 200 }), check('deviceId').isString().isLength({ min: 8, max: 160 }), check('mfaCode').optional().isString(), check('recoveryCode').optional().isString()], async (req, res) => {
  if (validationError(req, res)) return;
  if (!accessSecret()) return res.status(503).json({ code: 'mobile_auth_unconfigured', message: 'Mobile authentication is not configured.' });
  const email = String(req.body.email).trim().toLowerCase();
  const audit = (action, success, adminId) => AdminAuditLog.create({ adminId, email, action, success, ip: req.ip, userAgent: req.get('user-agent'), metadata: { deviceId: req.body.deviceId } }).catch((error) => console.error('Admin audit log failed:', error.message));
  try {
    // Same counter as the admin panel, so the app gives no extra guesses.
    const attempts = await sharedRateLimit.hit(`admin-auth:${req.ip}:${email}`, 8);
    if (attempts.limited) { res.set('Retry-After', String(attempts.retryAfterSeconds)); return res.status(429).json({ code: 'rate_limited', message: 'Too many login attempts. Try again later.' }); }
    const admin = await Admin.findOne({ email }).select('+passwordHash +mfaSecretEncrypted +recoveryCodeHashes');
    if (!admin || admin.status !== 'active' || !(await bcrypt.compare(req.body.password, admin.passwordHash))) { await audit('mobile_login', false); return res.status(401).json({ code: 'invalid_credentials', message: 'Invalid administrator credentials.' }); }
    if (!admin.mfaSecretEncrypted) return res.status(403).json({ code: 'mfa_required', message: 'Enroll MFA on the admin panel before using the mobile app.' });
    let mfaOk = false;
    if (req.body.mfaCode) { try { mfaOk = verifyTotp(decryptSecret(admin.mfaSecretEncrypted), String(req.body.mfaCode)); } catch {} }
    if (!mfaOk && req.body.recoveryCode) {
      // A recovery code works once. The filter makes two requests at the same time use it only once.
      const before = admin.recoveryCodeHashes || [];
      const { valid, remainingHashes } = await consumeRecoveryCode(String(req.body.recoveryCode).trim().toUpperCase(), before, bcrypt.compare);
      if (valid) { const used = before.find((hash) => !remainingHashes.includes(hash)); mfaOk = (await Admin.updateOne({ _id: admin._id, recoveryCodeHashes: used }, { $pull: { recoveryCodeHashes: used } })).modifiedCount === 1; }
    }
    if (!mfaOk) { await audit('mobile_login', false, admin._id); return res.status(401).json({ code: 'invalid_mfa', message: 'A valid MFA code or recovery code is required.' }); }
    const refreshToken = issueRefresh();
    const session = await AdminDeviceSession.findOneAndUpdate({ adminId: admin._id, deviceId: req.body.deviceId }, { $set: { deviceName: String(req.body.deviceName || 'Android device').slice(0, 160), refreshTokenHash: hashToken(refreshToken), previousRefreshTokenHash: null, expiresAt: new Date(Date.now() + refreshDays * 86400000), lastUsedAt: new Date(), revokedAt: null } }, { upsert: true, new: true, setDefaultsOnInsert: true });
    await audit('mobile_login', true, admin._id);
    return res.json({ accessToken: issueAccess(admin, session._id), refreshToken, expiresIn: accessMinutes * 60, user: publicAdmin(admin) });
  } catch (error) { console.error('Mobile login failed:', error.message); return res.status(500).json({ code: 'internal_error', message: 'Unable to sign in.' }); }
});

router.post('/auth/refresh', [check('refreshToken').isString().isLength({ min: 20 }), check('deviceId').isString().isLength({ min: 8, max: 160 })], async (req, res) => {
  if (validationError(req, res)) return;
  try {
    // The previous token stays valid until the new one is used: a reply lost on
    // a bad connection must not sign the phone out.
    const presented = hashToken(req.body.refreshToken);
    const session = await AdminDeviceSession.findOne({ deviceId: req.body.deviceId, $or: [{ refreshTokenHash: presented }, { previousRefreshTokenHash: presented }], revokedAt: null, expiresAt: { $gt: new Date() } });
    if (!session) return res.status(401).json({ code: 'refresh_invalid', message: 'Mobile session expired.' });
    const admin = await Admin.findById(session.adminId).select('+passwordHash');
    if (!admin || admin.status !== 'active') return res.status(401).json({ code: 'refresh_invalid', message: 'Administrator session is no longer active.' });
    const refreshToken = issueRefresh(); session.previousRefreshTokenHash = presented; session.refreshTokenHash = hashToken(refreshToken); session.lastUsedAt = new Date(); session.expiresAt = new Date(Date.now() + refreshDays * 86400000); await session.save();
    return res.json({ accessToken: issueAccess(admin, session._id), refreshToken, expiresIn: accessMinutes * 60, user: publicAdmin(admin) });
  } catch (error) { return res.status(500).json({ code: 'internal_error', message: 'Unable to refresh mobile session.' }); }
});

router.post('/auth/logout', async (req, res) => { const token = String(req.body?.refreshToken || ''); if (token) await AdminDeviceSession.updateOne({ $or: [{ refreshTokenHash: hashToken(token) }, { previousRefreshTokenHash: hashToken(token) }] }, { $set: { revokedAt: new Date() } }); return res.status(204).send(); });
router.get('/auth/me', requireMobileSession, (req, res) => res.json({ user: publicAdmin(req.admin) }));

router.get('/orders', requireMobileSession, requireMobilePermission('orders.read'), async (req, res, next) => { try { const page = Math.max(1, Number(req.query.page) || 1); const pageSize = Math.min(50, Math.max(1, Number(req.query.pageSize) || 20)); const search = escapeRegex(String(req.query.search || '').trim().slice(0, 80)); const filter = search ? { $or: [{ orderNumber: { $regex: search, $options: 'i' } }, { name: { $regex: search, $options: 'i' } }, { email: { $regex: search, $options: 'i' } }] } : {}; const [rows, total] = await Promise.all([Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * pageSize).limit(pageSize).lean(), Order.countDocuments(filter)]); return res.json({ data: rows.map(orderView), meta: { page, pageSize, total, totalPages: Math.ceil(total / pageSize) } }); } catch (error) { return next(error); } });
router.get('/orders/stats', requireMobileSession, requireMobilePermission('orders.read'), async (req, res, next) => { try { const [total, pending, processing, shipped, delivered, cancelled] = await Promise.all([Order.countDocuments(), Order.countDocuments({ statusIndex: 0 }), Order.countDocuments({ statusIndex: { $gt: 0, $lt: 5 } }), Order.countDocuments({ statusIndex: { $gte: 5, $lt: 9 } }), Order.countDocuments({ statusIndex: { $gte: 9 } }), Order.countDocuments({ statusIndex: -1 })]); return res.json({ data: { total, pending, processing, shipped, delivered, cancelled } }); } catch (error) { return next(error); } });
router.get('/orders/:id', requireMobileSession, requireMobilePermission('orders.read'), async (req, res, next) => { try { const order = await Order.findById(req.params.id).lean(); return order ? res.json({ data: orderView(order) }) : res.status(404).json({ code: 'not_found', message: 'Order not found.' }); } catch (error) { return next(error); } });
router.patch('/orders/:id', requireMobileSession, requireMobilePermission('orders.manage'), async (req, res, next) => { try { const allowed = ['pending', 'processing', 'shipped', 'delivered', 'cancelled']; if (!allowed.includes(req.body?.status)) return res.status(422).json({ code: 'validation_error', message: 'Invalid order status.' }); const order = await Order.findById(req.params.id); if (!order) return res.status(404).json({ code: 'not_found', message: 'Order not found.' }); if (order.marketplace) return res.status(409).json({ code: 'marketplace_order', message: 'This order has seller items. Manage it from Marketplace → Orders in the admin panel.' }); const current = orderStatus(order); const ranks = { pending: 0, processing: 1, shipped: 2, delivered: 3 }; if (req.body.status !== 'cancelled' && current !== 'cancelled' && ranks[req.body.status] < ranks[current]) return res.status(409).json({ code: 'conflict', message: 'Order status can only move forward.' }); order.statusIndex = req.body.status === 'cancelled' ? -1 : req.body.status === 'pending' ? 0 : req.body.status === 'processing' ? Math.max(order.statusIndex, 1) : req.body.status === 'shipped' ? Math.max(order.statusIndex, 6) : Math.max(order.statusIndex, 9); if (current === 'cancelled' && order.statusIndex >= 0) return res.status(409).json({ code: 'conflict', message: 'A cancelled order cannot be opened again.' }); await order.save(); if (order.statusIndex < 0) await walletService.returnForOrder(order); if (order.statusIndex < 0 && current !== 'cancelled' && order.paymentStatus === 'verified' && order.userId && order.total > 0) { const walletRefund = await walletService.refundOrderToWallet({ order, amount: Math.ceil(order.total), reason: 'Order cancelled.', adminId: req.admin._id, by: req.admin.email }); if (walletRefund?.created) void emailEvents.refundCompleted(walletRefund.refund.toObject(), order.toObject()); } return res.json({ data: orderView(order) }); } catch (error) { return next(error); } });

// Product behind a scanned FXH Code. Scanning never changes stock; selling does.
const unitRoute = (work) => async (req, res, next) => {
  const number = Number(req.params.number);
  if (!/^\d{1,10}$/.test(req.params.number) || number < 1 || number > 0xffffffff) return res.status(422).json({ code: 'validation_error', message: 'Enter the number printed on the tag.' });
  try { return res.json({ data: await work(number, req) }); } catch (error) {
    return error instanceof UnitError || error instanceof SaleError ? res.status(error.status).json({ code: error.code, message: error.message }) : next(error);
  }
};
router.get('/units/:number', requireMobileSession, requireMobilePermission('products.read'), unitRoute((number) => findUnit(number)));
router.post('/units/:number/sell', requireMobileSession, requireMobilePermission('manage_inventory'), unitRoute((number, req) => sellUnit(number, req.body || {}, req.admin._id)));

router.post('/devices/register', requireMobileSession, [check('deviceId').isString().isLength({ min: 8, max: 160 }), check('fcmToken').isString().isLength({ min: 20 })], async (req, res) => { if (validationError(req, res)) return; const device = await AdminDevice.findOneAndUpdate({ adminId: req.admin._id, deviceId: req.body.deviceId }, { $set: { fcmToken: req.body.fcmToken, deviceName: String(req.body.deviceName || 'Android device').slice(0, 160), platform: 'android', enabled: true, lastSeenAt: new Date() } }, { upsert: true, new: true, setDefaultsOnInsert: true }); return res.json({ data: { id: String(device._id), enabled: device.enabled } }); });
router.delete('/devices/:deviceId', requireMobileSession, async (req, res) => { await AdminDevice.deleteOne({ adminId: req.admin._id, deviceId: req.params.deviceId }); return res.status(204).send(); });
router.get('/notifications', requireMobileSession, async (req, res) => { const items = await AdminNotification.find({ adminId: req.admin._id }).sort({ createdAt: -1 }).limit(100).lean(); return res.json({ data: items.map((item) => ({ id: String(item._id), type: item.type, title: item.title, body: item.body, orderId: item.orderId ? String(item.orderId) : null, data: item.data, read: Boolean(item.readAt), createdAt: item.createdAt })) }); });
router.post('/notifications/:id/read', requireMobileSession, async (req, res) => { await AdminNotification.updateOne({ _id: req.params.id, adminId: req.admin._id }, { $set: { readAt: new Date() } }); return res.status(204).send(); });

module.exports = router;
