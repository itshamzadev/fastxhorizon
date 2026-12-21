const express = require('express');
const { escapeRegex } = require('../utils/escapeRegex');
const shopSales = require('../services/shopSales');
const crypto = require('crypto');
const mongoose = require('mongoose');
const fs = require('fs');
const path = require('path');
const Product = require('../models/product');
const OfflineSale = require('../models/offlineSale');
const InventoryTransaction = require('../models/inventoryTransaction');
const ArrangementRequest = require('../models/arrangementRequest');
const { calculateArrangementAmounts } = require('../utils/arrangementFinance');
const { requireAdminSession, requireAdminPermission } = require('../middleware/adminAuth');

const router = express.Router();
router.use(requireAdminSession);
const evidenceRoot = path.resolve(process.env.PRIVATE_EVIDENCE_STORAGE_ROOT || path.join(process.cwd(), 'data', 'private-payment-evidence'));
const requestView = item => ({ id: String(item._id), requestNumber: item.requestNumber, product: item.productId, quantity: item.quantity, customer: item.customer, status: item.status, agreedUnitPrice: item.agreedUnitPrice, subtotal: item.subtotal, advanceAmount: item.advanceAmount, remainingAmount: item.remainingAmount, deliveryCharge: item.deliveryCharge, estimatedWindow: item.estimatedWindow, payment: item.payment, statusHistory: item.statusHistory, createdAt: item.createdAt });

router.get('/products', async (req, res) => {
  const search = escapeRegex(String(req.query.search || '').trim().slice(0, 80));
  const filter = search ? { $or: [{ name: { $regex: search, $options: 'i' } }, { sku: { $regex: search, $options: 'i' } }, { brand: { $regex: search, $options: 'i' } }] } : {};
  const products = await Product.find(filter).select('name sku brand stock inventoryMode availabilityStatus price confirmedSupplierCost variants').sort({ updatedAt: -1 }).limit(50).lean();
  return res.json({ data: products });
});

router.get('/summary', requireAdminPermission('manage_inventory'), async (req, res) => {
  const [numeric, physical, lowStock, offlineSales] = await Promise.all([
    Product.countDocuments({ inventoryMode: 'NUMERIC', status: { $ne: 'archived' } }),
    Product.countDocuments({ inventoryMode: 'NUMERIC', stock: { $gt: 0 }, status: { $ne: 'archived' } }),
    Product.countDocuments({ inventoryMode: 'NUMERIC', stock: { $gt: 0, $lte: 2 }, status: { $ne: 'archived' } }),
    OfflineSale.countDocuments({ channel: 'OFFLINE' }),
  ]);
  return res.json({ data: { totalPhysicalProducts: numeric, inStockProducts: physical, soldOutProducts: numeric - physical, lowStockProducts: lowStock, offlineSales } });
});

router.patch('/products/:productId/stock', requireAdminPermission('manage_inventory'), async (req, res) => {
  const { variantId, reason, action } = req.body || {};
  const delta = Number(req.body.quantity);
  if ((action !== 'SOLD_OUT' && (!Number.isInteger(delta) || delta === 0)) || !String(reason || '').trim()) return res.status(400).json({ message: 'A reason and valid adjustment quantity are required.' });
  if (!['ADJUST', 'SOLD_OUT', 'TOGGLE_ARRANGE'].includes(action)) return res.status(400).json({ message: 'Invalid stock action.' });
  const product = await Product.findOne({ _id: req.params.productId, status: { $ne: 'archived' } });
  if (!product) return res.status(404).json({ message: 'Product not found.' });
  if (action === 'TOGGLE_ARRANGE') { product.allowArrangeOnRequest = req.body.enabled === true; await product.save(); return res.json({ data: { allowArrangeOnRequest: product.allowArrangeOnRequest } }); }
  const isVariant = variantId && product.variants.id(variantId);
  if (variantId && !isVariant) return res.status(404).json({ message: 'Variant not found.' });
  if (isVariant && isVariant.inventoryMode !== 'NUMERIC') return res.status(409).json({ message: 'Only numeric variants support physical stock controls.' });
  if (action === 'SOLD_OUT' && !isVariant && product.inventoryMode !== 'NUMERIC') return res.status(409).json({ message: 'Supplier-based products must use their supplier availability state.' });
  const before = isVariant ? Number(isVariant.stock || 0) : Number(product.stock || 0);
  const next = action === 'SOLD_OUT' ? 0 : before + delta;
  if (next < 0) return res.status(409).json({ message: 'Stock cannot become negative.' });
  if (!isVariant && product.inventoryMode !== 'NUMERIC') return res.status(409).json({ message: 'Only numeric inventory supports physical stock adjustments.' });
  if (isVariant) { isVariant.stock = next; isVariant.availabilityStatus = next > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK'; } else { product.stock = next; product.availabilityStatus = next > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK'; }
  await product.save();
  await InventoryTransaction.create({ eventId: `adjust-${crypto.randomUUID()}`, productId: product._id, variantId: isVariant?._id || null, type: 'ADJUSTMENT', quantity: next - before, stockBefore: before, stockAfter: next, referenceId: String(product._id), reason: String(reason).trim().slice(0, 500), actorId: req.admin._id });
  return res.json({ data: { stock: product.stock, variantId: isVariant?._id || null, variantStock: isVariant?.stock, availabilityStatus: isVariant?.availabilityStatus || product.availabilityStatus } });
});

