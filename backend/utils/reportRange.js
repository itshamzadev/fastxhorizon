// Pakistan has no daylight saving: always UTC+5. The server itself runs in UTC.
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Start and end of a dashboard report range, in Pakistan calendar days. */
function reportRange(range, now = new Date()) {
  const local = new Date(now.getTime() + PKT_OFFSET_MS);
  const day = (year, month, date) => new Date(Date.UTC(year, month, date) - PKT_OFFSET_MS);
  const today = day(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate());
  if (range === 'today') return { start: today, end: now };
  // Ends one millisecond before today, so today's orders are not counted.
  if (range === 'yesterday') return { start: new Date(today.getTime() - DAY_MS), end: new Date(today.getTime() - 1) };
  if (range === 'month') return { start: day(local.getUTCFullYear(), local.getUTCMonth(), 1), end: now };
  if (range === 'year') return { start: day(local.getUTCFullYear(), 0, 1), end: now };
  const days = { '7d': 7, '90d': 90 }[range] || 30;
  return { start: new Date(now.getTime() - days * DAY_MS), end: now };
}

module.exports = { reportRange };
