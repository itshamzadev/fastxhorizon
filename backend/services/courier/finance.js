/**
 * COD reconciliation from M&P's own reports.
 *
 * - Payment_Report rows (PaymentID, net payable, instrument) are stored as
 *   received. The report has no CN column; a shipment is linked to a
 *   payment only through the PaymentID that M&P's bulk tracking reports
 *   for that CN.
 * - QSR rows (per CN, with RRStatus) are shown next to our shipments.
 * - Nothing here marks a parcel as settled because it was delivered.
 */
const CourierPayment = require('../../models/courierPayment');
const Shipment = require('../../models/shipment');
const client = require('./mnp/client');
const { CourierError } = require('./settings');
const { parseMnpDate } = require('./statuses');

const DAY_MS = 24 * 60 * 60 * 1000;

function parseDay(value, field) {
  const text = String(value || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) throw new CourierError(400, 'validation_error', 'Use dates in YYYY-MM-DD format.', { [field]: 'Use YYYY-MM-DD.' });
  const date = new Date(`${text}T00:00:00Z`);
  if (Number.isNaN(date.getTime())) throw new CourierError(400, 'validation_error', 'Invalid date.', { [field]: 'Invalid date.' });
  return date;
}

/** Fetches the Payment Report (any range up to 186 days, in ≤31-day calls) and stores its rows. */
async function importPaymentReport(from, to) {
  const start = parseDay(from, 'from');
  const end = parseDay(to, 'to');
  if (end < start) throw new CourierError(400, 'validation_error', 'The end date must be after the start date.');
  if (end - start > 186 * DAY_MS) throw new CourierError(400, 'validation_error', 'Choose at most six months at a time.');
  if (end > new Date(Date.now() + DAY_MS)) throw new CourierError(400, 'validation_error', 'The end date cannot be in the future.');
  let header = {};
  const rows = [];
  for (let cursor = start; cursor <= end; cursor = new Date(cursor.getTime() + 31 * DAY_MS)) {
    const windowEnd = new Date(Math.min(end.getTime(), cursor.getTime() + 30 * DAY_MS));
    const report = await client.paymentReport(cursor.toISOString().slice(0, 10), windowEnd.toISOString().slice(0, 10));
    if (report.header?.accountNo) header = report.header;
    rows.push(...report.rows);
  }
  const now = new Date();
  const ops = rows.map((row) => {
    const rowKey = [row.paymentId, row.serialNo, row.instrumentNumber].join('|');
    return { updateOne: { filter: { provider: 'mnp', rowKey }, update: { $set: { paymentId: row.paymentId, serialNo: row.serialNo, paidOn: parseMnpDate(row.paidOn), rrAmount: row.rrAmount, invoiceAmount: row.invoiceAmount, netPayable: row.netPayable, instrumentMode: row.instrumentMode.slice(0, 40), instrumentNumber: row.instrumentNumber.slice(0, 60), fetchedAt: now } }, upsert: true } };
  });
  if (ops.length) await CourierPayment.bulkWrite(ops, { ordered: false });
  const paymentIds = [...new Set(rows.map((row) => row.paymentId))];
  const matched = paymentIds.length ? await Shipment.updateMany({ 'settlement.paymentId': { $in: paymentIds }, 'settlement.reportMatched': { $ne: true } }, { $set: { 'settlement.reportMatched': true } }) : { modifiedCount: 0 };
  return {
    // Bank name / account title are intentionally not returned.
    header: { zoneName: header.zoneName || '', branchName: header.branchName || '', accountNo: header.accountNo || '' },
    rowCount: rows.length,
    payments: paymentIds.length,
    shipmentsMatched: matched.modifiedCount || 0,
  };
}

