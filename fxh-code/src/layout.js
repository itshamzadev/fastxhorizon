/**
 * FXH Code geometry, in cells. The matrix covers x 0..16 and y 0..7; cell
 * (column, row) is centred at (column + 0.5, row + 0.5). y points down.
 */
export const COLUMNS = 16;
export const ROWS = 7;
export const LOGO = { column: 5, row: 2, columns: 6, rows: 3 };
export const DOT_RADIUS = 0.37;

/** Data cells in bit order: row by row, left to right, without the logo. */
export const CELLS = [];
const CELL_INDEX = new Int16Array(COLUMNS * ROWS).fill(-1);
for (let row = 0; row < ROWS; row += 1) {
  for (let column = 0; column < COLUMNS; column += 1) {
    if (column >= LOGO.column && column < LOGO.column + LOGO.columns && row >= LOGO.row && row < LOGO.row + LOGO.rows) continue;
    CELL_INDEX[row * COLUMNS + column] = CELLS.length;
    CELLS.push({ x: column + 0.5, y: row + 0.5 });
  }
}

/**
 * Four alignment rings, clockwise from top left. The top-left ring is empty;
 * the others have a centre dot, which fixes the orientation.
 */
export const RING = { outer: 0.95, inner: 0.55, dot: 0.27 };
export const MARKERS = [
  { x: -1.75, y: 0.95, dot: false },
  { x: 17.75, y: 0.95, dot: true },
  { x: 17.75, y: 6.05, dot: true },
  { x: -1.75, y: 6.05, dot: true },
];

export const QUIET = 1;
export const BOUNDS = { left: -1.75 - RING.outer - QUIET, top: -QUIET, right: 17.75 + RING.outer + QUIET, bottom: ROWS + QUIET };
export const CODE_WIDTH = BOUNDS.right - BOUNDS.left;
export const CODE_HEIGHT = BOUNDS.bottom - BOUNDS.top;

// Slanted FXH letters after the brand logo, drawn as polygons.
const TOP = 2.55;
const BOTTOM = 4.45;
const letter = (left, points) => points.map(([x, y]) => [left + x + (BOTTOM - y) * 0.28, y]);
export const LOGO_POLYGONS = [
  letter(5.2, [[0, TOP], [1.45, TOP], [1.45, 3.03], [0.5, 3.03], [0.5, 3.33], [1.25, 3.33], [1.25, 3.79], [0.5, 3.79], [0.5, BOTTOM], [0, BOTTOM]]),
  letter(6.85, [[0, TOP], [0.58, TOP], [0.85, 3.1], [1.12, TOP], [1.7, TOP], [1.14, 3.5], [1.7, BOTTOM], [1.12, BOTTOM], [0.85, 3.9], [0.58, BOTTOM], [0, BOTTOM], [0.56, 3.5]]),
  letter(8.75, [[0, TOP], [0.5, TOP], [0.5, 3.25], [1.05, 3.25], [1.05, TOP], [1.55, TOP], [1.55, BOTTOM], [1.05, BOTTOM], [1.05, 3.73], [0.5, 3.73], [0.5, BOTTOM], [0, BOTTOM]]),
];

function insidePolygon(points, x, y) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i, i += 1) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True where a printed code is black. Exact geometry, for tests and rasters. */
export function isInk(bits, x, y) {
  if (x >= 0 && x < COLUMNS && y >= 0 && y < ROWS) {
    const column = Math.floor(x);
    const row = Math.floor(y);
    const index = CELL_INDEX[row * COLUMNS + column];
    if (index >= 0) return Boolean(bits[index]) && Math.hypot(x - column - 0.5, y - row - 0.5) <= DOT_RADIUS;
    return LOGO_POLYGONS.some((points) => insidePolygon(points, x, y));
  }
  return MARKERS.some((marker) => {
    const distance = Math.hypot(x - marker.x, y - marker.y);
    return (distance <= RING.outer && distance >= RING.inner) || (marker.dot && distance <= RING.dot);
  });
}
