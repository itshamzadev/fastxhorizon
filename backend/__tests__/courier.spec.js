/**
 * M&P courier unit tests. No network: every M&P response is mocked through
 * client.setHttp(). No database: documents are built in memory only.
 */
Object.assign(process.env, {
  NODE_ENV: 'test',
  MNP_ENABLED: 'true',
  MNP_TRACKING_ENABLED: 'true',
  MNP_USERNAME: 'fxh_user_secret',
  MNP_PASSWORD: 'pw-SECRET-123',
  MNP_ACCOUNT_NO: '4T154',
  MNP_SUB_ACCOUNT_ID: '0',
  MNP_LOCATION_ID: '29609',
  MNP_RETURN_LOCATION: '29609',
  MNP_TIMEOUT_MS: '3000',
});

const client = require('../services/courier/mnp/client');
const { redact, publicConfig, missingSettings } = require('../services/courier/mnp/config');
const { mapCourierStatus, parseMnpDate } = require('../services/courier/statuses');
const { code128 } = require('../services/courier/label');
const Shipment = require('../models/shipment');
const tracking = require('../services/courier/tracking');
const booking = require('../services/courier/booking');

function fakeHttp(handler) {
  const calls = [];
  return {
    calls,
    request: jest.fn(async (config) => {
      calls.push(config);
      return handler(config, calls.length);
    }),
  };
}

beforeEach(() => client.resetPacing());
afterAll(() => client.setHttp(null));

describe('status mapping', () => {
  test.each([
    ['Booked', '', 'shipment_booked'],
    ['Arrived at Origin', 'Shipment received at M&P facility', 'handed_over'],
    ['In-Transit', '', 'in_transit'],
    ['Reached at Destination', '', 'reached_destination'],
    ['Out for Delivery', '', 'out_for_delivery'],
    ['Delivery Rescheduled', '', 'delivery_rescheduled'],
    ['Undelivered', 'CAN-Consignee not Available', 'delivery_failed'],
    ['RD-Refused to Received', '', 'delivery_failed'],
    ['Delivered', 'Received by Ali', 'delivered'],
    ['Return In-Process', '', 'return_in_process'],
    ['Returned to Shipper', '', 'returned'],
    ['CN marked void', '', 'cancelled'],
  ])('%s / %s → %s', (status, narration, expected) => {
    expect(mapCourierStatus(status, narration)).toBe(expected);
  });

  test('unknown wording maps to null (never guessed)', () => {
    expect(mapCourierStatus('Data received', 'xyz')).toBeNull();
    expect(mapCourierStatus('', '')).toBeNull();
  });
});

describe('M&P dates', () => {
  test('tracking format is month/day/year in Pakistan time', () => {
    expect(parseMnpDate('06/12/2025 11:43:24').toISOString()).toBe('2025-06-12T06:43:24.000Z');
  });
  test('report formats', () => {
    expect(parseMnpDate('12 Jun 2025').toISOString()).toBe('2025-06-11T19:00:00.000Z');
    expect(parseMnpDate('05-Feb-2025').toISOString()).toBe('2025-02-04T19:00:00.000Z');
  });
  test('rubbish returns null instead of a made-up date', () => {
    expect(parseMnpDate('')).toBeNull();
    expect(parseMnpDate('soon')).toBeNull();
    expect(parseMnpDate('13/40/2025')).toBeNull();
  });
});

describe('config and redaction', () => {
  test('credentials are removed from text and never in the public config', () => {
    const text = redact('GET https://x/api?username=fxh_user_secret&password=pw-SECRET-123 failed for fxh_user_secret');
    expect(text).not.toContain('fxh_user_secret');
    expect(text).not.toContain('pw-SECRET-123');
    const view = JSON.stringify(publicConfig());
    expect(view).not.toContain('pw-SECRET-123');
    expect(view).not.toContain('fxh_user_secret');
    expect(missingSettings()).toEqual([]);
  });
});

