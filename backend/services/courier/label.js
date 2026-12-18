/**
 * FASTXHORIZON internal packing label (PDF). M&P's API has no label
 * endpoint, so this is clearly marked as an internal label; the official
 * M&P airway bill is printed from the M&P customer portal.
 */
const PDFDocument = require('pdfkit');
const { PORTAL_URL, PROVIDER_NAME } = require('./mnp/config');

/* Code 128 (set B) bar patterns, values 0–106. */
const PATTERNS = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213', '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132', '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211', '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313', '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331', '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111', '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214', '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111', '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141', '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141', '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

/** Module widths for a Code128-B barcode of printable ASCII text. */
function code128(text) {
  const value = String(text).replace(/[^\x20-\x7E]/g, '');
  const codes = [104, ...[...value].map((char) => char.charCodeAt(0) - 32)];
  const checksum = codes.reduce((sum, code, index) => sum + code * (index || 1), 0) % 103;
  return [...codes, checksum, 106].map((code) => PATTERNS[code]).join('');
}

function drawBarcode(doc, text, x, y, width, height) {
  const pattern = code128(text);
  const modules = [...pattern].reduce((sum, digit) => sum + Number(digit), 0);
  const unit = width / modules;
  let cursor = x;
  [...pattern].forEach((digit, index) => {
    const w = Number(digit) * unit;
    if (index % 2 === 0) doc.rect(cursor, y, w, height).fill('#000');
    cursor += w;
  });
}

function money(value) { return `Rs ${Math.round(Number(value) || 0).toLocaleString('en-PK')}`; }

/**
 * Renders the label. `size` is "a4" or "thermal" (4×6 in). Contains the
 * consignee details because it goes on the parcel; served only to admins.
 */
function renderLabel(shipment, { size = 'a4' } = {}) {
  const thermal = size === 'thermal';
  const doc = new PDFDocument({ size: thermal ? [288, 432] : 'A4', margin: thermal ? 14 : 40, info: { Title: `Packing label ${shipment.orderNumber}`, Author: 'FASTXHORIZON' } });
  const chunks = [];
  doc.on('data', (chunk) => chunks.push(chunk));
  const done = new Promise((resolve, reject) => { doc.on('end', () => resolve(Buffer.concat(chunks))); doc.on('error', reject); });
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const height = thermal ? 404 : 380;
  const top = doc.page.margins.top;
  const pad = thermal ? 8 : 14;
  const b = shipment.booking || {};
  const cod = shipment.paymentType === 'cod' ? Number(b.codAmount || 0) : 0;
  const small = thermal ? 7 : 9;
  const body = thermal ? 9 : 11;

  doc.lineWidth(1.2).rect(left, top, width, height).stroke('#000');
  doc.fillColor('#000').font('Helvetica-Bold').fontSize(thermal ? 14 : 18).text('FASTXHORIZON', left + pad, top + pad);
  doc.font('Helvetica').fontSize(small).text(`Courier: ${PROVIDER_NAME} · ${b.service || ''}`, left + pad, doc.y + 1, { width: width - pad * 2 });

  const cn = shipment.consignmentNumber || '';
  let y = doc.y + 6;
  if (cn) {
    drawBarcode(doc, cn, left + pad, y, width - pad * 2, thermal ? 46 : 60);
    y += (thermal ? 46 : 60) + 3;
    doc.font('Helvetica-Bold').fontSize(thermal ? 11 : 13).fillColor('#000').text(`CN ${cn}`, left + pad, y, { width: width - pad * 2, align: 'center' });
    y = doc.y + 4;
  }
  doc.moveTo(left, y).lineTo(left + width, y).stroke('#000');
  y += 6;

  doc.font('Helvetica-Bold').fontSize(small).text('DELIVER TO', left + pad, y);
  doc.font('Helvetica-Bold').fontSize(body + 1).text(b.consigneeName || '', left + pad, doc.y + 1, { width: width - pad * 2 });
  doc.font('Helvetica').fontSize(body).text(b.consigneeAddress || '', { width: width - pad * 2 });
  doc.font('Helvetica-Bold').text(`${b.destinationCity || shipment.destinationCity || ''}`, { width: width - pad * 2 });
  doc.font('Helvetica').text(`Phone: ${b.consigneePhone || ''}`, { width: width - pad * 2 });
  y = doc.y + 6;
  doc.moveTo(left, y).lineTo(left + width, y).stroke('#000');
  y += 6;

  const col = (width - pad * 2) / 2;
  const cell = (label, value, cx, cy) => {
    doc.font('Helvetica').fontSize(small).fillColor('#000').text(label, cx, cy, { width: col - 4 });
    doc.font('Helvetica-Bold').fontSize(body).text(value, cx, doc.y, { width: col - 4 });
  };
  cell('Order reference', shipment.orderNumber, left + pad, y);
  cell(shipment.paymentType === 'cod' ? 'COLLECT (COD)' : 'Payment', shipment.paymentType === 'cod' ? money(cod) : 'Prepaid — collect nothing', left + pad + col, y);
  y = doc.y + 6;
  cell('Weight', `${b.weight || ''} kg`, left + pad, y);
  cell('Pieces', String(b.pieces || 1), left + pad + col, y);
  y = doc.y + 6;
  if (b.fragile) {
    doc.rect(left + pad, y, width - pad * 2, thermal ? 18 : 22).fill('#000');
    doc.fillColor('#fff').font('Helvetica-Bold').fontSize(body + 1).text('FRAGILE — HANDLE WITH CARE', left + pad, y + (thermal ? 4 : 5), { width: width - pad * 2, align: 'center' });
    y += (thermal ? 18 : 22) + 6;
  }
  doc.fillColor('#000').font('Helvetica').fontSize(small).text(`Contents: ${b.productDetails || ''}`, left + pad, y, { width: width - pad * 2 });

  doc.font('Helvetica-Oblique').fontSize(thermal ? 6 : 8).fillColor('#000').text(
    `FASTXHORIZON internal packing label — not an official ${PROVIDER_NAME} airway bill. Print the official M&P label from ${PORTAL_URL}.`,
    left + pad, top + height - (thermal ? 24 : 26), { width: width - pad * 2, align: 'center' },
  );
  doc.end();
  return done;
}

module.exports = { renderLabel, code128 };
