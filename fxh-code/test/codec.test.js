import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { bchEncode, generator } from '../src/bch.js';
import { LEVELS, MAX_ID, decodeCells, encodeCells } from '../src/codec.js';
import { random } from './photo.js';

const pick = (rand, count) => { const set = new Set(); while (set.size < count) set.add(Math.floor(rand() * 94)); return [...set]; };
const flip = (cells, positions) => cells.map((bit, i) => (positions.includes(i) ? 1 - bit : bit));
const anyId = (rand) => 1 + Math.floor(rand() * MAX_ID);

test('BCH parameters: the generator has degree 7t and divides x^127 - 1', () => {
  for (let t = 1; t <= 7; t += 1) {
    const g = generator(t);
    assert.equal(g.length - 1, 7 * t);
    const rest = new Array(128).fill(0);
    rest[0] = 1;
    rest[127] = 1;
    for (let i = 127; i >= 7 * t; i -= 1) if (rest[i]) g.forEach((c, j) => { rest[i - 7 * t + j] ^= c; });
    assert.ok(rest.every((c) => c === 0));
  }
});

test('single and paired basis codewords weigh at least 2t + 1', () => {
  for (let t = 1; t <= 7; t += 1) {
    const k = 94 - 7 * t;
    const rows = Array.from({ length: k }, (_, i) => bchEncode(Array.from({ length: k }, (_v, j) => Number(i === j)), t));
    const weight = (bits) => bits.reduce((sum, bit) => sum + bit, 0);
    for (let a = 0; a < k; a += 1) {
      assert.ok(weight(rows[a]) >= 2 * t + 1);
      for (let b = a + 1; b < k; b += 1) assert.ok(weight(rows[a].map((bit, i) => bit ^ rows[b][i])) >= 2 * t + 1);
    }
  }
}); 

test('round trip: smallest, largest and random ids on every level, level found automatically', () => {
  const rand = random(1);
  for (const { level } of LEVELS) {
    for (const id of [1, 2, 0x7fffffff, 0x80000000, MAX_ID, ...Array.from({ length: 60 }, () => anyId(rand))]) {
      assert.deepEqual(decodeCells(encodeCells(id, level)), { id, level, version: 1, corrected: 0, erasures: 0 });
    }
  }
});

test('one wrong cell at every position is corrected on every level', () => {
  for (const { level } of LEVELS) {
    for (let i = 0; i < 94; i += 1) {
      assert.deepEqual(decodeCells(flip(encodeCells(123456789, level), [i])), { id: 123456789, level, version: 1, corrected: 1, erasures: 0 });
    }
  }
});

test('random errors up to the limit of the level are always corrected', () => {
  const rand = random(2);
  for (const { level } of LEVELS) {
    for (let count = 1; count <= level; count += 1) {
      for (let i = 0; i < 150; i += 1) {
        const id = anyId(rand);
        assert.deepEqual(decodeCells(flip(encodeCells(id, level), pick(rand, count))), { id, level, version: 1, corrected: count, erasures: 0 });
      }
    }
  }
});

test('unreadable cells: L7 recovers every mix with 2 x wrong + unreadable = 14', () => {
  const rand = random(3);
  for (let wrong = 0; wrong <= 7; wrong += 1) {
    for (let i = 0; i < 60; i += 1) {
      const id = anyId(rand);
      const positions = pick(rand, 14 - wrong);
      const unreadable = positions.slice(wrong);
      const cells = flip(encodeCells(id), positions.slice(0, wrong)).map((bit, k) => (unreadable.includes(k) ? null : bit));
      assert.equal(decodeCells(cells)?.id, id);
    }
  }
});

test('too much damage is refused, not read as another product', () => {
  const rand = random(4);
  for (let i = 0; i < 6000; i += 1) {
    const level = 1 + (i % 7);
    assert.equal(decodeCells(flip(encodeCells(anyId(rand), level), pick(rand, level + 1 + Math.floor(rand() * 12)))), null);
  }
  for (let i = 0; i < 6000; i += 1) assert.equal(decodeCells(Array.from({ length: 94 }, () => Number(rand() < 0.5))), null);
  for (const cell of [0, 1, null]) assert.equal(decodeCells(new Array(94).fill(cell)), null);
});

test('bad input is refused', () => {
  for (const id of [0, -1, 1.5, MAX_ID + 1, '5', NaN]) assert.throws(() => encodeCells(id), RangeError);
  for (const level of [0, 8, '7']) assert.throws(() => encodeCells(1, level), RangeError);
  assert.throws(() => decodeCells([1, 0]), RangeError);
});

test('golden vectors: the format did not change', () => {
  const vectors = JSON.parse(readFileSync(new URL('./golden-vectors.json', import.meta.url)));
  assert.equal(vectors.length, 35);
  for (const { id, level, cells } of vectors) {
    assert.equal(encodeCells(id, level).join(''), cells);
    assert.equal(decodeCells([...cells].map(Number)).id, id);
  }
});
