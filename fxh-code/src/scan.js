/**
 * Finds and reads an FXH Code in a camera image. Pure JavaScript: the same code
 * runs in the app, the admin panel and the tests.
 *
 *   gray image -> adaptive threshold -> black shapes -> rings -> four rings
 *   that fit the layout -> perspective -> cells -> error correction + CRC
 */
import { decodeCells } from './codec.js';
import { CELLS, COLUMNS, MARKERS, RING, ROWS } from './layout.js';

/** Gray image from RGBA pixels (canvas ImageData). */
export function toGray({ data, width, height }) {
  const gray = new Uint8Array(width * height);
  for (let i = 0, j = 0; i < gray.length; i += 1, j += 4) gray[i] = (data[j] * 77 + data[j + 1] * 150 + data[j + 2] * 29) >> 8;
  return { data: gray, width, height };
}

/** Halve until the longer side is at most `limit`; finding rings needs no more. */
function shrink(image, limit) {
  let current = image;
  let scale = 1;
  while (Math.max(current.width, current.height) > limit) {
    const width = current.width >> 1;
    const height = current.height >> 1;
    const data = new Uint8Array(width * height);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = 2 * y * current.width + 2 * x;
        data[y * width + x] = (current.data[i] + current.data[i + 1] + current.data[i + current.width] + current.data[i + current.width + 1]) >> 2;
      }
    }
    current = { data, width, height };
    scale *= 2;
  }
  return { image: current, scale };
}

/** Black where a pixel is clearly darker than its surroundings. */
function threshold({ data, width, height }, radius) {
  const stride = width + 1;
  const sum = new Float64Array(stride * (height + 1));
  for (let y = 0; y < height; y += 1) {
    let line = 0;
    for (let x = 0; x < width; x += 1) {
      line += data[y * width + x];
      sum[(y + 1) * stride + x + 1] = sum[y * stride + x + 1] + line;
    }
  }
  const black = new Uint8Array(width * height);
  for (let y = 0; y < height; y += 1) {
    const y0 = Math.max(0, y - radius);
    const y1 = Math.min(height, y + radius + 1);
    for (let x = 0; x < width; x += 1) {
      const x0 = Math.max(0, x - radius);
      const x1 = Math.min(width, x + radius + 1);
      const mean = (sum[y1 * stride + x1] - sum[y0 * stride + x1] - sum[y1 * stride + x0] + sum[y0 * stride + x0]) / ((y1 - y0) * (x1 - x0));
      if (data[y * width + x] < mean * 0.9 - 3) black[y * width + x] = 1;
    }
  }
  return black;
}

const HOLE = RING.inner / RING.outer;

/** Whether a black shape with these moments is an alignment ring, seen at any angle. */
function ringFrom(shape, black, width, height) {
  const { area, sx, sy, sxx, syy, sxy } = shape;
  const cx = sx / area;
  const cy = sy / area;
  const a = sxx / area - cx * cx;
  const c = syy / area - cy * cy;
  const b = sxy / area - cx * cy;
  // Axes of the ellipse; a ring has variance (R^2 + r^2) / 4 along each axis.
  const middle = (a + c) / 2;
  const spread = Math.sqrt(((a - c) / 2) ** 2 + b * b);
  if (!(middle - spread > 0) || (middle + spread) / (middle - spread) > 9) return null;
  const unit = Math.sqrt((1 + HOLE ** 2) / 4);
  const major = Math.sqrt(middle + spread) / unit;
  const minor = Math.sqrt(middle - spread) / unit;
  const expected = Math.PI * major * minor * (1 - HOLE ** 2);
  if (area < expected * 0.6 || area > expected * 1.45) return null;
  const angle = Math.atan2(2 * b, a - c) / 2;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  const inkAt = (radius, direction) => {
    const u = Math.cos(direction) * radius * major;
    const v = Math.sin(direction) * radius * minor;
    const x = Math.round(cx + u * cos - v * sin);
    const y = Math.round(cy + u * sin + v * cos);
    return x >= 0 && y >= 0 && x < width && y < height ? black[y * width + x] : 0;
  };
  let onRing = 0;
  let inGap = 0;
  for (let k = 0; k < 16; k += 1) {
    onRing += inkAt((1 + HOLE) / 2, (k * Math.PI) / 8);
    inGap += inkAt((RING.dot + RING.inner) / 2 / RING.outer, (k * Math.PI) / 8);
  }
  if (onRing < 13 || inGap > 5) return null;
  return { x: cx, y: cy, size: Math.sqrt(major * minor), dot: Boolean(inkAt(0, 0)) };
}

