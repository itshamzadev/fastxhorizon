const express = require('express');
const mongoose = require('mongoose');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const multer = require('multer');
const Product = require('../models/product');
const ArrangementRequest = require('../models/arrangementRequest');
const { calculateArrangementAmounts } = require('../utils/arrangementFinance');
const auth = require('../middleware/auth');
const { enqueueAdminNotification } = require('../services/adminNotifications');
const { stageForStatus, OPEN_STATUSES } = require('../utils/productRequestStages');

const router = express.Router();
const clean = (value, max = 300) => String(value || '').trim().slice(0, max);
const nextNumber = () => `FXH-ARR-${Date.now()}-${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`;
const token = () => require('crypto').randomBytes(24).toString('hex');
const evidenceRoot = path.resolve(process.env.PRIVATE_EVIDENCE_STORAGE_ROOT || path.join(process.cwd(), 'data', 'private-payment-evidence'));
const evidenceMaxBytes = Math.max(1, Number(process.env.PRIVATE_EVIDENCE_MAX_BYTES || 5 * 1024 * 1024));
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: evidenceMaxBytes, files: 1 }, fileFilter: (req, file, callback) => callback(null, ['image/png', 'image/jpeg', 'image/webp', 'application/pdf'].includes(file.mimetype)) });
const detectFile = buffer => {
  if (buffer.length >= 8 && buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return 'image/png';
  if (buffer.length >= 3 && buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return 'image/jpeg';
  if (buffer.length >= 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buffer.length >= 5 && buffer.subarray(0, 5).toString() === '%PDF-') return 'application/pdf';
  return null;
};
const safeFileName = mime => ({ 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'application/pdf': '.pdf' }[mime]);
const validEmail = value => !value || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value));
const requestRate = new Map();
const phoneRate = new Map();
const IP_LIMIT = { max: 5, windowMs: 10 * 60 * 1000 };
const PHONE_LIMIT = { max: 3, windowMs: 60 * 60 * 1000 };
const DUPLICATE_WINDOW_MS = 7 * 24 * 60 * 60 * 1000;

// Plain-text sanitisation: strip control characters and angle brackets,
// collapse whitespace. Output is always rendered as text, never as HTML.
const sanitize = (value, max) => String(value ?? '').replace(/[\u0000-\u0008\u000B-\u001F\u007F<>]/g, '').replace(/[ \t]+/g, ' ').trim().slice(0, max);
const phoneDigits = value => String(value || '').replace(/\D/g, '');
const validPhone = value => /^[+\d][\d\s()-]{8,19}$/.test(String(value || '').trim()) && phoneDigits(value).length >= 10 && phoneDigits(value).length <= 15;
const validName = value => value.length >= 2 && value.length <= 120 && /\p{L}/u.test(value);

function hitLimit(map, key, { max, windowMs }) {
  const now = Date.now();
  const recent = (map.get(key) || []).filter(time => now - time < windowMs);
  if (recent.length >= max) { map.set(key, recent); return true; }
  recent.push(now); map.set(key, recent);
  if (map.size > 5000) for (const [k, times] of map) if (!times.some(time => now - time < windowMs)) map.delete(k);
  return false;
}

// Optional customer session: a valid token links the request to the account
// (so it appears under "My product requests"); an invalid one is ignored.
function optionalCustomer(req) {
  const tokenValue = req.header('x-auth-token');
  if (!tokenValue || !process.env.JWT_SECRET) return null;
  try { return require('jsonwebtoken').verify(tokenValue, process.env.JWT_SECRET)?.user || null; } catch { return null; }
}

function variantLabelOf(variant) {
  if (!variant) return '';
  const options = variant.options && typeof variant.options === 'object' ? Object.entries(variant.options).filter(([, value]) => value) : [];
  // Only real options (colour/size…) are a label; the SKU is stored separately.
  return options.map(([key, value]) => `${key.charAt(0).toUpperCase()}${key.slice(1)}: ${value}`).join(' / ');
}