const canManage = requireAdminPermission('manage_inventory');
const superAdminOnly = (req, res, next) => (req.admin.role === 'super_admin' ? next() : res.status(403).json({ code: 'admin_forbidden', message: 'Only a Super Admin can do this.' }));
const answer = (work, status = 200) => async (req, res, next) => {
  try { return res.status(status).json(await work(req)); } catch (error) {
    return error instanceof shopSales.SaleError ? res.status(error.status).json({ code: error.code, message: error.message }) : next(error);
  }
};

router.post('/offline-sales', canManage, async (req, res) => {
  const { productId, variantId, quantity, sellingPrice, discount, saleDate, channel, customer, notes, salesperson, eventId } = req.body || {};
  try {
    const result = await shopSales.recordSale({ productId, variantId, quantity, sellingPrice, discount, saleDate, channel, customer, notes, salesperson, eventId }, req.admin._id);
    const { sale } = result;
    if (result.repeated) return res.json({ data: { id: String(sale._id), idempotent: true, saleNumber: sale.saleNumber } });
    return res.status(201).json({ data: { id: String(sale._id), saleNumber: sale.saleNumber, inventory: { stock: result.stockAfter, availabilityStatus: result.stockAfter > 0 ? 'IN_STOCK' : 'OUT_OF_STOCK' } } });
  } catch (error) {
    if (error instanceof shopSales.SaleError) return res.status(error.status).json({ code: error.code, message: error.message });
    console.error('Offline sale failed:', error.message);
    return res.status(500).json({ message: 'Offline sale could not be recorded; inventory was restored.' });
  }
});
router.get('/shop-sales', canManage, answer((req) => shopSales.listSales(req.query)));
router.patch('/shop-sales/:id/salesperson', superAdminOnly, answer(async (req) => ({ data: await shopSales.assignSalesperson(req.params.id, req.body?.salesperson) })));
router.post('/shop-sales/:id/cancel', superAdminOnly, answer(async (req) => ({ data: await shopSales.cancelSale(req.params.id, req.body?.reason, req.admin._id) })));

// Commission: what each salesperson earned, was given and is still owed.
router.get('/commissions', canManage, answer(async () => ({ data: { people: await shopSales.commissionSummary(), payouts: await shopSales.listPayouts() } })));
router.post('/commissions/payouts', superAdminOnly, answer(async (req) => ({ data: await shopSales.recordPayout(req.body || {}, req.admin._id) }), 201));
router.post('/commissions/payouts/:id/cancel', superAdminOnly, answer(async (req) => ({ data: await shopSales.cancelPayout(req.params.id, req.body?.reason, req.admin._id) })));

router.get('/products/:productId/history', requireAdminPermission('manage_inventory'), async (req, res) => {
  const items = await InventoryTransaction.find({ productId: req.params.productId }).sort({ createdAt: -1 }).limit(100).lean();
  return res.json({ data: items });
});

router.get('/arrangements', async (req, res) => {
  const filter = req.query.status ? { status: String(req.query.status) } : {};
  const items = await ArrangementRequest.find(filter).populate('productId', 'name sku image price brand fabricMaterial stock inventoryMode').sort({ createdAt: -1 }).limit(100).lean();
  return res.json({ data: items.map(requestView) });
});

