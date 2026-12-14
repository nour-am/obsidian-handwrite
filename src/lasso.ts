// Geometry for the lasso: which strokes a loop catches, and changed copies of
// strokes. No DOM, so it runs anywhere.

import { Stroke, addPoint, newStroke } from "./model";

/** Even-odd test of (x, y) against a closed polygon given as flat [x, y, ...]. */
export function inPolygon(poly: number[], x: number, y: number): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 2; i < poly.length; j = i, i += 2) {
    const xi = poly[i], yi = poly[i + 1], xj = poly[j], yj = poly[j + 1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** True if more than half of the stroke's points lie inside the loop. */
export function caught(s: Stroke, poly: number[]): boolean {
  const p = s.pts;
  let n = 0;
  for (let i = 0; i < p.length; i += 3) if (inPolygon(poly, p[i], p[i + 1])) n++;
  return n * 6 > p.length; // n > (p.length / 3) / 2
}

/** A copy with a new id, moved by (dx, dy) and optionally recoloured. */
export function copyStroke(s: Stroke, dx: number, dy: number, color = s.color): Stroke {
  const c = newStroke(color, s.size, s.kind);
  const p = s.pts;
  // Whole file-precision steps, so the copy keeps exactly the same shape.
  dx = Math.round(dx * 10) / 10;
  dy = Math.round(dy * 10) / 10;
  for (let i = 0; i < p.length; i += 3) addPoint(c, p[i] + dx, p[i + 1] + dy, p[i + 2]);
  return c;
}

/** Bounding box [x0, y0, x1, y1] of strokes, ink width included. */
export function bounds(list: Stroke[]): number[] {
  const b = [Infinity, Infinity, -Infinity, -Infinity];
  for (const s of list) {
    b[0] = Math.min(b[0], s.minX); b[1] = Math.min(b[1], s.minY);
    b[2] = Math.max(b[2], s.maxX); b[3] = Math.max(b[3], s.maxY);
  }
  return b;
}