async function listPayments({ from, to, page = 1, limit = 50 } = {}) {
  const filter = { provider: 'mnp' };
  if (from || to) {
    filter.paidOn = {};
    if (from) filter.paidOn.$gte = parseDay(from, 'from');
    if (to) filter.paidOn.$lt = new Date(parseDay(to, 'to').getTime() + DAY_MS);
  }
  const size = Math.min(100, Math.max(1, Number(limit) || 50));
  const current = Math.max(1, Number(page) || 1);
  const [items, total, sums] = await Promise.all([
    CourierPayment.find(filter).sort({ paidOn: -1, paymentId: -1 }).skip((current - 1) * size).limit(size).lean(),
    CourierPayment.countDocuments(filter),
    CourierPayment.aggregate([{ $match: filter }, { $group: { _id: null, rrAmount: { $sum: '$rrAmount' }, invoiceAmount: { $sum: '$invoiceAmount' }, netPayable: { $sum: '$netPayable' } } }]),
  ]);
  const ids = items.map((item) => item.paymentId);
  const linked = ids.length ? await Shipment.aggregate([{ $match: { 'settlement.paymentId': { $in: ids } } }, { $group: { _id: '$settlement.paymentId', count: { $sum: 1 }, amount: { $sum: '$settlement.amountPaid' } } }]) : [];
  const byId = new Map(linked.map((row) => [row._id, row]));
  return {
    items: items.map((item) => ({ id: String(item._id), paymentId: item.paymentId, serialNo: item.serialNo, paidOn: item.paidOn, rrAmount: item.rrAmount, invoiceAmount: item.invoiceAmount, netPayable: item.netPayable, instrumentMode: item.instrumentMode, instrumentNumber: item.instrumentNumber, linkedShipments: byId.get(item.paymentId)?.count || 0, linkedAmount: byId.get(item.paymentId)?.amount || 0 })),
    totals: { rrAmount: sums[0]?.rrAmount || 0, invoiceAmount: sums[0]?.invoiceAmount || 0, netPayable: sums[0]?.netPayable || 0 },
    pagination: { page: current, limit: size, total, pages: Math.max(1, Math.ceil(total / size)) },
  };
}

/** QSR for a month, with each row matched to our shipment (if any). Not stored. */
async function qsr(month, year) {
  const m = Number(month);
  const y = Number(year);
  if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y) || y < 2020 || y > 2100) throw new CourierError(400, 'validation_error', 'Choose a valid month and year.');
  const rows = await client.qsrReport(m, y);
  const shipments = await Shipment.find({ consignmentNumber: { $in: rows.map((row) => row.consignmentNumber) } }).select('consignmentNumber orderNumber orderId status settlement booking.codAmount').lean();
  const byCn = new Map(shipments.map((item) => [item.consignmentNumber, item]));
  return rows.map((row) => {
    const shipment = byCn.get(row.consignmentNumber);
    return {
      consignmentNumber: row.consignmentNumber, bookingDate: row.bookingDate, destination: row.destination, service: row.service, weight: row.weight,
      deliveryDate: row.deliveryDate, codAmount: row.codAmount, paymentMode: row.paymentMode, rrStatus: row.rrStatus, chequeNo: row.chequeNo,
      orderNumber: shipment?.orderNumber || '', orderId: shipment ? String(shipment.orderId) : '', shipmentId: shipment ? String(shipment._id) : '',
      ourCodAmount: shipment?.booking?.codAmount ?? null, settlement: shipment?.settlement?.state || '',
      codMismatch: Boolean(shipment && Number(shipment.booking?.codAmount || 0) !== Number(row.codAmount || 0)),
    };
  });
}

/** COD totals: everything comes from shipment data and stored M&P report rows. */
async function codSummary() {
  const [byState, deliveredPending, reports] = await Promise.all([
    Shipment.aggregate([
      { $match: { paymentType: 'cod', bookingState: 'booked' } },
      { $group: { _id: '$settlement.state', count: { $sum: 1 }, cod: { $sum: '$booking.codAmount' }, paid: { $sum: { $ifNull: ['$settlement.amountPaid', 0] } } } },
    ]),
    Shipment.aggregate([
      { $match: { paymentType: 'cod', bookingState: 'booked', status: 'delivered', 'settlement.state': 'pending' } },
      { $group: { _id: null, count: { $sum: 1 }, cod: { $sum: '$booking.codAmount' } } },
    ]),
    CourierPayment.aggregate([{ $group: { _id: null, rows: { $sum: 1 }, rrAmount: { $sum: '$rrAmount' }, invoiceAmount: { $sum: '$invoiceAmount' }, netPayable: { $sum: '$netPayable' }, lastPaidOn: { $max: '$paidOn' } } }]),
  ]);
  const state = (key) => byState.find((row) => row._id === key) || { count: 0, cod: 0, paid: 0 };
  const total = byState.reduce((acc, row) => ({ count: acc.count + row.count, cod: acc.cod + row.cod }), { count: 0, cod: 0 });
  return {
    bookedCod: total,
    deliveredAwaitingPayment: { count: deliveredPending[0]?.count || 0, cod: deliveredPending[0]?.cod || 0 },
    pending: { count: state('pending').count, cod: state('pending').cod },
    settled: { count: state('settled').count, cod: state('settled').cod, amountPaid: state('settled').paid },
    reports: { rows: reports[0]?.rows || 0, rrAmount: reports[0]?.rrAmount || 0, invoiceAmount: reports[0]?.invoiceAmount || 0, netPayable: reports[0]?.netPayable || 0, lastPaidOn: reports[0]?.lastPaidOn || null },
  };
}

module.exports = { importPaymentReport, listPayments, qsr, codSummary };
