const { reportRange } = require('../utils/reportRange');

// 20 Dec 2026, 02:30 in Pakistan = 19 Dec 21:30 UTC.
const now = new Date('2026-12-19T21:30:00Z');

test('days start at midnight in Pakistan, whatever the server timezone is', () => {
  expect(reportRange('today', now).start.toISOString()).toBe('2026-12-19T19:00:00.000Z');
  expect(reportRange('month', now).start.toISOString()).toBe('2026-11-30T19:00:00.000Z');
  expect(reportRange('year', now).start.toISOString()).toBe('2025-12-31T19:00:00.000Z');
});

test('yesterday ends before today starts', () => {
  const { start, end } = reportRange('yesterday', now);
  expect(start.toISOString()).toBe('2026-12-18T19:00:00.000Z');
  expect(end.toISOString()).toBe('2026-12-19T18:59:59.999Z');
});
