// Everything that touches canvas pixels. It has no DOM access, so the same
// class runs either on the page or inside a worker.
//
// Why a worker: the page itself is only allowed to present ~60 frames per
// second on iPad, even on a 120 Hz screen. A canvas owned by a worker is not
// part of that loop. Each time the worker finishes drawing, WebKit hands the
// result straight to the system compositor, which runs at the display's rate.

import { Ctx, Stroke, StrokeData, addPoint, drawSegments, newStroke, widthAt } from "./model";

type Canvas = HTMLCanvasElement | OffscreenCanvas;

export interface View {
  /** CSS px per page unit. */
  scale: number;
  dpr: number;
  /** Theme ink colour for strokes whose colour is "". */
  ink: string;
  /** Tile and viewport sizes in CSS px. */
  tileW: number; tileH: number; viewW: number; viewH: number;
}

interface Tile { canvas: Canvas; ctx: Ctx; index: number; }

export class Renderer {
  private v: View = { scale: 1, dpr: 1, ink: "#000", tileW: 0, tileH: 256, viewW: 0, viewH: 0 };
  private strokes: Stroke[] = [];
  private byId = new Map<number, Stroke>();
  private tiles = new Map<number, Tile>(); // by tile id
  private overlay: Canvas | null = null;
  private octx: Ctx | null = null;
  private cur: Stroke | null = null;
  // Overlay area that needs clearing, in page units.
  private dx0 = 0; private dy0 = 0; private dx1 = -1; private dy1 = -1;

  // ---- setup ---------------------------------------------------------------

  setView(v: View): void {
    const resized = v.tileW !== this.v.tileW || v.tileH !== this.v.tileH || v.dpr !== this.v.dpr;
    const recolored = v.ink !== this.v.ink;
    this.v = v;
    if (this.overlay) this.sizeOverlay();
    if (resized || recolored) for (const t of this.tiles.values()) this.paint(t);
  }

  setOverlay(canvas: Canvas): void {
    this.overlay = canvas;
    this.octx = canvas.getContext("2d")!;
    this.sizeOverlay();
  }

  private sizeOverlay(): void {
    const w = Math.round(this.v.viewW * this.v.dpr), h = Math.round(this.v.viewH * this.v.dpr);
    if (this.overlay!.width !== w || this.overlay!.height !== h) { this.overlay!.width = w; this.overlay!.height = h; }
    this.dx1 = -1; this.dx0 = 0;
  }

  /** Start showing page row `index` in a new tile backed by `canvas`. */
  setTile(id: number, index: number, canvas: Canvas): void {
    const t: Tile = { canvas, ctx: canvas.getContext("2d") as Ctx, index };
    this.tiles.set(id, t);
    this.paint(t);
  }

  /** Paint a tile again (no-op if it has been dropped since). */
  refreshTile(id: number): void {
    const t = this.tiles.get(id);
    if (t) this.paint(t);
  }

  /** The tile scrolled away. Zero its size so iOS frees the memory at once. */
  dropTile(id: number): void {
    const t = this.tiles.get(id);
    if (!t) return;
    t.canvas.width = t.canvas.height = 0;
    this.tiles.delete(id);
  }

  destroy(): void {
    // Zero-size canvases so iOS releases their memory immediately.
    for (const t of this.tiles.values()) t.canvas.width = t.canvas.height = 0;
    if (this.overlay) this.overlay.width = this.overlay.height = 0;
    this.tiles.clear();
  }

  // ---- stroke list ---------------------------------------------------------

  load(list: StrokeData[]): void {
    this.strokes = list.map(revive);
    this.byId = new Map(this.strokes.map((s) => [s.id, s]));
    this.repaint(-Infinity, Infinity);
  }

  insert(items: { index: number; stroke: StrokeData }[]): void {
    let min = Infinity, max = -Infinity;
    for (const it of items) {
      const s = revive(it.stroke);
      this.strokes.splice(Math.min(it.index, this.strokes.length), 0, s);
      this.byId.set(s.id, s);
      if (s.minY < min) min = s.minY;
      if (s.maxY > max) max = s.maxY;
    }
    this.repaint(min, max);
  }