describe('client', () => {
  test('booking sends documented fields and returns the CN', async () => {
    const http = fakeHttp(() => ({ status: 200, data: [{ isSuccess: 'true', message: 'Booking has been created', orderReferenceId: '18025009876' }] }));
    client.setHttp(http);
    const result = await client.insertBooking({ consigneeName: 'Ali', consigneeAddress: 'House 1, Street 2', consigneeMobNo: '03001234567', destinationCityName: 'Lahore', pieces: 1, weight: 0.5, codAmount: 2500, custRefNo: 'FE-12345678', productDetails: 'Mug', fragile: true, service: 'Overnight', insuranceValue: 0 });
    expect(result.consignmentNumber).toBe('18025009876');
    const sent = http.calls[0];
    expect(sent.url).toBe('https://mnpcourier.com/mycodapi/api/Booking/InsertBookingData');
    expect(sent.data).toMatchObject({ custRefNo: 'FE-12345678', fragile: 'YES', locationID: '29609', AccountNo: '4T154', ReturnLocation: '29609', subAccountId: 0 });
  });

  test('a booking timeout is never retried and is reported as outcome-unknown', async () => {
    const http = fakeHttp(() => { const error = new Error('timeout of 3000ms exceeded'); error.code = 'ECONNABORTED'; throw error; });
    client.setHttp(http);
    await expect(client.insertBooking({ consigneeName: 'A', custRefNo: 'FE-1' })).rejects.toMatchObject({ kind: 'timeout', outcomeUnknown: true });
    expect(http.request).toHaveBeenCalledTimes(1);
  });

  test('a rejected booking is not outcome-unknown and does not leak credentials', async () => {
    client.setHttp(fakeHttp(() => ({ status: 200, data: [{ isSuccess: 'false', message: 'Invalid destination city', orderReferenceId: '' }] })));
    const error = await client.insertBooking({ custRefNo: 'FE-1' }).catch((e) => e);
    expect(error.kind).toBe('rejected');
    expect(error.outcomeUnknown).toBe(false);
    expect(error.message).toContain('Invalid destination city');
  });

  test('HTTP errors are redacted', async () => {
    client.setHttp(fakeHttp(() => { const error = new Error('fail'); error.response = { status: 500, data: 'bad user fxh_user_secret / pw-SECRET-123' }; throw error; }));
    const error = await client.getAccounts().catch((e) => e);
    expect(error.message).not.toMatch(/fxh_user_secret|pw-SECRET-123/);
  });

  test('bulk booking results are matched per order', async () => {
    client.setHttp(fakeHttp(() => ({ status: 200, data: [{ isSuccess: 'true', message: 'ok', orderReferenceIdList: [{ orderRefNum: 'FE-1', success: 'true', message: '18000000001' }, { orderRefNum: 'FE-2', success: 'false', message: 'Invalid city' }] }] })));
    const rows = await client.insertBulkBooking([{ custRefNo: 'FE-1' }, { custRefNo: 'FE-2' }]);
    expect(rows).toEqual([
      { custRefNo: 'FE-1', success: true, consignmentNumber: '18000000001', message: '18000000001' },
      { custRefNo: 'FE-2', success: false, consignmentNumber: '', message: 'Invalid city' },
    ]);
  });

  test('MNP_ENABLED=false is a master switch: no request leaves the server', async () => {
    const http = fakeHttp(() => ({ status: 200, data: [{ isSuccess: 'true', locationList: [] }] }));
    client.setHttp(http);
    process.env.MNP_ENABLED = 'false';
    try {
      await expect(client.getAccounts()).rejects.toMatchObject({ kind: 'config' });
      await expect(client.trackBulk(['18000000001'])).rejects.toMatchObject({ kind: 'config' });
      await expect(client.insertBooking({ custRefNo: 'FE-1' })).rejects.toMatchObject({ kind: 'config', outcomeUnknown: false });
      expect(http.request).not.toHaveBeenCalled();
    } finally {
      process.env.MNP_ENABLED = 'true';
    }
  });

  test('MNP_TRACKING_ENABLED controls only public CNTracking, independently of MNP_ENABLED', async () => {
    const http = fakeHttp(() => ({ status: 200, data: [{ isSuccess: 'true', tracking_Details: [{ ConsignmentNumber: '18000000001', CNTrackingDetail: [] }] }] }));
    client.setHttp(http);
    const saved = { enabled: process.env.MNP_ENABLED, user: process.env.MNP_USERNAME, pass: process.env.MNP_PASSWORD };
    try {
      // Tracking on, merchant API off and no credentials: only CNTracking may leave.
      process.env.MNP_ENABLED = 'false'; delete process.env.MNP_USERNAME; delete process.env.MNP_PASSWORD;
      const record = await client.trackSingle('18000000001');
      expect(record.consignmentNumber).toBe('18000000001');
      expect(http.calls[0].url).toMatch(/^https:\/\/tracking\.mulphilog\.com\.pk\/api\/CNTracking/);
      expect(JSON.stringify(http.calls[0])).not.toMatch(/password|username/i);
      await expect(client.trackBulk(['18000000001'])).rejects.toMatchObject({ kind: 'config' });
      await expect(client.insertBooking({ custRefNo: 'FE-1' })).rejects.toMatchObject({ kind: 'config' });
      await expect(client.voidConsignments(['18000000001'])).rejects.toMatchObject({ kind: 'config' });
      await expect(client.paymentReport('2025-01-01', '2025-01-31')).rejects.toMatchObject({ kind: 'config' });
      expect(http.request).toHaveBeenCalledTimes(1);
      expect(tracking.trackingTransport()).toBe('single');
      // Tracking off as well: nothing at all.
      process.env.MNP_TRACKING_ENABLED = 'false';
      await expect(client.trackSingle('18000000001')).rejects.toMatchObject({ kind: 'config' });
      expect(http.request).toHaveBeenCalledTimes(1);
      expect(tracking.trackingTransport()).toBe(null);
      // Merchant API on with credentials: bulk is preferred.
      process.env.MNP_ENABLED = 'true'; process.env.MNP_USERNAME = saved.user; process.env.MNP_PASSWORD = saved.pass;
      expect(tracking.trackingTransport()).toBe('bulk');
    } finally {
      process.env.MNP_ENABLED = saved.enabled; process.env.MNP_USERNAME = saved.user; process.env.MNP_PASSWORD = saved.pass; process.env.MNP_TRACKING_ENABLED = 'true';
    }
  });

  test('bulk tracking rejects more than 200 CNs', async () => {
    await expect(client.trackBulk(Array.from({ length: 201 }, (_, i) => String(i)))).rejects.toMatchObject({ kind: 'config' });
  });

  test('single tracking falls back to the query form of the id', async () => {
    const http = fakeHttp((config, n) => {
      if (n === 1) { const error = new Error('nf'); error.response = { status: 404, data: '' }; throw error; }
      return { status: 200, data: [{ isSuccess: 'true', tracking_Details: [{ ConsignmentNumber: '18000000001', CNTrackingDetail: [{ TransactionTime: '06/12/2025 11:43:24', TrackingStatus: 'Booked', Location: 'Lahore', TrackingNarration: 'Booked' }] }] }] };
    });
    client.setHttp(http);
    const record = await client.trackSingle('18000000001');
    expect(http.calls[0].url).toBe('https://tracking.mulphilog.com.pk/api/CNTracking/4');
    expect(http.calls[1].params).toEqual({ consignment: '18000000001', id: '4' });
    expect(record.events).toHaveLength(1);
  });
});

