/**
 * Internal shipment statuses and the mapping from M&P tracking text.
 *
 * The API document only shows one literal tracking status ("Booked"). The
 * other wordings come from the Customer Portal Manual (In-Transit, Reached
 * at Destination, Out for Delivery, Delivery Rescheduled, Return In-Process,
 * Delivered, Returned) and M&P return reasons (RD-Refused to Received,
 * ICA-Incomplete Address, CAN-Consignee not Available ...). Anything we do
 * not recognise maps to null: the shipment keeps its previous status and the
 * original courier text is stored as-is. Nothing is ever guessed forward.
 */

const SHIPMENT_STATUSES = [
  { code: 'order_confirmed', label: 'Order Confirmed', tone: 'neutral' },
  { code: 'processing', label: 'Processing', tone: 'neutral' },
  { code: 'packed', label: 'Packed', tone: 'neutral' },
  { code: 'pending_booking', label: 'Pending Booking', tone: 'warning' },
  { code: 'shipment_booked', label: 'Shipment Booked', tone: 'info' },
  { code: 'handed_over', label: 'Handed Over to Courier', tone: 'info' },
  { code: 'in_transit', label: 'In Transit', tone: 'info' },
  { code: 'reached_destination', label: 'Reached Destination', tone: 'info' },
  { code: 'out_for_delivery', label: 'Out for Delivery', tone: 'info' },
  { code: 'delivery_rescheduled', label: 'Delivery Rescheduled', tone: 'warning' },
  { code: 'delivered', label: 'Delivered', tone: 'success' },
  { code: 'delivery_failed', label: 'Delivery Failed', tone: 'destructive' },
  { code: 'return_in_process', label: 'Return in Process', tone: 'warning' },
  { code: 'returned', label: 'Returned', tone: 'destructive' },
  { code: 'cancelled', label: 'Cancelled', tone: 'destructive' },
];

const STATUS_CODES = SHIPMENT_STATUSES.map((status) => status.code);
const STATUS_LABELS = Object.fromEntries(SHIPMENT_STATUSES.map((status) => [status.code, status.label]));
const TERMINAL_STATUSES = new Set(['delivered', 'returned', 'cancelled']);
/** Statuses a shipment can have once it exists at M&P. */
const ACTIVE_COURIER_STATUSES = ['shipment_booked', 'handed_over', 'in_transit', 'reached_destination', 'out_for_delivery', 'delivery_rescheduled', 'delivery_failed', 'return_in_process'];

const RULES = [
  // Returns first: "Return to shipper" must not be read as "delivered".
  { status: 'returned', test: /\breturn(ed)?\s+(to|back\s+to)\s+(shipper|origin|sender)\b|\bRS\s*-\s*return|\breturned\b(?!\s*(in|under)[\s-]*process)|\breturn\s+delivered\b|\bdelivered\s+to\s+shipper\b/i },
  { status: 'return_in_process', test: /\breturn/i },
  { status: 'cancelled', test: /\bvoid(ed)?\b|\bcancel+ed\b/i },
  { status: 'out_for_delivery', test: /\bout[\s-]*for[\s-]*delivery\b|\bOFD\b|\bon\s+route\b|\bwith\s+(the\s+)?rider\b/i },
  { status: 'delivery_rescheduled', test: /\breschedul|\bre-?attempt|\bhold\s+(in|at)\s+office\b|\bnext\s+day\s+delivery\b/i },
  { status: 'delivery_failed', test: /\bundeliver|\bnot\s+delivered\b|\bdelivery\s+(attempt\s+)?fail|\bfailed\b|\brefused\b|\bconsignee\s+not\s+available\b|\bincomplete\s+address\b|\bunable\s+to\s+locate\b|\bno\s+such\s+consignee\b|\bnon[\s-]*service\s+area\b|\bclosed\s+on\s+arrival\b|\bconsignee\s+shifted\b|\bdamaged\b/i },
  { status: 'delivered', test: /\bdelivered\b|\bD-DELIVERED\b|\bdelivery\s+(successful|completed|confirmed)\b/i },
  { status: 'reached_destination', test: /\breached\s+(at\s+)?destination\b|\barriv(ed|al)\s+(at|in)\s+(the\s+)?destination\b|\breceived\s+at\s+destination\b|\barrived\s+at\s+(delivery|destination)\b/i },
  { status: 'in_transit', test: /\bin[\s-]*transit\b|\bdepart|\bdispatched\b|\bforwarded\b|\bmanifest|\bon\s+the\s+way\b|\bloaded\b|\bconnected\b/i },
  { status: 'handed_over', test: /\bpicked[\s-]*up\b|\bpickup\s+(done|completed)\b|\bhanded\s*over\b|\bhandover\b|\barrived\s+at\s+(origin|m&p|facility)\b|\breceived\s+(by|at)\s+(m&p|origin|facility)\b|\bshipment\s+received\b|\bcollected\b/i },
  { status: 'shipment_booked', test: /\bbooked\b|\bbooking\b|\border\s+has\s+been\s+placed\b/i },
];

/**
 * Maps one M&P event (status + narration) to an internal status, or null
 * when the wording is not recognised. The status field is checked before
 * the narration so a short, explicit status wins.
 */
function mapCourierStatus(status = '', narration = '') {
  for (const text of [status, narration]) {
    const value = String(text || '').trim();
    if (!value) continue;
    for (const rule of RULES) if (rule.test.test(value)) return rule.status;
  }
  return null;
}

const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
const PK_OFFSET_MS = 5 * 60 * 60 * 1000;

/**
 * Parses M&P dates. Tracking uses "MM/DD/YYYY HH:mm:ss" (e.g. "06/12/2025
 * 11:43:24" for a 12 Jun 2025 booking); reports use "12 Jun 2025",
 * "05-Feb-2025" or ISO. Times without a zone are Pakistan time (UTC+5).
 * Returns a Date or null — never a made-up date.
 */
function parseMnpDate(value) {
  const text = String(value || '').trim();
  if (!text) return null;
  let match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const [, mm, dd, yyyy, hh = '0', mi = '0', ss = '0'] = match;
    const utc = Date.UTC(Number(yyyy), Number(mm) - 1, Number(dd), Number(hh), Number(mi), Number(ss)) - PK_OFFSET_MS;
    return Number.isNaN(utc) || Number(mm) > 12 ? null : new Date(utc);
  }
  match = text.match(/^(\d{1,2})[\s-]([A-Za-z]{3})[A-Za-z]*[\s-](\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?/);
  if (match) {
    const month = MONTHS[match[2].toLowerCase()];
    if (month === undefined) return null;
    const [, dd, , yyyy, hh = '0', mi = '0', ss = '0'] = match;
    return new Date(Date.UTC(Number(yyyy), month, Number(dd), Number(hh), Number(mi), Number(ss)) - PK_OFFSET_MS);
  }
  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    const iso = /[zZ]|[+-]\d{2}:?\d{2}$/.test(text) ? text : `${text}${text.includes('T') ? '' : 'T00:00:00'}+05:00`;
    const date = new Date(iso);
    return Number.isNaN(date.getTime()) ? null : date;
  }
  return null;
}

module.exports = { SHIPMENT_STATUSES, STATUS_CODES, STATUS_LABELS, TERMINAL_STATUSES, ACTIVE_COURIER_STATUSES, mapCourierStatus, parseMnpDate };
