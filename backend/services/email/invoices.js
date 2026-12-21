/**
 * Invoices and credit notes.
 *
 * An invoice is an immutable snapshot of the order taken when it is issued.
 * Numbers come from an atomic counter (FXH-INV-YYYY-NNNNNN /
 * FXH-CN-YYYY-NNNNNN) and a unique index on (order, kind, refund) prevents a
 * second invoice for the same order. PDFs are generated from the snapshot on
 * demand, so no invoice files are stored on disk.
 *
 * Tax: no sales tax registration or rate is configured for FASTXHORIZON, so
 * no tax line is invented and the document says it is not a sales tax
 * invoice. An NTN / address is printed only when configured in the
 * environment (INVOICE_COMPANY_NTN, INVOICE_COMPANY_ADDRESS).
 */
const { orderBreakdown } = require('../../utils/orderCharges');
const fs = require('fs');
const path = require('path');
const Invoice = require('../../models/invoice');
const { nextValue } = require('../../models/documentCounter');
const { timezone, env } = require('./config');
const { COMPANY } = require('./templates/layout');

const LOGO = path.join(__dirname, '..', '..', 'assets', 'email', 'fastxhorizon-logo.png');

function yearInTimezone(date = new Date()) {
  return Number(new Intl.DateTimeFormat('en-GB', { timeZone: timezone(), year: 'numeric' }).format(date));
}

