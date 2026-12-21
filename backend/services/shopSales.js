/**
 * Sales made in person, from the admin panel or by scanning a tag in the app,
 * and the commission of the salesperson who arranged them.
 *
 * What a salesperson is owed is never stored: it is the commission of the
 * sales that still stand minus the payouts that still stand. Cancelling a sale
 * therefore takes its commission back by itself.
 */
const crypto = require('crypto');
const mongoose = require('mongoose');
const Product = require('../models/product');
const ProductUnit = require('../models/productUnit');
const OfflineSale = require('../models/offlineSale');
const InventoryTransaction = require('../models/inventoryTransaction');
const CommissionPayout = require('../models/commissionPayout');
const stockReservation = require('./stockReservation');

const COMMISSION_PERCENT = 5;
const SALESPEOPLE = [{ id: 'asmat', name: 'Asmat' }, { id: 'abdul-rehman', name: 'Abdul Rehman' }];
const PAYMENT_METHODS = ['Cash', 'UBL', 'JazzCash', 'Other'];

class SaleError extends Error {
  constructor(status, message, code = 'sale_refused') { super(message); this.status = status; this.code = code; }
}

const text = (value, length) => String(value ?? '').trim().slice(0, length);
const nameOf = (id) => SALESPEOPLE.find((person) => person.id === id)?.name || '';
const commissionOn = (amount) => Math.round((amount * COMMISSION_PERCENT) / 100);
const amountOf = (sale) => sale.amount ?? Math.max(0, sale.sellingPrice * sale.quantity - (sale.discount || 0));

function salespersonId(value) {
  const id = text(value, 40);
  if (id && !nameOf(id)) throw new SaleError(400, 'Choose a salesperson from the list.');
  return id;
}

function saleView(sale) {
  return {
    id: String(sale._id),
    saleNumber: sale.saleNumber,
    soldAt: sale.saleDate,
    quantity: sale.quantity,
    listPrice: sale.listPrice ?? null,
    price: sale.sellingPrice,
    amount: amountOf(sale),
    customer: { name: sale.customer?.name || '', phone: sale.customer?.phone || '', paymentMethod: sale.customer?.paymentMethod || '' },
    notes: sale.notes || '',
    unitNumber: sale.unitNumber ?? null,
    salesperson: sale.salesperson ? { id: sale.salesperson, name: nameOf(sale.salesperson) } : null,
    commission: sale.commission || 0,
    cancelledAt: sale.cancelledAt || null,
    cancelReason: sale.cancelReason || '',
  };
}

/**
 * Takes the stock and records the sale. Repeating the same `eventId` returns
 * the first sale. With `unitNumber` that one piece becomes SOLD.
 */