  remove(ids: number[]): void {
    let min = Infinity, max = -Infinity;
    for (const id of ids) {
      const s = this.byId.get(id);
      if (!s) continue;
      this.byId.delete(id);
      this.strokes.splice(this.strokes.indexOf(s), 1);
      if (s.minY < min) min = s.minY;
      if (s.maxY > max) max = s.maxY;
    }
    this.repaint(min, max);
  }

  // ---- live stroke ---------------------------------------------------------

  /** Start a stroke at its first point. scrollTop aims the overlay. */
  begin(d: StrokeData, scrollTop: number): void {
    this.aim(scrollTop);
    this.cur = revive(d);
    this.tail(null);
  }

  /**
   * Append points. `tip` is flat [x, y, ...]: where the pencil really is, then
   * any predicted positions. It is drawn on the overlay until real ink
   * replaces it. Null draws no tip.
   */
  points(pts: number[], predicted: number[] | null): void {
    const s = this.cur;
    if (!s) return;
    const before = s.pts.length / 3;
    for (let i = 0; i < pts.length; i += 3) addPoint(s, pts[i], pts[i + 1], pts[i + 2]);
    const n = s.pts.length / 3;
    if (n > before && n >= 2) {
      // Segments [before, n) are now final. They depend on points before-2 .. n-1.
      let min = Infinity, max = -Infinity;
      for (let i = Math.max(0, before - 2) * 3 + 1; i < s.pts.length; i += 3) {
        if (s.pts[i] < min) min = s.pts[i];
        if (s.pts[i] > max) max = s.pts[i];
      }
      this.ink(s, Math.max(1, before), n, min - s.size, max + s.size);
    }
    if (predicted) this.tail(predicted);
  }

  /** Finish the stroke (keep = false throws it away, e.g. a second finger landed). */
  end(keep: boolean): void {
    const s = this.cur;
    this.cur = null;
    this.clearOverlay();
    if (!s) return;
    if (!keep) { this.repaint(s.minY, s.maxY); return; }
    // The closing half-segment, or a dot for a tap.
    const n = s.pts.length / 3;
    this.ink(s, n === 1 ? 1 : n, n + 1, s.minY, s.maxY);
    this.strokes.push(s);
    this.byId.set(s.id, s);
  }

  /** Eraser cursor; r = 0 hides it. */
  eraser(x: number, y: number, r: number, scrollTop: number): void {
    const o = this.octx;
    if (!o) return;
    this.aim(scrollTop);
    this.clearOverlay();
    if (!r) return;
    o.lineWidth = 1 / this.v.scale;
    o.strokeStyle = this.v.ink;
    o.beginPath();
    o.arc(x, y, r, 0, Math.PI * 2);
    o.stroke();
    const pad = r + 2 / this.v.scale;
    this.dx0 = x - pad; this.dy0 = y - pad; this.dx1 = x + pad; this.dy1 = y + pad;
  }

  // ---- drawing -------------------------------------------------------------