function findRings(black, width, height) {
  const rings = [];
  const seen = new Uint8Array(black.length);
  const stack = new Int32Array(black.length);
  for (let start = 0; start < black.length; start += 1) {
    if (!black[start] || seen[start]) continue;
    const shape = { area: 0, sx: 0, sy: 0, sxx: 0, syy: 0, sxy: 0 };
    let top = 1;
    stack[0] = start;
    seen[start] = 1;
    while (top) {
      top -= 1;
      const index = stack[top];
      const x = index % width;
      const y = (index - x) / width;
      shape.area += 1;
      shape.sx += x;
      shape.sy += y;
      shape.sxx += x * x;
      shape.syy += y * y;
      shape.sxy += x * y;
      for (let ny = Math.max(0, y - 1); ny <= Math.min(height - 1, y + 1); ny += 1) {
        for (let nx = Math.max(0, x - 1); nx <= Math.min(width - 1, x + 1); nx += 1) {
          const next = ny * width + nx;
          if (black[next] && !seen[next]) {
            seen[next] = 1;
            stack[top] = next;
            top += 1;
          }
        }
      }
    }
    const ring = shape.area >= 24 && ringFrom(shape, black, width, height);
    if (ring) rings.push(ring);
  }
  return rings;
}

/** Perspective transform that takes four layout points to four image points. */
function homography(from, to) {
  const rows = [];
  for (let i = 0; i < 4; i += 1) {
    const { x, y } = from[i];
    const { x: u, y: v } = to[i];
    rows.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let column = 0; column < 8; column += 1) {
    let pivot = column;
    for (let row = column + 1; row < 8; row += 1) if (Math.abs(rows[row][column]) > Math.abs(rows[pivot][column])) pivot = row;
    if (Math.abs(rows[pivot][column]) < 1e-9) return null;
    [rows[column], rows[pivot]] = [rows[pivot], rows[column]];
    for (let row = 0; row < 8; row += 1) {
      const factor = row === column ? 0 : rows[row][column] / rows[column][column];
      if (factor) for (let k = column; k < 9; k += 1) rows[row][k] -= factor * rows[column][k];
    }
  }
  const h = rows.map((row, i) => row[8] / row[i]);
  return (x, y) => {
    const w = h[6] * x + h[7] * y + 1;
    return { x: (h[0] * x + h[1] * y + h[2]) / w, y: (h[3] * x + h[4] * y + h[5]) / w };
  };
}

/** Ring sets that can be a code: one empty ring, three with a dot, right shape, not mirrored. */
function ringSets(rings) {
  const sets = [];
  const dotted = rings.filter((ring) => ring.dot);
  for (const first of rings.filter((ring) => !ring.dot)) {
    const near = dotted.filter((ring) => ring.size < first.size * 2.2 && ring.size > first.size / 2.2)
      .map((ring) => ({ ring, distance: Math.hypot(ring.x - first.x, ring.y - first.y) }))
      .sort((p, q) => p.distance - q.distance).slice(0, 14).map((item) => item.ring);
    for (const second of near) {
      for (const fourth of near) {
        const ax = second.x - first.x;
        const ay = second.y - first.y;
        const bx = fourth.x - first.x;
        const by = fourth.y - first.y;
        if (ax * by - ay * bx <= 0) continue; // same ring, on a line or mirrored
        const long = Math.hypot(ax, ay);
        const short = Math.hypot(bx, by);
        if (long < short * 1.3 || long > short * 12) continue;
        for (const third of near) {
          if (third === second || third === fourth) continue;
          const miss = Math.hypot(third.x - second.x - bx, third.y - second.y - by) / long;
          if (miss < 0.4) sets.push({ corners: [first, second, third, fourth], miss });
        }
      }
    }
  }
  return sets.sort((p, q) => p.miss - q.miss).slice(0, 40);
}

