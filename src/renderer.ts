// Everything that touches canvas pixels. It has no DOM access, so the same
// class runs either on the page or inside a worker.
//
// Why a worker: the page itself is only allowed to present ~60 frames per
// second on iPad, even on a 120 Hz screen. A canvas owned by a worker is not
// part of that loop. Each time the worker finishes drawing, WebKit hands the
// result straight to the system compositor, which runs at the display's rate.

import { Ctx, Stroke, StrokeData, addPoint, drawSegments, drawStroke, newStroke, widthAt } from "./model";

type Canvas = HTMLCanvasElement | OffscreenCanvas;

export interface View {
  /** CSS px per page unit. */
  scale: number;
  dpr: number;
  /** Theme ink colour for strokes whose colour is "". */
  ink: string;
  /** Column pitch (CSS px; a tile may be narrower), tile height and viewport size. */
  tileW: number; tileH: number; viewW: number; viewH: number;
  /** Page width in CSS px; the last column is only as wide as what is left of it. */
  pageW: number;
}

/** Row `index`, column `col` of the page grid; `w` is its width in CSS px. */
interface Tile { canvas: Canvas; ctx: Ctx; index: number; col: number; w: number; }

export class Renderer {
  private v: View = { scale: 1, dpr: 1, ink: "#000", tileW: 0, tileH: 256, viewW: 0, viewH: 0, pageW: 0 };
  private strokes: Stroke[] = [];
  private byId = new Map<number, Stroke>();
  private tiles = new Map<number, Tile>(); // by tile id
  private overlay: Canvas | null = null;
  private octx: Ctx | null = null;
  private cur: Stroke | null = null;
  /** Selected strokes being dragged: left off the tiles, drawn on the overlay. */
  private lifted = new Set<number>();
  // Overlay area that needs clearing, in page units.
  private dx0 = 0; private dy0 = 0; private dx1 = -1; private dy1 = -1;

  // ---- setup ---------------------------------------------------------------

  setView(v: View): void {
    const resized = v.scale !== this.v.scale || v.tileW !== this.v.tileW || v.tileH !== this.v.tileH
      || v.dpr !== this.v.dpr || v.pageW !== this.v.pageW;
    const recolored = v.ink !== this.v.ink;
    this.v = v;
    if (this.overlay) this.sizeOverlay();
    // Tiles keep their row and column when the view is resized or zoomed (the
    // page moves their elements); only their width and contents change, so
    // they are resized and repainted here rather than re-created.
    if (resized) for (const t of this.tiles.values()) t.w = Math.max(0, Math.min(v.tileW, v.pageW - t.col * v.tileW));
    if (resized || recolored) for (const t of this.tiles.values()) this.paint(t);
  }

  setOverlay(canvas: Canvas): void {
    this.overlay = canvas;
    this.octx = canvas.getContext("2d")!;
    this.sizeOverlay();
  }

  private sizeOverlay(): void {
    const w = Math.round(this.v.viewW * this.v.dpr), h = Math.round(this.v.viewH * this.v.dpr);
    if (this.overlay!.width === w && this.overlay!.height === h) return;
    this.overlay!.width = w; this.overlay!.height = h;
    this.dx1 = -1; this.dx0 = 0;
  }