router.post('/', async (req, res) => {
  try {
    // Out-of-stock product requests are switched off unless explicitly enabled.
    if (process.env.PRODUCT_REQUESTS_ENABLED !== 'true') return res.status(403).json({ code: 'product_requests_disabled', message: 'Product requests are not available. Out-of-stock products cannot be requested.' });
    if (hitLimit(requestRate, String(req.ip || 'unknown'), IP_LIMIT)) return res.status(429).json({ message: 'Too many requests. Please try again later.' });
    const { productId, variantId, quantity, customer, notes, source } = req.body || {};
    if (!mongoose.isValidObjectId(productId)) return res.status(400).json({ message: 'A valid product is required.' });
    const qty = Number(quantity);
    if (!Number.isInteger(qty) || qty < 1 || qty > 20) return res.status(400).json({ message: 'Quantity must be a whole number from 1 to 20.' });
    const customerData = customer || {};
    const name = sanitize(customerData.name, 120);
    const phone = sanitize(customerData.phone, 40);
    const email = sanitize(customerData.email, 160).toLowerCase();
    const city = sanitize(customerData.city, 100);
    const address = sanitize(customerData.address, 300);
    const noteText = sanitize(notes ?? customerData.notes, 500);
    if (!validName(name)) return res.status(400).json({ message: 'Please enter your name.', field: 'name' });
    if (!validPhone(phone)) return res.status(400).json({ message: 'Please enter a valid contact number (10–15 digits).', field: 'phone' });
    if (!validEmail(email)) return res.status(400).json({ message: 'Please enter a valid email address or leave it empty.', field: 'email' });
    const product = await Product.findById(productId).lean();
    if (!product || product.status !== 'active' || product.merchantHidden === true || (product.approvalStatus && product.approvalStatus !== 'published')) return res.status(404).json({ message: 'Product not found.' });
    const variant = mongoose.isValidObjectId(variantId) ? (product.variants || []).find(item => String(item._id) === String(variantId)) : null;
    if (variantId && !variant) return res.status(404).json({ message: 'Selected variant was not found.' });
    const inventory = variant || product;
    const supplierAvailable = inventory.inventoryMode === 'SUPPLIER_BASED' && inventory.availabilityStatus === 'AVAILABLE_TO_ORDER';
    // Checkout enforces product-level stock, so a numeric product with no
    // product stock is unavailable even if a variant record still shows stock.
    const productNumeric = (product.inventoryMode || 'NUMERIC') === 'NUMERIC';
    const numericUnavailable = ((inventory.inventoryMode || 'NUMERIC') === 'NUMERIC' && Number(inventory.stock) <= 0) || (productNumeric && Number(product.stock) <= 0 && !supplierAvailable);
    const availabilityUnavailable = inventory.availabilityStatus === 'OUT_OF_STOCK' && inventory.inventoryMode !== 'NUMERIC';
    // Every out-of-stock product (or supplier-arranged item) can be requested; in-stock items use the normal checkout.
    if (!(numericUnavailable || availabilityUnavailable || supplierAvailable)) return res.status(409).json({ message: 'This product is in stock. Please add it to your cart instead.' });
    if (hitLimit(phoneRate, phoneDigits(phone), PHONE_LIMIT)) return res.status(429).json({ message: 'Too many requests for this contact number. Please try again later.' });
    const dedupeKey = `${phoneDigits(phone)}:${productId}:${variant ? String(variant._id) : '-'}`;
    const duplicate = await ArrangementRequest.findOne({ dedupeKey, status: { $in: OPEN_STATUSES }, createdAt: { $gte: new Date(Date.now() - DUPLICATE_WINDOW_MS) } }).select('requestNumber status').lean();
    if (duplicate) {
      // No tracking token is returned here: knowing a phone number must not grant access to someone else's request.
      return res.status(200).json({ data: { duplicate: true, requestNumber: duplicate.requestNumber, status: duplicate.status, stage: stageForStatus(duplicate.status) }, message: 'You already have an open request for this product. Our team will contact you about it.' });
    }
    const account = optionalCustomer(req);
    const image = variant?.images?.[0] || product.images?.[0] || product.image || '';
    const unitPrice = Number(variant?.price ?? product.price);
    const amounts = Number.isFinite(unitPrice) && unitPrice > 0 ? calculateArrangementAmounts(unitPrice, qty) : null;
    const request = await ArrangementRequest.create({
      requestNumber: nextNumber(), trackingToken: token(), productId, variantId: variant ? variant._id : null, quantity: qty,
      customerId: mongoose.isValidObjectId(account?.id) ? account.id : null,
      customer: { name, phone, email, city, address, notes: noteText },
      dedupeKey,
      source: ['product_page', 'request_page'].includes(source) ? source : 'request_page',
      productSnapshot: { name: product.name, image, variantLabel: variantLabelOf(variant), sku: variant?.sku || product.sku || '', ...(variant?.options ? { options: variant.options } : {}) },
      ...(amounts ? { agreedUnitPrice: unitPrice, subtotal: amounts.subtotal, advanceAmount: amounts.advanceAmount, remainingAmount: amounts.remainingAmount } : {}),
      statusHistory: [{ status: 'PENDING_REVIEW', note: 'Product request received.' }],
    });
    void enqueueAdminNotification({
      type: 'product_request',
      title: 'New product request',
      body: `${request.requestNumber}: ${String(product.name).slice(0, 120)} × ${qty}`.slice(0, 240),
      data: { requestId: String(request._id), requestNumber: request.requestNumber, productId: String(product._id) },
      dedupeKey: `product-request:${request.requestNumber}:created`,
    }).catch(error => console.error('Product request notification enqueue failed:', error.message));
    return res.status(201).json({ data: { id: String(request._id), requestNumber: request.requestNumber, trackingToken: request.trackingToken, status: request.status, stage: stageForStatus(request.status) } });
  } catch (error) {
    return res.status(500).json({ message: 'Unable to submit your request right now. Please try again.' });
  }
});