describe('tracking merge', () => {
  function shipment(extra = {}) {
    return new Shipment({ orderId: '64b000000000000000000001', orderNumber: 'FE-1', consignmentNumber: '18000000001', bookingState: 'booked', status: 'shipment_booked', paymentType: 'cod', booking: { codAmount: 2500 }, settlement: { state: 'pending' }, ...extra });
  }
  const record = (events, payment = {}) => ({ consignmentNumber: '18000000001', originCity: 'Karachi', destinationCity: 'Lahore', events, payment: { paymentId: '', instrumentNumber: '', paymentDate: '', amountPaid: null, ...payment } });
  const ev = (time, status, narration = '') => ({ time, status, location: 'Lahore', narration, tagId: '' });

  test('events are stored once and the latest recognised status wins', () => {
    const doc = shipment();
    const r = record([ev('06/12/2025 10:00:00', 'Booked'), ev('06/13/2025 09:00:00', 'Out for Delivery'), ev('06/13/2025 15:00:00', 'Remarks added')]);
    const first = tracking.mergeRecord(doc, r, 'bulk');
    expect(first.newStatus).toBe('out_for_delivery');
    expect(doc.events).toHaveLength(3);
    expect(doc.courierStatus).toBe('Remarks added');
    const second = tracking.mergeRecord(doc, r, 'bulk');
    expect(second.changed).toBe(false);
    expect(doc.events).toHaveLength(3);
  });

  test('delivery does not settle COD; a PaymentID with an amount does', () => {
    const doc = shipment();
    tracking.mergeRecord(doc, record([ev('06/14/2025 12:00:00', 'Delivered')]), 'bulk');
    expect(doc.status).toBe('delivered');
    expect(doc.deliveredAt.toISOString()).toBe('2025-06-14T07:00:00.000Z');
    expect(doc.settlement.state).toBe('pending');
    tracking.mergeRecord(doc, record([ev('06/14/2025 12:00:00', 'Delivered')], { paymentId: 'P-77', amountPaid: 2400, paymentDate: '06/20/2025 00:00:00' }), 'bulk');
    expect(doc.settlement.state).toBe('settled');
    expect(doc.settlement.amountPaid).toBe(2400);
  });

  test('a cancelled shipment never moves back', () => {
    const doc = shipment({ status: 'cancelled' });
    tracking.mergeRecord(doc, record([ev('06/14/2025 12:00:00', 'In-Transit')]), 'bulk');
    expect(doc.status).toBe('cancelled');
  });

  test('the public view has no customer or money data', () => {
    const doc = shipment({ booking: { consigneeName: 'Ali Khan', consigneePhone: '03001234567', consigneeAddress: 'House 9', codAmount: 2500 } });
    tracking.mergeRecord(doc, record([ev('06/12/2025 10:00:00', 'Booked')]), 'bulk');
    const text = JSON.stringify(tracking.publicShipmentView(doc));
    expect(text).not.toMatch(/Ali Khan|03001234567|House 9|2500|settlement/);
  });
});

