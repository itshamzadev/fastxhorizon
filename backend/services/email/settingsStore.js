/** Loads the single EmailSettings document with a short in-process cache. */
const EmailSettings = require('../../models/emailSettings');

let cache = null;
let cachedAt = 0;
const TTL_MS = 5000;

async function getSettings({ fresh = false } = {}) {
  if (!fresh && cache && Date.now() - cachedAt < TTL_MS) return cache;
  cache = await EmailSettings.findOneAndUpdate({ key: 'v1' }, { $setOnInsert: { key: 'v1' } }, { upsert: true, new: true, setDefaultsOnInsert: true });
  cachedAt = Date.now();
  return cache;
}

function invalidateSettings() { cache = null; cachedAt = 0; }

module.exports = { getSettings, invalidateSettings };
