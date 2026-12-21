/**
 * Shortened binary BCH codes with parent length 127 and correction t = 1..7.
 *
 * GF(2^7), primitive polynomial x^7 + x^3 + 1. The generator polynomial is the
 * product of the minimal polynomials of a^1, a^3, ... a^(2t-1); its degree is
 * 7t, so BCH(127, 127-7t) is shortened to (94, 94-7t).
 *
 * Bit i of a codeword is the coefficient of x^(n-1-i): message bits first,
 * then parity. The 33 dropped leading coefficients are zero.
 */
const ORDER = 127;
const PRIMITIVE = 0b10001001;

const EXP = new Uint8Array(ORDER * 2);
const LOG = new Uint8Array(ORDER + 1);
for (let i = 0, x = 1; i < ORDER; i += 1) {
  EXP[i] = x;
  EXP[i + ORDER] = x;
  LOG[x] = i;
  x <<= 1;
  if (x > ORDER) x ^= PRIMITIVE;
}
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);
const inv = (a) => EXP[ORDER - LOG[a]];

/** Minimal polynomial of a^power, lowest coefficient first (all 0 or 1). */
function minimalPolynomial(power) {
  let poly = [1];
  let exponent = power;
  do {
    const next = new Array(poly.length + 1).fill(0);
    for (let i = 0; i < poly.length; i += 1) {
      next[i + 1] ^= poly[i];
      next[i] ^= mul(poly[i], EXP[exponent]);
    }
    poly = next;
    exponent = (exponent * 2) % ORDER;
  } while (exponent !== power);
  return poly;
}

function generatorPolynomial(t) {
  let poly = [1];
  // a^1, a^3 ... a^13 lie in seven different conjugacy classes.
  for (let power = 1; power < 2 * t; power += 2) {
    const minimal = minimalPolynomial(power);
    const next = new Array(poly.length + minimal.length - 1).fill(0);
    for (let i = 0; i < poly.length; i += 1) for (let j = 0; j < minimal.length; j += 1) next[i + j] ^= poly[i] & minimal[j];
    poly = next;
  }
  return poly;
}

const generators = new Map();

/** Generator polynomial for correction t, lowest coefficient first. */
export function generator(t) {
  if (!Number.isInteger(t) || t < 1 || t > 7) throw new RangeError('Correction capability must be 1 to 7.');
  if (!generators.has(t)) generators.set(t, generatorPolynomial(t));
  return generators.get(t);
}

/** Append 7t parity bits to the message bits. */
export function bchEncode(message, t) {
  const g = generator(t);
  const r = g.length - 1;
  const register = [...message, ...new Array(r).fill(0)];
  for (let i = 0; i < message.length; i += 1) {
    if (register[i]) for (let j = 0; j <= r; j += 1) register[i + j] ^= g[r - j];
  }
  return [...message, ...register.slice(message.length)];
}

/** Values of the word at a^1 ... a^2t (index 0 unused), or null when all are zero. */
function syndromes(word, t) {
  const out = new Uint8Array(2 * t + 1);
  let any = false;
  for (let j = 1; j <= 2 * t; j += 1) {
    let s = 0;
    for (const bit of word) s = (s ? EXP[LOG[s] + j] : 0) ^ bit; // Horner
    out[j] = s;
    if (s) any = true;
  }
  return any ? out : null;
}

/** Corrects up to t wrong bits. Returns { bits, positions } or null when it cannot. */
export function bchDecode(word, t) {
  const s = syndromes(word, t);
  if (!s) return { bits: [...word], positions: [] };

  // Berlekamp-Massey: error locator polynomial.
  let sigma = [1];
  let previous = [1];
  let length = 0;
  let shift = 1;
  let lastDiscrepancy = 1;
  for (let n = 1; n <= 2 * t; n += 1) {
    let d = s[n];
    for (let i = 1; i <= length; i += 1) d ^= mul(sigma[i] || 0, s[n - i]);
    if (!d) { shift += 1; continue; }
    const factor = mul(d, inv(lastDiscrepancy));
    const updated = sigma.slice();
    for (let i = 0; i < previous.length; i += 1) updated[i + shift] = (updated[i + shift] || 0) ^ mul(factor, previous[i]);
    if (2 * length <= n - 1) {
      previous = sigma;
      length = n - length;
      lastDiscrepancy = d;
      shift = 1;
    } else shift += 1;
    sigma = Array.from(updated, (c) => c || 0);
  }
  if (length > t) return null;

  // Chien search over the positions that exist after shortening.
  const positions = [];
  for (let i = 0; i < word.length; i += 1) {
    const exponent = word.length - 1 - i;
    let value = 0;
    for (let j = 0; j < sigma.length; j += 1) if (sigma[j]) value ^= EXP[(LOG[sigma[j]] + (ORDER - exponent) * j) % ORDER];
    if (!value) positions.push(i);
  }
  if (positions.length !== length) return null;
  const bits = [...word];
  for (const i of positions) bits[i] ^= 1;
  return syndromes(bits, t) ? null : { bits, positions };
}