async function recordSale({ productId, variantId, quantity, sellingPrice, discount, saleDate, channel, customer, notes, salesperson, eventId, unitNumber = null }, adminId) {
  const qty = Number(quantity);
  const price = Number(sellingPrice);
  const off = Number(discount) || 0;
  if (!productId || !Number.isInteger(qty) || qty < 1 || sellingPrice === '' || sellingPrice == null || !Number.isFinite(price) || price < 0) throw new SaleError(400, 'Product, whole quantity and selling price are required.');
  if (off < 0 || off > price * qty) throw new SaleError(400, 'The discount cannot be more than the price.');
  if (!mongoose.isValidObjectId(productId) || (variantId && !mongoose.isValidObjectId(variantId))) throw new SaleError(400, 'Choose a product from the list.');
  const person = salespersonId(salesperson);
  const date = saleDate ? new Date(saleDate) : new Date();
  if (Number.isNaN(date.getTime())) throw new SaleError(400, 'The sale date is not valid.');

  const inventoryEventId = text(eventId, 120) || `offline-${crypto.randomUUID()}`;
  const repeated = async () => {
    const existing = await OfflineSale.findOne({ inventoryEventId }).lean();
    return existing && { sale: existing, repeated: true };
  };
  const earlier = await repeated();
  if (earlier) return earlier;

  const product = await Product.findOne({ _id: productId, status: { $ne: 'archived' } }).select('inventoryMode availabilityStatus price variants').lean();
  if (!product) throw new SaleError(404, 'Product not found.');
  const options = stockReservation.enabledVariants(product);
  const option = variantId ? options.find((variant) => String(variant._id) === String(variantId)) : null;
  if (variantId && !option) throw new SaleError(404, 'Variant not found.');
  // Without the option the website would keep selling a colour that is gone.
  if (options.length > 1 && !variantId) throw new SaleError(400, 'Choose which option (colour or size) was sold.');
  if (stockReservation.isUntracked(product)) throw new SaleError(409, 'This product is made to order and has no counted stock.');

  // The piece first: of two phones selling the same tag only one gets past here.
  let previousStatus = null;
  if (unitNumber !== null) {
    const unit = await ProductUnit.findOneAndUpdate({ _id: unitNumber, status: { $in: ['AVAILABLE', 'RETURNED'] } }, { $set: { status: 'SOLD' } }).lean();
    if (!unit) {
      const same = await repeated();
      if (same) return same;
      throw new SaleError(409, 'This piece is already sold or not available.', 'unit_not_available');
    }
    previousStatus = unit.status;
  }
  const freeUnit = () => (previousStatus ? ProductUnit.updateOne({ _id: unitNumber }, { $set: { status: previousStatus } }) : null);

  let taken = null;
  let transaction = null;
  try {
    taken = await stockReservation.reserveLine({ productId, variantId, quantity: qty }, { anyStatus: true });
    if (!taken) throw new SaleError(409, 'There is not enough stock. It may have been sold on the website.', 'insufficient_stock');
    const updatedVariant = taken.variantTracked ? taken.product.variants.find((item) => String(item._id) === String(variantId)) : null;
    const stockAfter = Number((updatedVariant || taken.product).stock);
    const amount = price * qty - off;
    transaction = await InventoryTransaction.create({
      eventId: inventoryEventId, productId, variantId: variantId || null, type: 'OFFLINE_SALE', quantity: -qty, stockBefore: stockAfter + qty, stockAfter,
      referenceId: inventoryEventId, reason: 'Offline sale recorded by administrator', metadata: { sellingPrice: price, discount: off, channel: channel || 'OFFLINE', unitNumber }, actorId: adminId,
    });
    const sale = await OfflineSale.create({
      saleNumber: `FXH-OFF-${Date.now()}-${crypto.randomInt(1000).toString().padStart(3, '0')}`,
      productId, variantId: variantId || null, variantTracked: taken.variantTracked, unitNumber,
      quantity: qty, listPrice: (option || product).price, sellingPrice: price, discount: off, amount, saleDate: date,
      channel: ['OFFLINE', 'WEBSITE', 'OTHER'].includes(channel) ? channel : 'OFFLINE',
      customer: { name: text(customer?.name, 120), phone: text(customer?.phone, 40), paymentMethod: text(customer?.paymentMethod, 40) },
      notes: text(notes, 1000), salesperson: person, commission: person ? commissionOn(amount) : 0,
      recordedBy: adminId, inventoryEventId,
    });
    return { sale: sale.toObject(), repeated: false, stockAfter };
  } catch (error) {
    if (transaction) await InventoryTransaction.deleteOne({ _id: transaction._id }).catch(() => {});
    if (taken) await stockReservation.releaseLine({ productId, variantId, quantity: qty, variantTracked: taken.variantTracked }).catch(() => {});
    // The same request twice at once: the other one holds the sale, this one gives its stock back.
    const same = error?.code === 11000 ? await repeated() : null;
    if (same) return same;
    await freeUnit();
    if (error?.code === 11000) throw new SaleError(409, 'This sale is already being saved. Check the list before trying again.');
    throw error;
  }
}

/** Undo a mistake or take a piece back: stock, piece and commission return. */
async function cancelSale(id, reason, adminId) {
  const why = text(reason, 300);
  if (!why) throw new SaleError(400, 'Write why the sale is cancelled.');
  const sale = mongoose.isValidObjectId(id) ? await OfflineSale.findOneAndUpdate({ _id: id, cancelledAt: null }, { $set: { cancelledAt: new Date(), cancelledBy: adminId, cancelReason: why } }, { new: true }).lean() : null;
  if (!sale) throw new SaleError(409, 'This sale does not exist or is already cancelled.');
  const before = await Product.findById(sale.productId).select('stock variants').lean();
  // Sales recorded before `variantTracked` existed: decide by the product's options.
  const variantTracked = sale.variantTracked ?? Boolean(stockReservation.stockVariant(before, sale.variantId));
  await stockReservation.releaseLine({ productId: sale.productId, variantId: sale.variantId, quantity: sale.quantity, variantTracked });
  if (sale.unitNumber) await ProductUnit.updateOne({ _id: sale.unitNumber, status: 'SOLD' }, { $set: { status: 'AVAILABLE' } });
  const after = await Product.findById(sale.productId).select('stock variants').lean();
  if (after) {
    const stock = Number((variantTracked && after.variants.find((item) => String(item._id) === String(sale.variantId))?.stock) ?? after.stock) || 0;
    await InventoryTransaction.create({
      eventId: `cancel-${sale._id}`, productId: sale.productId, variantId: sale.variantId, type: 'ADJUSTMENT', quantity: sale.quantity,
      stockBefore: Math.max(0, stock - sale.quantity), stockAfter: stock, referenceId: sale.saleNumber, reason: `Sale cancelled: ${why}`, actorId: adminId,
    });
  }
  return saleView(sale);
}

