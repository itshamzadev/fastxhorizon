/**
 * Builds email attachments at send time from stored data, so nothing but a
 * reference is kept in the outbox:
 *   invoice     PDF rendered from the invoice snapshot
 *   report_csv  CSV of the report tables stored in the job variables
 */
const mongoose = require('mongoose');
const Invoice = require('../../models/invoice');
const { renderInvoicePdf } = require('./invoices');

const csvCell = (value) => {
  let text = String(value ?? '');
  // Neutralise spreadsheet formulas (CSV injection).
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

function reportCsv(vars) {
  const lines = [[vars.title, vars.periodLabel].map(csvCell).join(','), ''];
  lines.push('Metric,Value');
  for (const [label, value] of vars.metrics || []) lines.push([label, value].map(csvCell).join(','));
  for (const section of vars.sections || []) {
    lines.push('', csvCell(section.title), section.columns.map(csvCell).join(','));
    for (const row of section.rows || []) lines.push(row.map(csvCell).join(','));
  }
  return String.fromCharCode(0xFEFF) + `${lines.join('\r\n')}\r\n`;
}

async function build(spec, job) {
  if (spec.kind === 'invoice') {
    if (!mongoose.isValidObjectId(spec.ref)) throw new Error('Invalid invoice reference.');
    const invoice = await Invoice.findById(spec.ref).lean();
    if (!invoice) throw new Error('Invoice not found for attachment.');
    return { filename: `${invoice.number}.pdf`, content: await renderInvoicePdf(invoice), contentType: 'application/pdf' };
  }
  if (spec.kind === 'report_csv') {
    const slug = String(job?.vars?.title || 'report').toLowerCase().replace(/[^a-z0-9]+/g, '-');
    return { filename: `fastxhorizon-${slug}-${String(spec.ref || '').replace(/[^0-9a-z-]/gi, '')}.csv`, content: Buffer.from(reportCsv(job?.vars || {}), 'utf8'), contentType: 'text/csv; charset=utf-8' };
  }
  throw new Error(`Unknown attachment kind ${spec.kind}.`);
}

module.exports = { build, reportCsv, csvCell };
