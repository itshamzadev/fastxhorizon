import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeCells } from '../src/codec.js';
import { BOUNDS, isInk } from '../src/layout.js';
import { scanImage } from '../src/scan.js';
import { jpeg, photo } from './photo.js';

const ID = 20261221;
const read = (options) => scanImage(photo({ id: ID, ...options }));
const expectRead = (options) => assert.equal(read(options)?.id, ID, JSON.stringify(options));

test('straight picture', () => {
  const result = read({});
  assert.equal(result.id, ID);
  assert.equal(result.corrected, 0);
  assert.ok(result.quality > 0.8, String(result.quality));
});

test('every rotation', () => { for (let angle = 0; angle < 360; angle += 15) expectRead({ angle }); });

test('tilted camera', () => {
  for (const tilt of [15, 30, 40]) for (const turn of [0, 25, -25]) for (const angle of [0, 70, 200]) expectRead({ tilt, turn, angle });
});

test('small and large in the picture', () => { for (const cell of [6, 7, 10, 25, 38]) expectRead({ cell, width: 1280, height: 960, angle: 8 }); });

test('uneven light and a hard shadow', () => {
  expectRead({ light: 0.65, angle: 20 });
  expectRead({ shadow: 0.5, angle: -12 });
});

test('blur, noise and JPEG compression', () => {
  expectRead({ blur: 2 });
  expectRead({ noise: 22, angle: 33 });
  for (const quality of [50, 20]) assert.equal(scanImage(jpeg(photo({ id: ID, angle: 9, cell: 12, blur: 1, noise: 6 }), quality))?.id, ID, `JPEG ${quality}`);
});

test('damage: 7 wrong dots are corrected, 12 are refused', () => {
  const wrong = (count) => encodeCells(ID).map((bit, i) => (i % 7 === 3 && i < count * 7 ? 1 - bit : bit));
  assert.equal(read({ bits: wrong(7), angle: 5 }).corrected, 7);
  assert.equal(read({ bits: wrong(12), angle: 5 }), null);
});

test('partly covered by a white sticker', () => {
  expectRead({ cover: (x, y) => (x > 12.9 && x < 16 && y > 4.9 && y < 7 ? 1 : null) });
});

test('a missing ring, a mirrored code and pictures without a code are refused', () => {
  assert.equal(read({ cover: (x, y) => (x < 0 && y < 3 ? 1 : null) }), null);
  assert.equal(read({ mirror: true }), null);
  assert.equal(read({ cover: () => 1 }), null);
  assert.equal(read({ cover: () => 1, noise: 60 }), null);
  assert.equal(scanImage({ data: new Uint8Array(40 * 30), width: 40, height: 30 }), null);
});

test('nothing is printed in the quiet zone', () => {
  const bits = new Array(94).fill(1);
  for (let x = BOUNDS.left; x <= BOUNDS.right; x += 0.1) for (const y of [BOUNDS.top + 0.5, BOUNDS.bottom - 0.5]) assert.equal(isInk(bits, x, y), false);
});