function formatDate(date) {
  return new Intl.DateTimeFormat('en-GB', { timeZone: timezone(), day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(date));
}

function maskReference(value) {
  const text = String(value || '').replace(/\s+/g, '');
  if (!text) return '';
  return text.length <= 4 ? '••••' : `••••${text.slice(-4)}`;
}

function linesFromOrder(order) {
  return (order.items || []).map((item) => ({
    name: item.name, sku: item.sku || '',
    variant: item.variantOptions && typeof item.variantOptions === 'object' ? Object.values(item.variantOptions).filter(Boolean).join(' / ') : '',
    quantity: item.quantity, unitPrice: item.price, lineTotal: Number(item.price) * Number(item.quantity),
  }));
}

function paymentStatusFor(order) {
  if (order.paymentStatus === 'refunded') return 'REFUNDED';
  if (order.paymentStatus === 'verified') return 'PAID';
  if (order.paymentMethod === 'cod') return 'PAYABLE ON DELIVERY';
  return 'AWAITING PAYMENT VERIFICATION';
}

async function nextNumber(kind) {
  const year = yearInTimezone();
  const prefix = kind === 'credit_note' ? 'FXH-CN' : 'FXH-INV';
  const value = await nextValue(`${kind}-${year}`);
  return `${prefix}-${year}-${String(value).padStart(6, '0')}`;
}

/**
 * Issues (or returns the existing) invoice for an order. Safe to call many
 * times and concurrently: only one invoice per order can ever exist.
 */
async function issueInvoice(order, { createdBy = 'system', paymentReference = '' } = {}) {
  const existing = await Invoice.findOne({ orderId: order._id, kind: 'invoice', refundId: null }).lean();
  if (existing) return { invoice: existing, created: false };
  const lines = linesFromOrder(order);
  try {
    const invoice = await Invoice.create({
      number: await nextNumber('invoice'), kind: 'invoice', orderId: order._id, orderNumber: order.orderNumber, refundId: null,
      customer: { name: order.name, email: order.email, phone: order.phone, address: order.shippingAddress },
      lines, currency: order.currency || 'PKR', ...orderBreakdown(order),
      paymentStatus: paymentStatusFor(order), paymentMethod: order.paymentMethod || '', paymentReference: maskReference(paymentReference),
      paidAt: order.paymentStatus === 'verified' ? new Date() : null, createdBy,
    });
    return { invoice: invoice.toObject(), created: true };
  } catch (error) {
    if (error?.code === 11000) return { invoice: await Invoice.findOne({ orderId: order._id, kind: 'invoice', refundId: null }).lean(), created: false };
    throw error;
  }
}

/** Issues (or returns) the credit note for a completed refund. */
async function issueCreditNote(order, refund, { createdBy = 'system' } = {}) {
  const existing = await Invoice.findOne({ orderId: order._id, kind: 'credit_note', refundId: refund._id }).lean();
  if (existing) return { invoice: existing, created: false };
  const amount = Number(refund.amount || 0);
  try {
    const invoice = await Invoice.create({
      number: await nextNumber('credit_note'), kind: 'credit_note', orderId: order._id, orderNumber: order.orderNumber, refundId: refund._id,
      customer: { name: order.name, email: order.email, phone: order.phone, address: order.shippingAddress },
      lines: [{ name: `Refund for order ${order.orderNumber}`, sku: '', variant: '', quantity: 1, unitPrice: amount, lineTotal: amount }],
      currency: refund.currency || order.currency || 'PKR', subtotal: amount, total: amount, paymentStatus: 'REFUNDED',
      paymentMethod: refund.method === 'PAYMENT_REVERSAL' ? 'Payment reversal' : 'Manual repayment', paymentReference: maskReference(refund.reference),
      paidAt: refund.completedAt || new Date(), note: String(refund.reason || '').slice(0, 300), createdBy,
    });
    return { invoice: invoice.toObject(), created: true };
  } catch (error) {
    if (error?.code === 11000) return { invoice: await Invoice.findOne({ orderId: order._id, kind: 'credit_note', refundId: refund._id }).lean(), created: false };
    throw error;
  }
}

const pkr = (value, currency = 'PKR') => `${currency} ${Number(value || 0).toLocaleString('en-PK', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;

/** Renders an invoice snapshot to a PDF buffer. */
function renderInvoicePdf(invoice) {
  const PDFDocument = require('pdfkit');
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: `${invoice.kind === 'credit_note' ? 'Credit note' : 'Invoice'} ${invoice.number}`, Author: COMPANY.legalName, Creator: 'FASTXHORIZON' } });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const ink = '#1A1714'; const muted = '#6B645C'; const line = '#D9D0C3'; const accent = '#7D5E35';
    const left = 50; const right = 545;
    const title = invoice.kind === 'credit_note' ? 'CREDIT NOTE' : 'INVOICE';

    if (fs.existsSync(LOGO)) doc.image(LOGO, left, 40, { fit: [70, 70] });
    else doc.font('Helvetica-Bold').fontSize(18).fillColor(ink).text('FASTXHORIZON', left, 50);
    doc.font('Helvetica-Bold').fontSize(20).fillColor(ink).text(title, 300, 48, { width: right - 300, align: 'right' });
    doc.font('Helvetica').fontSize(9).fillColor(muted)
      .text(`No. ${invoice.number}`, 300, 74, { width: right - 300, align: 'right' })
      .text(`Date ${formatDate(invoice.issuedAt)}`, { width: right - 300, align: 'right' })
      .text(`Order #${invoice.orderNumber}`, { width: right - 300, align: 'right' });

    let y = 118;
    doc.moveTo(left, y).lineTo(right, y).strokeColor(line).lineWidth(1).stroke();
    y += 14;
    const address = env('INVOICE_COMPANY_ADDRESS');
    const ntn = env('INVOICE_COMPANY_NTN');
    doc.font('Helvetica-Bold').fontSize(9).fillColor(accent).text('FROM', left, y).text(invoice.kind === 'credit_note' ? 'ISSUED TO' : 'BILL TO', 300, y);
    doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(COMPANY.legalName, left, y + 14, { width: 230 });
    doc.font('Helvetica').fontSize(9).fillColor(muted);
    const fromLines = [address, ntn ? `NTN ${ntn}` : '', COMPANY.website, COMPANY.contact].filter(Boolean);
    doc.text(fromLines.join('\n'), left, doc.y + 2, { width: 230 });
    const fromBottom = doc.y;
    doc.font('Helvetica-Bold').fontSize(10).fillColor(ink).text(invoice.customer?.name || '', 300, y + 14, { width: 245 });
    doc.font('Helvetica').fontSize(9).fillColor(muted).text([invoice.customer?.email, invoice.customer?.phone, invoice.customer?.address].filter(Boolean).join('\n'), 300, doc.y + 2, { width: 245 });
    y = Math.max(fromBottom, doc.y) + 18;

    doc.font('Helvetica').fontSize(9).fillColor(muted).text(`Payment status: `, left, y, { continued: true }).font('Helvetica-Bold').fillColor(ink).text(invoice.paymentStatus);
    const method = { manual: 'Bank / wallet transfer', cod: 'Cash on delivery', automatic: 'Online payment' }[invoice.paymentMethod] || invoice.paymentMethod;
    if (method) doc.font('Helvetica').fillColor(muted).text(`Payment method: ${method}${invoice.paymentReference ? ` · Ref ${invoice.paymentReference}` : ''}`, left, doc.y + 2);
    y = doc.y + 16;

    const cols = [{ label: 'Item', x: left, w: 220 }, { label: 'SKU', x: 272, w: 88 }, { label: 'Qty', x: 362, w: 40, align: 'right' }, { label: 'Unit price', x: 404, w: 66, align: 'right' }, { label: 'Amount', x: 472, w: 73, align: 'right' }];
    doc.rect(left, y, right - left, 20).fill('#F1EBE2');
    doc.font('Helvetica-Bold').fontSize(8.5).fillColor(ink);
    cols.forEach((col) => doc.text(col.label.toUpperCase(), col.x + 4, y + 6, { width: col.w - 8, align: col.align || 'left' }));
    y += 26;
    doc.font('Helvetica').fontSize(9).fillColor(ink);
    for (const item of invoice.lines || []) {
      const name = item.variant ? `${item.name} (${item.variant})` : item.name;
      const height = Math.max(doc.heightOfString(name, { width: cols[0].w - 8 }), 12);
      if (y + height > 720) { doc.addPage(); y = 60; }
      doc.fillColor(ink).text(name, cols[0].x + 4, y, { width: cols[0].w - 8 });
      doc.fillColor(muted).text(item.sku || '—', cols[1].x + 4, y, { width: cols[1].w - 8 });
      doc.fillColor(ink).text(String(item.quantity), cols[2].x + 4, y, { width: cols[2].w - 8, align: 'right' })
        .text(pkr(item.unitPrice, invoice.currency), cols[3].x + 4, y, { width: cols[3].w - 8, align: 'right' })
        .text(pkr(item.lineTotal, invoice.currency), cols[4].x + 4, y, { width: cols[4].w - 8, align: 'right' });
      y += height + 8;
      doc.moveTo(left, y - 4).lineTo(right, y - 4).strokeColor('#ECE6DD').lineWidth(0.5).stroke();
    }

    y += 6;
    const totals = [['Subtotal', pkr(invoice.subtotal, invoice.currency)]];
    if (Number(invoice.discount) > 0) totals.push(['Discount', `- ${pkr(invoice.discount, invoice.currency)}`]);
    if (Number(invoice.shipping) > 0) totals.push(['Delivery', pkr(invoice.shipping, invoice.currency)]);
    if (Number(invoice.tax) > 0) totals.push(['Tax', pkr(invoice.tax, invoice.currency)]);
    if (Number(invoice.wallet) > 0) totals.push(['Paid from wallet', `- ${pkr(invoice.wallet, invoice.currency)}`]);
    totals.push([invoice.kind === 'credit_note' ? 'Total refunded' : 'Total payable', pkr(invoice.total, invoice.currency)]);
    totals.forEach(([label, value], index) => {
      const last = index === totals.length - 1;
      if (last) { doc.moveTo(340, y - 2).lineTo(right, y - 2).strokeColor(ink).lineWidth(1).stroke(); y += 4; }
      doc.font(last ? 'Helvetica-Bold' : 'Helvetica').fontSize(last ? 11 : 9).fillColor(last ? ink : muted).text(label, 340, y, { width: 110 })
        .fillColor(ink).text(value, 450, y, { width: 95, align: 'right' });
      y += last ? 18 : 14;
    });

    if (invoice.note) { y += 8; doc.font('Helvetica').fontSize(9).fillColor(muted).text(`Note: ${invoice.note}`, left, y, { width: right - left }); y = doc.y; }

    doc.font('Helvetica').fontSize(8).fillColor(muted).text(
      `${invoice.kind === 'credit_note' ? 'This credit note records a refund against the order above.' : 'This document is a commercial invoice / order summary.'} It is not a sales tax invoice. Computer-generated; no signature required.\n${COMPANY.legalName} · ${COMPANY.website} · ${COMPANY.contact}`,
      left, 760, { width: right - left, align: 'center' },
    );
    doc.end();
  });
}

module.exports = { issueInvoice, issueCreditNote, renderInvoicePdf, paymentStatusFor, maskReference, formatDate };
