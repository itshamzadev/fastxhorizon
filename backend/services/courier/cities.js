const CourierCity = require('../../models/courierCity');
const client = require('./mnp/client');
const { getSettings } = require('./settings');

/** "D.I. Khan " → "di khan"; used only for matching, never shown. */
function normalizeCity(value) {
  return String(value || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Pulls both M&P city lists and stores them. Cities that disappear are
 * marked inactive (never deleted), so existing shipments keep their names.
 */
async function syncCities() {
  const [delivery, booking] = await Promise.all([client.getCitiesAll(), client.getCities()]);
  if (!delivery.length && !booking.length) {
    const error = new Error('M&P returned no cities. The stored list was left unchanged.');
    error.status = 502;
    throw error;
  }
  const now = new Date();
  const merged = new Map();
  for (const name of delivery) merged.set(normalizeCity(name), { name, delivery: true, booking: false });
  for (const name of booking) {
    const key = normalizeCity(name);
    const existing = merged.get(key);
    if (existing) existing.booking = true; else merged.set(key, { name, delivery: false, booking: true });
  }
  merged.delete('');
  const ops = [...merged.entries()].map(([normalized, city]) => ({
    updateOne: { filter: { provider: 'mnp', normalized }, update: { $set: { name: city.name, delivery: city.delivery, booking: city.booking, active: true, syncedAt: now } }, upsert: true },
  }));
  if (ops.length) await CourierCity.bulkWrite(ops, { ordered: false });
  const deactivated = await CourierCity.updateMany({ provider: 'mnp', syncedAt: { $lt: now } }, { $set: { active: false } });
  const settings = await getSettings();
  settings.citiesSyncedAt = now;
  settings.cityCount = merged.size;
  await settings.save();
  return { total: merged.size, delivery: delivery.length, booking: booking.length, deactivated: deactivated.modifiedCount || 0 };
}

async function deliveryCities() {
  return CourierCity.find({ provider: 'mnp', active: true, delivery: true }).select('name normalized').sort({ name: 1 }).lean();
}

async function searchCities(query = '', limit = 30) {
  const q = normalizeCity(query).slice(0, 40);
  const filter = { provider: 'mnp', active: true, delivery: true };
  if (q) filter.normalized = { $regex: `(^|\\s)${q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` };
  return CourierCity.find(filter).select('name').sort({ name: 1 }).limit(Math.min(100, Math.max(1, limit))).lean();
}

/** Exact (normalised) match against the active delivery list. */
async function findDeliveryCity(name) {
  const normalized = normalizeCity(name);
  if (!normalized) return null;
  return CourierCity.findOne({ provider: 'mnp', active: true, delivery: true, normalized }).select('name').lean();
}

/**
 * Suggests the destination city for an order: the city chosen at checkout
 * when it matches, otherwise the longest M&P city name found as whole words
 * in the address. Returns { name, source } or null — a suggestion the admin
 * reviews, never a silent decision.
 */
async function detectCity(order, cities = null) {
  const list = cities || await deliveryCities();
  if (!list.length) return null;
  const byNormalized = new Map(list.map((city) => [city.normalized, city.name]));
  const chosen = normalizeCity(order.shippingCity);
  if (chosen && byNormalized.has(chosen)) return { name: byNormalized.get(chosen), source: 'checkout' };
  const address = ` ${normalizeCity(order.shippingAddress)} `;
  let best = null;
  for (const city of list) {
    if (city.normalized.length < 3) continue;
    if (address.includes(` ${city.normalized} `) && (!best || city.normalized.length > best.normalized.length)) best = city;
  }
  return best ? { name: best.name, source: 'address' } : null;
}

module.exports = { normalizeCity, syncCities, deliveryCities, searchCities, findDeliveryCity, detectCity };
