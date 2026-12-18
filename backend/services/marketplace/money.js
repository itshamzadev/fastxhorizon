/**
 * Marketplace money helpers. Every marketplace amount is an integer number of
 * paisa (PKR minor units). Product prices are stored in PKR (Number) by the
 * existing catalog, so they are converted once, at the boundary, and all
 * further arithmetic is integer-only. Never use floating point for money here.
 */

const BPS_DENOMINATOR = 10000; // 1 basis point = 0.01 %

function toMinor(pkr) {
  const value = Number(pkr);
  if (!Number.isFinite(value) || value < 0) throw new Error('INVALID_AMOUNT');
  // Prices are entered with at most two decimals; round away float noise.
  return Math.round(value * 100);
}

function assertMinor(value) {
  if (!Number.isSafeInteger(value)) throw new Error('INVALID_MINOR_AMOUNT');
  return value;
}

function fromMinor(minor) {
  assertMinor(minor);
  return minor / 100;
}

/**
 * Commission on an eligible amount, rounded half up to the nearest paisa.
 * Integer-only: (amount * bps + 5000) / 10000, floored.
 */
function commissionOf(amountMinor, bps) {
  assertMinor(amountMinor);
  if (!Number.isInteger(bps) || bps < 0 || bps > BPS_DENOMINATOR) throw new Error('INVALID_RATE');
  if (amountMinor < 0) return -commissionOf(-amountMinor, bps);
  return Math.floor((amountMinor * bps + BPS_DENOMINATOR / 2) / BPS_DENOMINATOR);
}

/**
 * Proportional share of `totalMinor` for `partMinor / wholeMinor` (used for
 * partial refunds and commission reversal), rounded half up.
 */
function proportional(totalMinor, partMinor, wholeMinor) {
  assertMinor(totalMinor); assertMinor(partMinor); assertMinor(wholeMinor);
  if (wholeMinor <= 0) return 0;
  if (partMinor >= wholeMinor) return totalMinor;
  return Math.floor((totalMinor * partMinor * 2 + wholeMinor) / (wholeMinor * 2));
}

function formatPkr(minor) {
  assertMinor(minor);
  const sign = minor < 0 ? '-' : '';
  const abs = Math.abs(minor);
  const rupees = Math.floor(abs / 100).toLocaleString('en-PK');
  const paisa = String(abs % 100).padStart(2, '0');
  return `${sign}PKR ${rupees}${paisa === '00' ? '' : `.${paisa}`}`;
}

module.exports = { BPS_DENOMINATOR, toMinor, fromMinor, assertMinor, commissionOf, proportional, formatPkr };