router.get('/mine', auth, async (req, res) => {
  const customerId = req.user?._id || req.user?.id;
  const items = await ArrangementRequest.find({ customerId }).sort({ createdAt: -1 }).limit(100).lean();
  return res.json({ data: items.map(item => ({ requestNumber: item.requestNumber, product: item.productSnapshot, quantity: item.quantity, status: item.status, stage: stageForStatus(item.status), subtotal: item.subtotal, advanceAmount: item.advanceAmount, advancePaid: item.advancePaid, remainingAmount: item.remainingAmount, paymentState: item.payment?.state || 'NOT_REQUIRED', expectedDeliveryDate: item.expectedDeliveryDate, createdAt: item.createdAt })) });
});

router.get('/:requestNumber', async (req, res) => {
  const trackingToken = clean(req.query.token, 100);
  if (!trackingToken) return res.status(401).json({ message: 'A private tracking link is required.' });
  const request = await ArrangementRequest.findOne({ requestNumber: clean(req.params.requestNumber, 80), trackingToken }).select('+trackingToken').populate('productId', 'name image images price brand fabricMaterial').lean();
  if (!request) return res.status(404).json({ message: 'Arrangement request not found.' });
  return res.json({ data: { requestNumber: request.requestNumber, product: request.productId || request.productSnapshot, productSnapshot: request.productSnapshot, customer: request.customer, quantity: request.quantity, status: request.status, stage: stageForStatus(request.status), agreedUnitPrice: request.agreedUnitPrice, subtotal: request.subtotal, advanceAmount: request.advanceAmount, advancePaid: request.advancePaid, remainingAmount: request.remainingAmount, deliveryCharge: request.deliveryCharge, estimatedWindow: request.estimatedWindow, expectedDeliveryDate: request.expectedDeliveryDate, paymentState: request.payment?.state || 'NOT_REQUIRED', paymentReference: request.payment?.reference || '', statusHistory: request.statusHistory } });
});