  /** Start showing page row `index`, column `col` (w CSS px wide) in a new tile backed by `canvas`. */
  setTile(id: number, index: number, col: number, w: number, canvas: Canvas): void {
    const t: Tile = { canvas, ctx: canvas.getContext("2d") as Ctx, index, col, w };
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

  /** Does nothing here; in a worker the reply tells the page that every earlier call has been drawn. */
  fence(_n: number): void { /* see worker.ts */ }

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

  /**
   * Start a stroke at its first point. (ox, oy) aims the overlay: where the
   * viewport's top-left corner is, in CSS px from the page's top-left corner.
   */
  begin(d: StrokeData, ox: number, oy: number): void {
    this.aim(ox, oy);
    this.cur = revive(d);
    if (this.cur.kind) this.flat(null);
    else this.tail(null);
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
    if (s.kind) { this.flat(predicted); return; }
    const n = s.pts.length / 3;
    if (n > before && n >= 2) {
      // Segments [before, n) are now final. They depend on points before-2 .. n-1.
      let min = Infinity, max = -Infinity, minX = Infinity, maxX = -Infinity;
      for (let i = Math.max(0, before - 2) * 3; i < s.pts.length; i += 3) {
        const x = s.pts[i], y = s.pts[i + 1];
        if (y < min) min = y;
        if (y > max) max = y;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
      }
      this.ink(s, Math.max(1, before), n, minX - s.size, min - s.size, maxX + s.size, max + s.size);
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
    if (s.kind) {
      // A flat stroke lived on the overlay. The pencil has lifted, so the
      // tiles under it may now be repainted.
      this.strokes.push(s);
      this.byId.set(s.id, s);
      this.repaint(s.minY, s.maxY);
      return;
    }
    // The closing half-segment, or a dot for a tap.
    const n = s.pts.length / 3;
    this.ink(s, n === 1 ? 1 : n, n + 1, s.minX, s.minY, s.maxX, s.maxY);
    this.strokes.push(s);
    this.byId.set(s.id, s);
  }

  /** Eraser ring (null) or pen hover preview in the current colour. Zero hides it. */
  cursor(x: number, y: number, r: number, color: string | null, ox: number, oy: number): void {
    const o = this.octx;
    if (!o) return;
    this.clearOverlay(); // use the previous transform, even after a scroll or zoom
    if (!r) return;
    this.aim(ox, oy);
    o.beginPath();
    o.arc(x, y, r, 0, Math.PI * 2);
    if (color === null) {
      o.lineWidth = 1 / this.v.scale;
      o.strokeStyle = this.v.ink;
      o.stroke();
    } else {
      o.globalAlpha = 0.5;
      o.fillStyle = color || this.v.ink;
      o.fill();
      o.globalAlpha = 1;
    }
    const pad = r + 2 / this.v.scale;
    this.dx0 = x - pad; this.dy0 = y - pad; this.dx1 = x + pad; this.dy1 = y + pad;
  }

  // ---- lasso ---------------------------------------------------------------

  /** Dashed lasso loop (flat [x, y, ...]) and/or selection box [x0, y0, x1, y1]; null hides. */
  marks(loop: number[] | null, box: number[] | null, ox: number, oy: number): void {
    if (!this.octx) return;
    this.clearOverlay(); // before re-aiming: the page may have scrolled since
    this.aim(ox, oy);
    if (loop) this.dashed(loop);
    if (box) this.dashed([box[0], box[1], box[2], box[1], box[2], box[3], box[0], box[3], box[0], box[1]]);
  }

  /**
   * Take these strokes off the tiles (they are about to be dragged); the
   * previously lifted ones go back. [] ends a drag.
   */
  lift(ids: number[]): void {
    let min = Infinity, max = -Infinity;
    for (const id of [...this.lifted, ...ids]) {
      const s = this.byId.get(id);
      if (!s) continue;
      if (s.minY < min) min = s.minY;
      if (s.maxY > max) max = s.maxY;
    }
    this.lifted = new Set(ids);
    this.repaint(min, max);
  }

  /** Draw the lifted strokes moved by (dx, dy), with the moved selection box. */
  drag(dx: number, dy: number, box: number[], ox: number, oy: number): void {
    const o = this.octx;
    if (!o) return;
    this.marks(null, box, ox, oy);
    o.save();
    o.translate(dx, dy);
    for (const s of this.strokes) if (this.lifted.has(s.id)) drawStroke(o, s, this.v.ink);
    o.restore();
  }

  /** Thin dashed polyline on the overlay. */
  private dashed(p: number[]): void {
    const o = this.octx!, u = 1 / this.v.scale;
    o.save();
    o.lineWidth = u;
    o.setLineDash([4 * u, 4 * u]);
    o.strokeStyle = this.v.ink;
    o.beginPath();
    o.moveTo(p[0], p[1]);
    let x0 = p[0], y0 = p[1], x1 = p[0], y1 = p[1];
    for (let i = 2; i < p.length; i += 2) {
      o.lineTo(p[i], p[i + 1]);
      if (p[i] < x0) x0 = p[i]; if (p[i] > x1) x1 = p[i];
      if (p[i + 1] < y0) y0 = p[i + 1]; if (p[i + 1] > y1) y1 = p[i + 1];
    }
    o.stroke();
    o.restore();
    this.dirty(x0 - 2 * u, y0 - 2 * u, x1 + 2 * u, y1 + 2 * u);
  }

  // ---- drawing -------------------------------------------------------------

  private paint(t: Tile): void {
    const { v } = this;
    const pw = Math.round(t.w * v.dpr), ph = Math.round(v.tileH * v.dpr);
    if (!pw || !ph) return;
    if (t.canvas.width !== pw || t.canvas.height !== ph) { t.canvas.width = pw; t.canvas.height = ph; }
    const ctx = t.ctx, k = v.scale * v.dpr;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(k, 0, 0, k, -t.col * v.tileW * v.dpr, -t.index * v.tileH * v.dpr);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const top = (t.index * v.tileH) / v.scale, bottom = top + v.tileH / v.scale;
    const left = (t.col * v.tileW) / v.scale, right = left + t.w / v.scale;
    for (const s of this.strokes) {
      if (s.maxY < top || s.minY > bottom || s.maxX < left || s.minX > right || this.lifted.has(s.id)) continue;
      drawStroke(ctx, s, v.ink);
    }
    // A repaint in the middle of a stroke must keep the ink drawn so far
    // (flat strokes are on the overlay until they end).
    const c = this.cur;
    if (c && !c.kind && c.pts.length >= 6 && c.maxY >= top && c.minY <= bottom && c.maxX >= left && c.minX <= right) {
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
  private ink(s: Stroke, from: number, to: number, minX: number, minY: number, maxX: number, maxY: number): void {
    const h = this.v.tileH / this.v.scale, cw = this.v.tileW / this.v.scale;
    const a = Math.floor(minY / h), b = Math.floor(maxY / h);
    const c0 = Math.floor(minX / cw), c1 = Math.floor(maxX / cw);
    const color = s.color || this.v.ink;
    for (const t of this.tiles.values()) {
      if (t.index < a || t.index > b || t.col < c0 || t.col > c1) continue;
      t.ctx.strokeStyle = t.ctx.fillStyle = color;
      drawSegments(t.ctx, s, from, to);
    }
  }

  private aim(ox: number, oy: number): void {
    const o = this.octx;
    if (!o) return;
    const k = this.v.scale * this.v.dpr;
    o.setTransform(k, 0, 0, k, -ox * this.v.dpr, -oy * this.v.dpr);
    o.lineCap = "round";
    o.lineJoin = "round";
  }

  /** Grow the overlay area that the next clear must cover (page units). */
  private dirty(x0: number, y0: number, x1: number, y1: number): void {
    if (this.dx1 < this.dx0) { this.dx0 = x0; this.dy0 = y0; this.dx1 = x1; this.dy1 = y1; return; }
    this.dx0 = Math.min(this.dx0, x0); this.dy0 = Math.min(this.dy0, y0);
    this.dx1 = Math.max(this.dx1, x1); this.dy1 = Math.max(this.dy1, y1);
  }

  /**
   * The whole of a live flat stroke, plus its tip, on the overlay. It cannot be
   * added to tiles a segment at a time (see drawFlat), so it is redrawn whole.
   */
  private flat(tip: number[] | null): void {
    const o = this.octx, s = this.cur;
    if (!o || !s) return;
    this.clearOverlay();
    drawStroke(o, s, this.v.ink, tip);
    let x0 = s.minX, y0 = s.minY, x1 = s.maxX, y1 = s.maxY;
    if (tip) {
      for (let i = 0; i < tip.length; i += 2) {
        x0 = Math.min(x0, tip[i] - s.size); x1 = Math.max(x1, tip[i] + s.size);
        y0 = Math.min(y0, tip[i + 1] - s.size); y1 = Math.max(y1, tip[i + 1] + s.size);
      }
    }
    const pad = 2 / this.v.scale;
    this.dirty(x0 - pad, y0 - pad, x1 + pad, y1 + pad);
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
  const s = newStroke(d.color, d.size, d.kind, d.id);
  for (let i = 0; i + 2 < d.pts.length; i += 3) addPoint(s, d.pts[i], d.pts[i + 1], d.pts[i + 2]);
  return s;
}