describe('booking helpers', () => {
  test('phone normalisation', () => {
    expect(booking.normalizePhone('+92 300 1234567')).toBe('03001234567');
    expect(booking.normalizePhone('0300-1234567')).toBe('03001234567');
    expect(booking.normalizePhone('3001234567')).toBe('03001234567');
    expect(booking.normalizePhone('12345')).toBe('');
  });

  test('eligibility blocks unsafe orders', () => {
    const base = { statusIndex: 1, availabilityStatus: 'CONFIRMED', paymentMethod: 'cod', paymentStatus: 'pending' };
    expect(booking.eligibilityReasons(base, {})).toEqual([]);
    expect(booking.eligibilityReasons({ ...base, statusIndex: -1 }, {})).toHaveLength(1);
    expect(booking.eligibilityReasons({ ...base, availabilityStatus: 'PENDING_CONFIRMATION' }, {})).toHaveLength(1);
    expect(booking.eligibilityReasons({ ...base, marketplace: true }, {})).toHaveLength(1);
    expect(booking.eligibilityReasons({ ...base, paymentMethod: 'manual' }, { allowPrepaidBooking: true }).join(' ')).toMatch(/not verified/);
    expect(booking.eligibilityReasons({ ...base, paymentMethod: 'manual', paymentStatus: 'verified' }, {}).join(' ')).toMatch(/Prepaid/);
    expect(booking.eligibilityReasons({ ...base, paymentMethod: 'manual', paymentStatus: 'verified' }, { allowPrepaidBooking: true })).toEqual([]);
    expect(booking.eligibilityReasons(base, {}, { bookingState: 'unknown' }).join(' ')).toMatch(/reconcile/);
  });

  test('fragile items are recognised', () => {
    expect(booking.FRAGILE_PATTERN.test('Ceramic Coffee Mug 350ml')).toBe(true);
    expect(booking.FRAGILE_PATTERN.test('Cotton T-Shirt')).toBe(false);
  });
});

describe('label barcode', () => {
  test('Code128-B with checksum and stop', () => {
    // Start B (104) + P J J 1 2 3 C weighted = 879; 879 mod 103 = 55.
    const pattern = code128('PJJ123C');
    expect(pattern.startsWith('211214')).toBe(true); // Start B
    expect(pattern.endsWith('2331112')).toBe(true); // Stop
    expect(pattern.slice(-13, -7)).toBe('311321'); // checksum value 55
    expect(pattern).toHaveLength(6 * 9 + 7); // start + 7 chars + checksum, then stop
  });
});
