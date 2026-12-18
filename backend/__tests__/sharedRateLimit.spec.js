/**
 * Shared rate limiter and the customer order ownership rule.
 *
 * The MongoDB part runs only with RATE_LIMIT_TEST_MONGO_URI pointing at
 * mongodb://127.0.0.1:27017/fastxhorizon_ratelimit_test (that database is dropped).
 */
const mongoose = require('mongoose');
const sharedRateLimit = require('../services/sharedRateLimit');
const { customerOrderFilter } = require('../services/customerOrders');

const URI = process.env.RATE_LIMIT_TEST_MONGO_URI || '';
const TEST_DB = 'fastxhorizon_ratelimit_test';

describe('shared rate limiter without a database', () => {
  beforeEach(() => sharedRateLimit.resetMemory());

  test('falls back to a per-process counter and limits after max', async () => {
    expect(mongoose.connection.readyState).not.toBe(1);
    for (let i = 0; i < 3; i += 1) expect(await sharedRateLimit.limited('t:a', 3, 60_000)).toBe(false);
    expect(await sharedRateLimit.limited('t:a', 3, 60_000)).toBe(true);
    expect(await sharedRateLimit.limited('t:b', 3, 60_000)).toBe(false);
  });

  test('middleware answers 429 with Retry-After', async () => {
    const mw = sharedRateLimit.middleware({ name: 'mw', max: 1, windowMs: 60_000, key: () => 'ip' });
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(body) { this.body = body; return this; } };
    const next = jest.fn();
    await mw({}, res, next);
    await mw({}, res, next);
    expect(next).toHaveBeenCalledTimes(1);
    expect(res.code).toBe(429);
    expect(Number(res.headers['Retry-After'])).toBeGreaterThan(0);
  });
});

(URI ? describe : describe.skip)('shared rate limiter with MongoDB', () => {
  beforeAll(async () => {
    if (new URL(URI).pathname.replace('/', '') !== TEST_DB) throw new Error(`Refusing to run: database must be ${TEST_DB}`);
    await mongoose.connect(URI);
    await mongoose.connection.db.dropDatabase();
  });
  afterAll(async () => {
    await mongoose.connection.db.dropDatabase();
    await mongoose.disconnect();
  });

  test('counts in MongoDB, so every server instance shares the limit', async () => {
    sharedRateLimit.resetMemory();
    const results = await Promise.all(Array.from({ length: 6 }, () => sharedRateLimit.hit('t:shared', 4, 60_000)));
    expect(results.filter((r) => r.limited)).toHaveLength(2);
    // A fresh process (empty memory) still sees the shared count.
    sharedRateLimit.resetMemory();
    expect((await sharedRateLimit.hit('t:shared', 4, 60_000)).limited).toBe(true);
    const doc = await mongoose.connection.db.collection(sharedRateLimit.COLLECTION).findOne({ _id: { $regex: '^t:shared\\|' } });
    expect(doc.count).toBe(7);
    expect(doc.expiresAt).toBeInstanceOf(Date);
  });
});

describe('customer order ownership', () => {
  const id = new mongoose.Types.ObjectId().toString();
  test('guest orders are matched by email only for a verified email', () => {
    expect(customerOrderFilter({ email: 'A@x.pk' }, id)).toEqual({ $or: [{ userId: id }] });
    expect(customerOrderFilter({ email: 'A@x.pk', emailVerifiedAt: new Date() }, id)).toEqual({ $or: [{ userId: id }, { email: 'a@x.pk', userId: null }] });
    expect(customerOrderFilter({ email: '' }, 'bad')).toBeNull();
  });
});
