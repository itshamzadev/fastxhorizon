import { encodeCells } from './codec.js';
import { BOUNDS, CELLS, CODE_HEIGHT, CODE_WIDTH, DOT_RADIUS, LOGO_POLYGONS, MARKERS, RING } from './layout.js';

/** Vector shapes of a code in cell units, origin at its top left (quiet zone included). */
export function codeShapes(id, level = 7) {
  const at = (point) => ({ x: point.x - BOUNDS.left, y: point.y - BOUNDS.top });
  const bits = encodeCells(id, level);
  return {
    width: CODE_WIDTH,
    height: CODE_HEIGHT,
    dots: [
      ...CELLS.filter((_, i) => bits[i]).map((cell) => ({ ...at(cell), r: DOT_RADIUS })),
      ...MARKERS.filter((marker) => marker.dot).map((marker) => ({ ...at(marker), r: RING.dot })),
    ],
    rings: MARKERS.map((marker) => ({ ...at(marker), r: (RING.outer + RING.inner) / 2, stroke: RING.outer - RING.inner })),
    polygons: LOGO_POLYGONS.map((points) => points.map(([x, y]) => [x - BOUNDS.left, y - BOUNDS.top])),
  };
}

const n = (value) => String(Number(value.toFixed(3)));

/** Standalone SVG, `widthMm` wide including the white quiet zone. */
export function toSvg(id, { level = 7, widthMm = 55 } = {}) {
  const s = codeShapes(id, level);
  const dots = s.dots.map((d) => `<circle cx="${n(d.x)}" cy="${n(d.y)}" r="${n(d.r)}"/>`).join('');
  const logo = s.polygons.map((p) => `<path d="M${p.map(([x, y]) => `${n(x)} ${n(y)}`).join('L')}Z"/>`).join('');
  const rings = s.rings.map((r) => `<circle cx="${n(r.x)}" cy="${n(r.y)}" r="${n(r.r)}" stroke-width="${n(r.stroke)}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${n(widthMm)}mm" height="${n((widthMm * s.height) / s.width)}mm" viewBox="0 0 ${n(s.width)} ${n(s.height)}">`
    + `<rect width="100%" height="100%" fill="#fff"/><g fill="#000">${dots}${logo}</g><g fill="none" stroke="#000">${rings}</g></svg>`;
}
