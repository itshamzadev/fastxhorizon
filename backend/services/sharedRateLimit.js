/**
 * Rate limiting shared by every server process.
 *
 * Counters live in MongoDB (collection `ratelimitcounters`): one document per
 * key and fixed time window, incremented atomically, removed by a TTL index
 * after the window ends. All instances behind a load balancer therefore count
 * against the same limit.
 *
 * If MongoDB is not connected (tests, start-up) or the counter write fails,
 * the limiter falls back to an in-process counter, so a request is still
 * limited per process rather than let through unchecked.
 */
const mongoose = require('mongoose');

const COLLECTION = 'ratelimitcounters';
const memory = new Map();
let indexReady = null;

function memoryHit(key, windowMs, now) {
  const entry = memory.get(key);
  if (!entry || entry.resetAt <= now) {
    const fresh = { count: 1, resetAt: now + windowMs };
    memory.set(key, fresh);
    return fresh;
  }
  entry.count += 1;
  return entry;
}

const sweeper = setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of memory) if (entry.resetAt <= now) memory.delete(key);
}, 10 * 60 * 1000);
sweeper.unref();

function useMongo() {
  return process.env.RATE_LIMIT_STORE !== 'memory' && mongoose.connection?.readyState === 1 && Boolean(mongoose.connection.db);
}

function ensureIndex(collection) {
  if (!indexReady) {
    indexReady = collection.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'expiresAt_ttl' }).catch((error) => {
      indexReady = null;
      throw error;
    });
  }
  return indexReady;
}

/**
 * Counts one attempt for `key`. Returns { limited, count, retryAfterSeconds }.
 * `limited` is true once more than `max` attempts were made in the window.
 */
async function hit(key, max, windowMs = 15 * 60 * 1000) {
  const now = Date.now();
  const id = String(key).slice(0, 300);
  if (useMongo()) {
    try {
      const windowStart = Math.floor(now / windowMs) * windowMs;
      const resetAt = windowStart + windowMs;
      const collection = mongoose.connection.db.collection(COLLECTION);
      void ensureIndex(collection).catch(() => {});
      const result = await collection.findOneAndUpdate(
        { _id: `${id}|${windowStart}` },
        { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(resetAt + 60 * 1000) } },
        { upsert: true, returnDocument: 'after' },
      );
      // Driver 6 returns the document; older drivers wrap it in { value, ok }.
      const doc = result && result.ok !== undefined && 'value' in result ? result.value : result;
      const count = Number(doc?.count) || 1;
      return { limited: count > max, count, retryAfterSeconds: Math.max(1, Math.ceil((resetAt - now) / 1000)) };
    } catch {
      // fall through to the per-process counter
    }
  }
  const entry = memoryHit(id, windowMs, now);
  return { limited: entry.count > max, count: entry.count, retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
}

/** true when the attempt is over the limit. */
async function limited(key, max, windowMs) {
  return (await hit(key, max, windowMs)).limited;
}

/** Express middleware. `key(req)` defaults to the signed-in user or the IP. */
function middleware({ name, max, windowMs = 15 * 60 * 1000, key = (req) => req.user?.id || req.ip, message = 'Too many requests. Please wait and try again.' }) {
  return async (req, res, next) => {
    try {
      const result = await hit(`${name}:${key(req)}`, max, windowMs);
      if (result.limited) {
        res.setHeader('Retry-After', String(result.retryAfterSeconds));
        return res.status(429).json({ code: 'rate_limited', message });
      }
      return next();
    } catch (error) {
      return next(error);
    }
  };
}

/** Tests only. */
function resetMemory() { memory.clear(); }

module.exports = { hit, limited, middleware, resetMemory, COLLECTION };
