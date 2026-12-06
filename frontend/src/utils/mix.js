// Stable "marketplace mix": shuffles a list with a seed so the order stays the
// same while the user scrolls/loads more, but changes on each new visit.
const hash = text => { let h = 2166136261; for (let i = 0; i < text.length; i += 1) { h ^= text.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };

export const sessionSeed = (() => { try { const key = 'fxhMixSeed'; let seed = sessionStorage.getItem(key); if (!seed) { seed = Math.random().toString(36).slice(2); sessionStorage.setItem(key, seed); } return seed; } catch (e) { return Math.random().toString(36).slice(2); } })();

export function seededShuffle(list, seed = sessionSeed) {
  const out = Array.isArray(list) ? [...list] : [];
  let state = hash(String(seed)) || 1;
  const next = () => { state = (state + 0x6D2B79F5) >>> 0; let t = state; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = out.length - 1; i > 0; i -= 1) { const j = Math.floor(next() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