  private paint(t: Tile): void {
    const { v } = this;
    const pw = Math.round(v.tileW * v.dpr), ph = Math.round(v.tileH * v.dpr);
    if (!pw || !ph) return;
    if (t.canvas.width !== pw || t.canvas.height !== ph) { t.canvas.width = pw; t.canvas.height = ph; }
    const ctx = t.ctx, k = v.scale * v.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(k, 0, 0, k, 0, -t.index * v.tileH * v.dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const top = (t.index * v.tileH) / v.scale, bottom = top + v.tileH / v.scale;
    for (const s of this.strokes) {
      if (s.maxY < top || s.minY > bottom) continue;
      ctx.strokeStyle = ctx.fillStyle = s.color || v.ink;
      drawSegments(ctx, s, 1, s.pts.length / 3 + 1);
    }
    // A repaint in the middle of a stroke must keep the ink drawn so far.
    const c = this.cur;
    if (c && c.pts.length >= 6 && c.maxY >= top && c.minY <= bottom) {
      ctx.strokeStyle = ctx.fillStyle = c.color || v.ink;
      drawSegments(ctx, c, 1, c.pts.length / 3);
    }
  }

  /** Repaint every live tile touching the page-unit range [minY, maxY]. */
  private repaint(minY: number, maxY: number): void {
    const h = this.v.tileH / this.v.scale;
    for (const t of this.tiles.values()) {
      if (maxY < t.index * h || minY > (t.index + 1) * h) continue;
      this.paint(t);
    }
  }

  /** Draw segments [from, to) of a stroke into whichever live tiles they touch. */
  private ink(s: Stroke, from: number, to: number, minY: number, maxY: number): void {
    const h = this.v.tileH / this.v.scale;
    const a = Math.floor(minY / h), b = Math.floor(maxY / h);
    const color = s.color || this.v.ink;
    for (const t of this.tiles.values()) {
      if (t.index < a || t.index > b) continue;
      t.ctx.strokeStyle = t.ctx.fillStyle = color;
      drawSegments(t.ctx, s, from, to);
    }
  }

  private aim(scrollTop: number): void {
    const o = this.octx;
    if (!o) return;
    const k = this.v.scale * this.v.dpr;
    o.setTransform(k, 0, 0, k, 0, -scrollTop * this.v.dpr);
    o.lineCap = "round";
    o.lineJoin = "round";
  }

  private clearOverlay(): void {
    if (this.dx1 < this.dx0 || !this.octx) return;
    this.octx.clearRect(this.dx0, this.dy0, this.dx1 - this.dx0, this.dy1 - this.dy0);
    this.dx1 = -1; this.dx0 = 0;
  }

  /** The not-yet-final tip: last midpoint -> last point -> predicted points. */
  private tail(predicted: number[] | null): void {
    const o = this.octx, s = this.cur;
    if (!o || !s) return;
    const p = s.pts, len = p.length;
    const lx = p[len - 3], ly = p[len - 2];
    const w = widthAt(s.size, p[len - 1]);
    this.clearOverlay();
    o.strokeStyle = o.fillStyle = s.color || this.v.ink;
    let x0 = lx, y0 = ly, x1 = lx, y1 = ly;
    if (len === 3 && !(predicted && predicted.length)) {
      o.beginPath();
      o.arc(lx, ly, w / 2, 0, Math.PI * 2);
      o.fill();
    } else {
      o.lineWidth = w;
      o.beginPath();
      if (len >= 6) {
        const mx = (p[len - 6] + lx) / 2, my = (p[len - 5] + ly) / 2;
        o.moveTo(mx, my);
        if (mx < x0) x0 = mx; if (mx > x1) x1 = mx;
        if (my < y0) y0 = my; if (my > y1) y1 = my;
      } else {
        o.moveTo(lx, ly);
      }
      o.lineTo(lx, ly);
      if (predicted) {
        for (let i = 0; i < predicted.length; i += 2) {
          const x = predicted[i], y = predicted[i + 1];
          o.lineTo(x, y);
          if (x < x0) x0 = x; if (x > x1) x1 = x;
          if (y < y0) y0 = y; if (y > y1) y1 = y;
        }
      }
      o.stroke();
    }
    const pad = w + 2 / this.v.scale;
    this.dx0 = x0 - pad; this.dy0 = y0 - pad; this.dx1 = x1 + pad; this.dy1 = y1 + pad;
  }
}

function revive(d: StrokeData): Stroke {
  const s = newStroke(d.color, d.size, d.id);
  for (let i = 0; i + 2 < d.pts.length; i += 3) addPoint(s, d.pts[i], d.pts[i + 1], d.pts[i + 2]);
  return s;
}
