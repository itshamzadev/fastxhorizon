/**
 * FXH Code payload.
 *
 * 94 cells carry one BCH codeword. Its information bits are, in order:
 *   version (2) | level (3) | unit id (32) | zero padding | CRC
 * All metadata sits inside the corrected codeword, so a scanner finds the level
 * by trying each decoder; the level field and the CRC must then agree.
 */
import { bchDecode, bchEncode } from './bch.js';

export const CELL_COUNT = 94;
export const MAX_ID = 0xffffffff;
const VERSION_FIELD = 0; // version 1
const VERSION_BITS = 2;
const LEVEL_BITS = 3;
const ID_BITS = 32;
const HEADER = VERSION_BITS + LEVEL_BITS + ID_BITS;

/** Level L corrects L wrong bits. */
export function levelInfo(level) {
  if (!Number.isInteger(level) || level < 1 || level > 7) throw new RangeError('Correction level must be 1 to 7.');
  const infoBits = CELL_COUNT - 7 * level;
  return { level, corrects: level, infoBits, parityBits: 7 * level, crcBits: Math.min(32, infoBits - HEADER) };
}
export const LEVELS = [1, 2, 3, 4, 5, 6, 7].map(levelInfo);

const toBits = (value, count) => Array.from({ length: count }, (_, i) => Math.floor(value / 2 ** (count - 1 - i)) % 2);
const fromBits = (bits) => bits.reduce((value, bit) => value * 2 + bit, 0);

/** CRC-32 (IEEE, reflected) over version field, level and the four id bytes, high byte first. */
function crc32(version, level, id) {
  let crc = 0xffffffff;
  for (const byte of [version, level, (id >>> 24) & 255, (id >>> 16) & 255, (id >>> 8) & 255, id & 255]) {
    crc ^= byte;
    for (let i = 0; i < 8; i += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function information(id, level) {
  const { infoBits, crcBits } = levelInfo(level);
  return [
    ...toBits(VERSION_FIELD, VERSION_BITS), ...toBits(level, LEVEL_BITS), ...toBits(id, ID_BITS),
    ...new Array(infoBits - HEADER - crcBits).fill(0),
    ...toBits(crc32(VERSION_FIELD, level, id) % 2 ** crcBits, crcBits), // low bits of the CRC
  ];
}

/** 94 bits (1 = black dot) for a unit id from 1 to 4,294,967,295. */
export function encodeCells(id, level = 7) {
  if (!Number.isInteger(id) || id < 1 || id > MAX_ID) throw new RangeError(`Unit id must be a whole number from 1 to ${MAX_ID}.`);
  return bchEncode(information(id, level), level);
}

/**
 * Decode 94 cells: 1 black, 0 white, null unreadable (an erasure).
 * Returns { id, level, version, corrected, erasures } or null. With s
 * erasures and e wrong cells it succeeds whenever 2e + s <= 2 * level.
 */
export function decodeCells(cells) {
  if (cells.length !== CELL_COUNT) throw new RangeError(`Expected ${CELL_COUNT} cells.`);
  const erasures = cells.filter((cell) => cell === null).length;
  const found = new Map();
  // One of the two fillings gets at least half of the erased cells right.
  for (const fill of erasures ? [0, 1] : [0]) {
    const word = cells.map((cell) => (cell === null ? fill : cell));
    for (let level = 7; level >= 1 && erasures <= 2 * level; level -= 1) {
      const decoded = bchDecode(word, level);
      if (!decoded) continue;
      const id = fromBits(decoded.bits.slice(VERSION_BITS + LEVEL_BITS, HEADER));
      if (id < 1 || information(id, level).some((bit, i) => bit !== decoded.bits[i])) continue;
      const corrected = decoded.positions.filter((i) => cells[i] !== null).length;
      if (2 * corrected + erasures > 2 * level) continue;
      found.set(`${level}:${id}`, { id, level, version: 1, corrected, erasures });
    }
  }
  return found.size === 1 ? [...found.values()][0] : null; // two answers: not certain
}