const middleOf = (values) => values.sort((p, q) => p - q)[values.length >> 1];
const circle = (radius) => Array.from({ length: 12 }, (_, k) => [Math.cos((k * Math.PI) / 6) * radius, Math.sin((k * Math.PI) / 6) * radius]);
const ON_RING = circle((RING.outer + RING.inner) / 2);
const AROUND_RING = circle(RING.outer + 0.4);

function readCells({ data, width, height }, project) {
  const pixel = (x, y) => {
    const p = project(x, y);
    const x0 = Math.floor(p.x - 0.5);
    const y0 = Math.floor(p.y - 0.5);
    if (!(x0 >= 0 && y0 >= 0 && x0 + 1 < width && y0 + 1 < height)) return NaN;
    const fx = p.x - 0.5 - x0;
    const fy = p.y - 0.5 - y0;
    const i = y0 * width + x0;
    return (data[i] * (1 - fx) + data[i + 1] * fx) * (1 - fy) + (data[i + width] * (1 - fx) + data[i + width + 1] * fx) * fy;
  };

  // How dark the ink is compared with the paper beside it, from the rings.
  const around = (marker, offsets) => middleOf(offsets.map(([dx, dy]) => pixel(marker.x + dx, marker.y + dy)));
  const ink = middleOf(MARKERS.map((marker) => around(marker, ON_RING) / Math.max(1, around(marker, AROUND_RING))));
  if (!(ink < 0.85)) return null;

  // Paper brightness is measured between the dots around every cell, so a
  // shadow across the tag does not matter.
  const paper = [];
  for (let y = 0; y <= ROWS; y += 1) for (let x = 0; x <= COLUMNS; x += 1) paper.push(pixel(x, y));
  let contrast = 0;
  const cells = CELLS.map(({ x, y }) => {
    let sum = 0;
    for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) sum += pixel(x + dx * 0.15, y + dy * 0.15);
    const corner = Math.floor(y) * (COLUMNS + 1) + Math.floor(x);
    const white = middleOf([paper[corner], paper[corner + 1], paper[corner + COLUMNS + 1], paper[corner + COLUMNS + 2]]);
    const darkness = (1 - sum / 9 / Math.max(1, white)) / (1 - ink); // 0 paper, 1 ink
    if (Number.isNaN(darkness)) return null;
    contrast += Math.min(1, Math.abs(darkness - 0.5) * 2);
    if (darkness > 0.58) return 1;
    return darkness < 0.42 ? 0 : null;
  });
  return { cells, contrast: contrast / CELLS.length };
}

/** Look for rings in the reduced image, read the cells from the full one. */
function scanAt(gray, { image, scale }) {
  for (const divisor of [14, 40]) {
    const black = threshold(image, Math.max(6, Math.round(Math.max(image.width, image.height) / divisor)));
    for (const { corners } of ringSets(findRings(black, image.width, image.height))) {
      const points = corners.map((ring) => ({ x: (ring.x + 0.5) * scale, y: (ring.y + 0.5) * scale }));
      const project = homography(MARKERS, points);
      const read = project && readCells(gray, project);
      const decoded = read && decodeCells(read.cells);
      if (decoded) {
        const used = (2 * decoded.corrected + decoded.erasures) / (2 * decoded.level);
        return { ...decoded, quality: Number((read.contrast * (1 - used / 2)).toFixed(2)), corners: points };
      }
    }
  }
  return null;
}

/**
 * Scan a gray image. Returns { id, level, version, corrected, erasures,
 * quality, corners } or null. `quality` (0..1) falls with weak contrast and
 * with every corrected cell; it describes print and photo, it is not a proof.
 */
export function scanImage(gray) {
  const small = shrink(gray, 1100);
  const found = scanAt(gray, small);
  if (found || small.scale === 1) return found;
  // A code far from the camera needs the finer image.
  const large = shrink(gray, 2200);
  return large.scale < small.scale ? scanAt(gray, large) : null;
}