router.post('/:requestNumber/advance/evidence', (req, res, next) => upload.single('evidence')(req, res, error => {
  if (error) return res.status(error.code === 'LIMIT_FILE_SIZE' ? 413 : 400).json({ message: 'Only one PNG, JPEG, WebP or PDF evidence file up to the configured limit is accepted.' });
  return next();
}), async (req, res) => {
  const trackingToken = clean(req.body?.trackingToken, 100);
  const request = await ArrangementRequest.findOne({ requestNumber: clean(req.params.requestNumber, 80), trackingToken }).select('+payment.evidenceFiles');
  if (!request) return res.status(404).json({ message: 'Arrangement request not found.' });
  if (!['ADVANCE_PENDING', 'AVAILABLE_AWAITING_ADVANCE'].includes(request.status) || !request.advanceAmount) return res.status(409).json({ message: 'Advance payment is not currently requested.' });
  const reference = clean(req.body?.reference, 100);
  if (!reference || !req.file) return res.status(400).json({ message: 'Payment reference and a secure evidence file are required.' });
  if (['PENDING_VERIFICATION', 'PAYMENT_SUBMITTED', 'VERIFIED', 'ADVANCE_VERIFIED'].includes(request.payment?.state)) return res.status(409).json({ message: 'A payment submission already exists for this request.' });
  const actualMime = detectFile(req.file.buffer);
  if (!actualMime || actualMime !== req.file.mimetype) return res.status(400).json({ message: 'The file content does not match its declared type.' });
  const fileId = crypto.randomUUID();
  const storageName = `${fileId}${safeFileName(actualMime)}`;
  const target = path.join(evidenceRoot, storageName);
  try {
    await fs.promises.mkdir(evidenceRoot, { recursive: true, mode: 0o700 });
    await fs.promises.writeFile(target, req.file.buffer, { flag: 'wx', mode: 0o600 });
    request.payment = { reference, state: 'PAYMENT_SUBMITTED', submittedAt: new Date() };
    request.payment.evidenceFiles = [{ fileId, originalName: path.basename(req.file.originalname).slice(0, 160), mimeType: actualMime, size: req.file.size, storageName }];
    request.status = 'ADVANCE_SUBMITTED';
    request.statusHistory.push({ status: 'ADVANCE_SUBMITTED', note: 'Secure advance payment evidence uploaded; pending administrator verification.' });
    await request.save();
  } catch (error) {
    await fs.promises.rm(target, { force: true }).catch(() => {});
    return res.status(500).json({ message: 'Payment evidence could not be stored securely.' });
  }
  return res.status(201).json({ data: { requestNumber: request.requestNumber, status: request.status, paymentState: request.payment.state, fileId } });
});

router.post('/:requestNumber/advance', async (req, res) => res.status(400).json({ message: 'Secure evidence upload is required. Use the multipart evidence endpoint.' }));

router.get('/:requestNumber/evidence/:fileId', async (req, res) => {
  const trackingToken = clean(req.query.token, 100);
  const request = await ArrangementRequest.findOne({ requestNumber: clean(req.params.requestNumber, 80), trackingToken }).select('+trackingToken +payment.evidenceFiles').lean();
  const file = request?.payment?.evidenceFiles?.find(item => item.fileId === req.params.fileId);
  if (!file) return res.status(404).json({ message: 'Evidence not found.' });
  const target = path.resolve(evidenceRoot, file.storageName);
  if (!target.startsWith(`${evidenceRoot}${path.sep}`)) return res.status(400).json({ message: 'Invalid evidence path.' });
  try { await fs.promises.access(target, fs.constants.R_OK); } catch { return res.status(404).json({ message: 'Evidence file is unavailable.' }); }
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', 'attachment; filename="payment-evidence"');
  return res.sendFile(target);
});

module.exports = router;