router.get('/arrangements/:id/evidence/:fileId', requireAdminPermission('manage_inventory'), async (req, res) => {
  const request = await ArrangementRequest.findById(req.params.id).select('+payment.evidenceFiles').lean();
  const file = request?.payment?.evidenceFiles?.find(item => item.fileId === req.params.fileId);
  if (!file) return res.status(404).json({ message: 'Evidence not found.' });
  const target = path.resolve(evidenceRoot, file.storageName);
  if (!target.startsWith(`${evidenceRoot}${path.sep}`)) return res.status(400).json({ message: 'Invalid evidence path.' });
  try { await fs.promises.access(target, fs.constants.R_OK); } catch { return res.status(404).json({ message: 'Evidence file is unavailable.' }); }
  res.setHeader('Content-Type', file.mimeType);
  res.setHeader('Content-Disposition', 'attachment; filename="payment-evidence"');
  return res.sendFile(target);
});

router.patch('/arrangements/:id', requireAdminPermission('manage_inventory'), async (req, res) => {
  const request = await ArrangementRequest.findById(req.params.id);
  if (!request) return res.status(404).json({ message: 'Arrangement request not found.' });
  const nextStatus = String(req.body.status || '');
  if (!ArrangementRequest.STATUSES.includes(nextStatus)) return res.status(400).json({ message: 'Invalid arrangement status.' });
  const allowed = { PENDING_REVIEW: ['AVAILABLE_CONFIRMED', 'UNAVAILABLE', 'CANCELLED'], AVAILABLE_CONFIRMED: ['ADVANCE_PENDING', 'UNAVAILABLE', 'CANCELLED'], ADVANCE_PENDING: ['ADVANCE_SUBMITTED', 'CANCELLED'], ADVANCE_SUBMITTED: ['ADVANCE_VERIFIED', 'CANCELLED'], ADVANCE_VERIFIED: ['SOURCING', 'CANCELLED'], SOURCING: ['READY_TO_DISPATCH', 'UNAVAILABLE', 'CANCELLED'], READY_TO_DISPATCH: ['SHIPPED'], SHIPPED: ['DELIVERED'], REFUND_PENDING: ['REFUNDED'] };
  if (!(allowed[request.status] || []).includes(nextStatus)) return res.status(409).json({ message: `Cannot move ${request.status} to ${nextStatus}.` });
  if (nextStatus === 'ADVANCE_VERIFIED' && req.body.paymentVerified !== true) return res.status(400).json({ message: 'Explicit payment verification is required.' });
  if (['AVAILABLE_CONFIRMED', 'ADVANCE_PENDING'].includes(nextStatus)) {
    const unitPrice = Number(req.body.agreedUnitPrice);
    if (!Number.isFinite(unitPrice) || unitPrice <= 0) return res.status(400).json({ message: 'Confirmed selling price is required.' });
    const amounts = calculateArrangementAmounts(unitPrice, request.quantity);
    request.agreedUnitPrice = Math.round(unitPrice * 100) / 100;
    request.subtotal = amounts.subtotal;
    request.advanceAmount = amounts.advanceAmount;
    request.remainingAmount = amounts.remainingAmount;
    request.estimatedWindow = String(req.body.estimatedWindow || '').slice(0, 160);
  }
  request.status = nextStatus;
  if (nextStatus === 'ADVANCE_VERIFIED') {
    if (!['PENDING_VERIFICATION', 'PAYMENT_SUBMITTED'].includes(request.payment?.state)) return res.status(409).json({ message: 'No pending advance evidence is available.' });
    request.payment.state = 'ADVANCE_VERIFIED';
    request.advancePaid = request.advanceAmount;
    request.payment.verifiedAt = new Date();
    request.payment.verifiedBy = req.admin._id;
  }
  request.adminNotes = String(req.body.adminNotes || request.adminNotes || '').slice(0, 1000);
  request.statusHistory.push({ status: nextStatus, note: String(req.body.note || '').slice(0, 500), changedBy: req.admin._id });
  await request.save();
  return res.json({ data: requestView(request.toObject()) });
});

module.exports = router;