/** Set or change who arranged a sale after it was recorded. */
async function assignSalesperson(id, salesperson) {
  const person = salespersonId(salesperson);
  const sale = mongoose.isValidObjectId(id) ? await OfflineSale.findOne({ _id: id, cancelledAt: null }) : null;
  if (!sale) throw new SaleError(404, 'This sale does not exist or is cancelled.');
  sale.salesperson = person;
  sale.commission = person ? commissionOn(amountOf(sale)) : 0;
  await sale.save();
  return saleView(sale.toObject());
}

async function listSales({ page = 1, pageSize = 25, salesperson = '' } = {}) {
  const size = Math.min(100, Math.max(1, Number(pageSize) || 25));
  const current = Math.max(1, Math.floor(Number(page)) || 1);
  const filter = nameOf(salesperson) ? { salesperson } : {};
  const [rows, total] = await Promise.all([
    OfflineSale.find(filter).sort({ createdAt: -1 }).skip((current - 1) * size).limit(size).populate('productId', 'name sku variants').lean(),
    OfflineSale.countDocuments(filter),
  ]);
  return {
    data: rows.map((sale) => {
      const variant = sale.productId?.variants?.find((item) => String(item._id) === String(sale.variantId));
      return { ...saleView(sale), product: { name: sale.productId?.name || 'Deleted product', sku: variant?.sku || sale.productId?.sku || '' } };
    }),
    meta: { page: current, pageSize: size, total, totalPages: Math.ceil(total / size) },
  };
}

async function commissionSummary() {
  const [sales, payouts] = await Promise.all([
    OfflineSale.aggregate([{ $match: { cancelledAt: null, salesperson: { $nin: ['', null] } } }, { $group: { _id: '$salesperson', count: { $sum: 1 }, earned: { $sum: '$commission' }, sold: { $sum: '$amount' } } }]),
    CommissionPayout.aggregate([{ $match: { cancelledAt: null } }, { $group: { _id: '$salesperson', paid: { $sum: '$amount' } } }]),
  ]);
  return SALESPEOPLE.map((person) => {
    const { count = 0, earned = 0, sold = 0 } = sales.find((row) => row._id === person.id) || {};
    const { paid = 0 } = payouts.find((row) => row._id === person.id) || {};
    return { ...person, percent: COMMISSION_PERCENT, sales: count, sold, earned, paid, balance: earned - paid };
  });
}

const payoutView = (row) => ({ id: String(row._id), salesperson: { id: row.salesperson, name: nameOf(row.salesperson) }, amount: row.amount, method: row.method, note: row.note, paidAt: row.createdAt, cancelledAt: row.cancelledAt, cancelReason: row.cancelReason });
const listPayouts = async () => (await CommissionPayout.find().sort({ createdAt: -1 }).limit(100).lean()).map(payoutView);

async function recordPayout({ salesperson, amount, method, note, eventId }, adminId) {
  const person = salespersonId(salesperson);
  const value = Number(amount);
  const id = text(eventId, 120);
  if (!person) throw new SaleError(400, 'Choose a salesperson.');
  if (!Number.isInteger(value) || value < 1) throw new SaleError(400, 'Enter the amount in whole rupees.');
  if (!id) throw new SaleError(400, 'The request id is missing. Reload the page.');
  const existing = await CommissionPayout.findOne({ eventId: id }).lean();
  if (existing) return payoutView(existing);
  const balance = async () => (await commissionSummary()).find((row) => row.id === person).balance;
  const refuse = (owed) => new SaleError(409, `Only Rs ${Math.max(0, owed)} is owed to ${nameOf(person)}.`, 'payout_too_high');
  const owed = await balance();
  if (value > owed) throw refuse(owed);
  let payout;
  try {
    payout = await CommissionPayout.create({ eventId: id, salesperson: person, amount: value, method: text(method, 60), note: text(note, 300), recordedBy: adminId });
  } catch (error) {
    if (error.code === 11000) return payoutView(await CommissionPayout.findOne({ eventId: id }).lean());
    throw error;
  }
  const left = await balance();
  if (left < 0) { // another payout was saved at the same moment
    await CommissionPayout.deleteOne({ _id: payout._id });
    throw refuse(left + value);
  }
  return payoutView(payout.toObject());
}

async function cancelPayout(id, reason, adminId) {
  const why = text(reason, 300);
  if (!why) throw new SaleError(400, 'Write why the payment is cancelled.');
  const row = mongoose.isValidObjectId(id) ? await CommissionPayout.findOneAndUpdate({ _id: id, cancelledAt: null }, { $set: { cancelledAt: new Date(), cancelledBy: adminId, cancelReason: why } }, { new: true }).lean() : null;
  if (!row) throw new SaleError(409, 'This payment does not exist or is already cancelled.');
  return payoutView(row);
}

module.exports = { COMMISSION_PERCENT, PAYMENT_METHODS, SALESPEOPLE, SaleError, assignSalesperson, cancelPayout, cancelSale, commissionSummary, listPayouts, listSales, recordPayout, recordSale, saleView };
