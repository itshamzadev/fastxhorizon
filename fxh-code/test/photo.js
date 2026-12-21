/** Simulated camera pictures of a printed code (test helper; not real photos). */
import { encodeCells } from '../src/codec.js';
import { BOUNDS, isInk } from '../src/layout.js';

/** Repeatable random numbers in 0..1. */
export function random(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = Math.imul(s ^ (s >>> 15), s | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32;
  };
}

export function photo({ id = 1, level = 7, bits = encodeCells(id, level), width = 960, height = 720, cell = 20, angle = 0, tilt = 0, turn = 0, blur = 0, noise = 0, light = 0, shadow = 0, mirror = false, cover = () => null }) {
  const rad = Math.PI / 180;
  const [ca, sa] = [Math.cos(angle * rad), Math.sin(angle * rad)];
  const [ct, st] = [Math.cos(tilt * rad), Math.sin(tilt * rad)];
  const [cu, su] = [Math.cos(turn * rad), Math.sin(turn * rad)];
  const distance = 45; // from camera to tag, in cells
  // Rotation in the tag plane, then tilt about x, then turn about y.
  const r = [[cu * ca + su * st * sa, -cu * sa + su * st * ca], [ct * sa, ct * ca], [-su * ca + cu * st * sa, su * sa + cu * st * ca]];
  const focal = cell * distance;
  const cx = (BOUNDS.left + BOUNDS.right) / 2;
  const cy = (BOUNDS.top + BOUNDS.bottom) / 2;
  const at = (px, py) => {
    const u = (px - width / 2) / focal;
    const v = (py - height / 2) / focal;
    const a = r[0][0] - u * r[2][0];
    const b = r[0][1] - u * r[2][1];
    const c = r[1][0] - v * r[2][0];
    const d = r[1][1] - v * r[2][1];
    const det = a * d - b * c;
    const x = (distance * (u * d - b * v)) / det;
    return [(mirror ? -x : x) + cx, (distance * (a * v - u * c)) / det + cy];
  };
  let image = new Float32Array(width * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      let ink = 0;
      for (let k = 0; k < 4; k += 1) {
        const [u, v] = at(x + 0.25 + 0.5 * (k & 1), y + 0.25 + 0.5 * (k >> 1));
        const onTag = u >= BOUNDS.left && u <= BOUNDS.right && v >= BOUNDS.top && v <= BOUNDS.bottom;
        const covered = onTag ? cover(u, v) : null; // brightness 0..1 of something on top
        if (!onTag) ink += 0.45; // the table around the tag
        else ink += covered === null ? Number(isInk(bits, u, v)) : 1 - covered;
      }
      let value = (225 - (190 * ink) / 4) * (1 - (light * x) / width);
      if (shadow && x + y * 0.4 > width * 0.6) value *= 1 - shadow;
      image[y * width + x] = value;
    }
  }
  for (let pass = 0; pass < blur * 2; pass += 1) {
    for (const step of [1, width]) {
      const next = image.slice();
      for (let i = width; i < image.length - width; i += 1) next[i] = (image[i - step] + 2 * image[i] + image[i + step]) / 4;
      image = next;
    }
  }
  const rand = random(7);
  return { width, height, data: Uint8Array.from(image, (value) => Math.max(0, Math.min(255, value + (noise ? (rand() + rand() + rand() - 1.5) * noise : 0)))) };
}

const TABLE = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const basis = (x, u) => Math.cos(((2 * x + 1) * u * Math.PI) / 16) * (u ? 0.5 : Math.SQRT1_2 / 2);
const COS = Array.from({ length: 64 }, (_, i) => basis(i >> 3, i & 7));

/** The lossy step of JPEG (8x8 DCT and quantisation) at a quality from 1 to 100. */
export function jpeg({ data, width, height }, quality) {
  const scale = quality < 50 ? 5000 / quality : 200 - 2 * quality;
  const steps = TABLE.map((value) => Math.max(1, Math.floor((value * scale + 50) / 100)));
  const transform = (block, weight) => {
    const half = new Float64Array(64);
    const full = new Float64Array(64);
    for (let r = 0; r < 8; r += 1) for (let o = 0; o < 8; o += 1) for (let i = 0; i < 8; i += 1) half[r * 8 + o] += block[r * 8 + i] * weight(i, o);
    for (let c = 0; c < 8; c += 1) for (let o = 0; o < 8; o += 1) for (let i = 0; i < 8; i += 1) full[o * 8 + c] += half[i * 8 + c] * weight(i, o);
    return full;
  };
  const out = Uint8Array.from(data);
  const block = new Float64Array(64);
  for (let y = 0; y + 8 <= height; y += 8) {
    for (let x = 0; x + 8 <= width; x += 8) {
      for (let i = 0; i < 64; i += 1) block[i] = data[(y + (i >> 3)) * width + x + (i & 7)] - 128;
      const coefficients = transform(block, (i, o) => COS[i * 8 + o]).map((value, i) => Math.round(value / steps[i]) * steps[i]);
      const restored = transform(coefficients, (i, o) => COS[o * 8 + i]);
      for (let i = 0; i < 64; i += 1) out[(y + (i >> 3)) * width + x + (i & 7)] = Math.max(0, Math.min(255, Math.round(restored[i] + 128)));
    }
  }
  return { data: out, width, height };
}
