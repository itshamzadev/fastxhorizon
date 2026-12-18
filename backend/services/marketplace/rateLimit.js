/** Marketplace rate limits use the shared (all-instances) limiter. */
const shared = require('../sharedRateLimit');

function rateLimit({ name, max, windowMs = 15 * 60 * 1000, key = (req) => req.user?.id || req.ip }) {
  return shared.middleware({ name, max, windowMs, key });
}

module.exports = { rateLimit };
