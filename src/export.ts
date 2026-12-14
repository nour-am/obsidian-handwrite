// Renders a note's ink to plain images for "Export to Markdown". No Obsidian
// imports, so it can be tested in a plain page.

import { PAGE_W, Stroke, drawStroke } from "./model";

/**
 * Draw `strokes` onto canvases with a solid `paper` background, cropped to the
 * ink plus `margin` page units, at `scale` px per unit (2 = a 2000 px wide page).
 * A tall note is cut into slices of at most `maxH` units, so no canvas exceeds
 * size limits; cuts are placed in a gap between lines of ink where there is one.
 */
export function renderImages(strokes: Stroke[], ink: string, paper: string, scale = 2, maxH = 1500, margin = 24): HTMLCanvasElement[] {
  if (!strokes.length) return [];
  let minX = 0, maxX = PAGE_W, minY = Infinity, maxY = -Infinity;
  for (const s of strokes) {
    // Bounds are of the points; half the widest line pokes out beyond them.
    const r = s.size * 1.5;
    minX = Math.min(minX, s.minX - r); maxX = Math.max(maxX, s.maxX + r);
    minY = Math.min(minY, s.minY - r); maxY = Math.max(maxY, s.maxY + r);
  }
  minX -= margin; maxX += margin; minY -= margin; maxY += margin;
  const w = maxX - minX;
  // Very wide infinite canvases get a lower resolution rather than a huge image.
  const k = Math.min(scale, 8000 / w);
  const covered = (y: number): boolean => strokes.some((s) => s.minY - s.size <= y && y <= s.maxY + s.size);
  const out: HTMLCanvasElement[] = [];
  for (let top = minY; top < maxY;) {
    let bottom = Math.min(maxY, top + maxH);
    if (bottom < maxY) {
      // Look upward for a blank line to cut at, at most halfway up the slice.
      for (let y = bottom; y > top + maxH / 2; y -= 5) if (!covered(y)) { bottom = y; break; }
    }
    const c = document.createElement("canvas");
    c.width = Math.round(w * k);
    c.height = Math.max(1, Math.round((bottom - top) * k));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.setTransform(k, 0, 0, k, -minX * k, -top * k);
    ctx.lineCap = ctx.lineJoin = "round";
    for (const s of strokes) if (s.maxY + s.size >= top && s.minY - s.size <= bottom) drawStroke(ctx, s, ink);
    out.push(c);
    top = bottom;
  }
  return out;
}
