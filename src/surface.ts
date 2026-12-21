// The page side of the drawing surface: a natively scrolling column of canvas
// tiles. The Renderer paints the tiles in a worker when possible. A separate
// preview covers them while zooming (see zoom-preview.ts).
//
// Why tiles: the page scrolls with the system's own scrolling, so finger
// scrolling has real momentum and never waits on JavaScript. Only tiles near
// the viewport exist, so memory stays bounded however long the note gets.

import { bounds } from "./lasso";
import { PAGE_W, Stroke } from "./model";
import { Extent, ZoomPreview, sizePaper } from "./zoom-preview";
import { Renderer } from "./renderer";

const TILE_H = 256; // CSS px. Small tiles keep each frame handed to the compositor small.
export const ZOOM_MIN = 0.5, ZOOM_MAX = 4;

export type Mode = "worker" | "page";

/** A Renderer living in a worker: every method call becomes a message. */
function remote(worker: Worker): Renderer {
  return new Proxy({}, {
    get: (_target, method: string) => (...args: unknown[]) => {
      const canvases = args.filter((a) => a instanceof OffscreenCanvas) as Transferable[];
      worker.postMessage({ m: method, a: args }, canvases);
    },
  }) as Renderer;
}

export class Surface {
  readonly scroller: HTMLDivElement;
  readonly content: HTMLDivElement;
  private tileBox: HTMLDivElement;
  readonly r: Renderer;
  readonly mode: Mode;

  /** View magnification; 1 fits the page width to the view. Not saved with the note. */
  zoom = 1;
  /** "infinite": the canvas grows in every direction; otherwise a PAGE_W wide page growing down. */
  infinite = false;
  /**
   * Page coordinate at the content box's top-left corner (page units), and
   * the same in whole CSS px. 0 on a page unless old ink lies left or above.
   * Cached so converting pointer positions costs one addition.
   */
  originX = 0;
  originY = 0;
  private offX = 0;
  private offY = 0;
  /** Right edge of the canvas, CSS px from page x = 0. */
  private rightPx = 0;
  /** CSS px per page unit. */
  scale = 1;
  dpr = 1;
  /** Cached so input handlers never have to read layout. */
  scrollTop = 0;
  scrollLeft = 0;
  /** Gap left of the page when it is narrower than the view (it is centred). */
  pageLeft = 0;
  /** Width of a tile column: the view, or the page if that is narrower. */
  colW = 0;
  viewW = 0;
  viewH = 0;
  ink = "#000";

  private worker: Worker | null = null;
  private tiles = new Map<string, { id: number; el: HTMLCanvasElement; row: number; col: number }>(); // by "row,col"
  private nextId = 1;
  private contentH = 0;
  private fitKey = "";
  private syncQueued = false;
  private ro: ResizeObserver;
  private inkBounds: number[] | null = null;
  private preview: ZoomPreview | null = null;
  private pinching = false;
  private fenceTimer = 0;
  private fenceN = 0;

  /**
   * @param workerUrl script for the render worker, or null to draw on the page
   * @param strokes current ink, for the canvas extent and pinch preview
   */
  constructor(private host: HTMLElement, workerUrl: string | null, private strokes: () => Stroke[]) {
    host.classList.add("handwrite-host");
    this.scroller = host.appendChild(document.createElement("div"));
    this.scroller.className = "handwrite-scroller";
    this.content = this.scroller.appendChild(document.createElement("div"));
    this.content.className = "handwrite-content";
    // Tiles live in their own zero-height box beside the spacer that gives the
    // page its height. Measured on iOS WebKit: if the tiles are children of an
    // element that repaints or resizes, every such change blanks the
    // worker-driven canvases. Kept apart like this, nothing does.
    this.tileBox = this.scroller.appendChild(document.createElement("div"));
    this.tileBox.className = "handwrite-tiles";
    const overlay = host.appendChild(document.createElement("canvas"));
    overlay.className = "handwrite-overlay";

    if (workerUrl && typeof Worker !== "undefined" && "transferControlToOffscreen" in overlay) {
      try { this.worker = new Worker(workerUrl); } catch { /* blocked: draw on the page instead */ }
    }
    this.worker?.addEventListener("message", this.onWorkerMessage);
    this.r = this.worker ? remote(this.worker) : new Renderer();
    this.mode = this.worker ? "worker" : "page";
    this.r.setOverlay(this.give(overlay));

    this.scroller.addEventListener("scroll", this.onScroll, { passive: true });
    this.ro = new ResizeObserver(() => this.layout());
    this.ro.observe(host);
    this.layout();
  }

  /** In worker mode a canvas is handed over for good; the page keeps only the element. */
  private give(el: HTMLCanvasElement): HTMLCanvasElement | OffscreenCanvas {
    return this.worker ? el.transferControlToOffscreen() : el;
  }

  destroy(): void {
    this.ro.disconnect();
    this.viewW = 0; // ignore queued scroll callbacks
    this.clearPreview();
    this.worker?.removeEventListener("message", this.onWorkerMessage);
    this.scroller.removeEventListener("scroll", this.onScroll);
    this.r.destroy();
    this.worker?.terminate();
    this.tiles.clear();
    this.host.replaceChildren();
    this.host.classList.remove("handwrite-host");
  }

  /** Where the viewport's top-left corner is, in CSS px from the page's top-left corner. */
  get ox(): number { return this.scrollLeft - this.pageLeft + this.offX; }
  get oy(): number { return this.scrollTop + this.offY; }

  /** Scroll so page (0, 0) is at the view's top-left corner, as a page note opens. */
  home(): void {
    this.scroller.scrollLeft = -this.offX;
    this.scroller.scrollTop = -this.offY;
    this.readScroll();
    this.syncTiles();
  }

  private onScroll = (): void => {
    this.scrollTop = this.scroller.scrollTop;
    this.scrollLeft = this.scroller.scrollLeft;
    if (this.preview && !this.pinching) this.showPreview(this.zoom, this.ox, this.oy);
    if (this.syncQueued) return;
    this.syncQueued = true;
    window.requestAnimationFrame(() => {
      this.syncQueued = false;
      this.syncTiles();
    });
  };

  /** Recompute sizes after the view changes size (rotation, sidebar, etc.). */
  layout(): void {
    const w = this.scroller.clientWidth;
    const h = this.scroller.clientHeight;
    if (!w || !h) return; // hidden tab
    const oldScale = this.scale;
    const widthChanged = w !== this.viewW;
    if (widthChanged || h !== this.viewH) this.clearPreview();
    const x = this.ox / oldScale, y = this.oy / oldScale; // page point at the view's top-left
    this.viewW = w;
    this.viewH = h;
    this.dpr = window.devicePixelRatio || 1;
    this.ink = getComputedStyle(this.host).color || "#000";
    this.rescale();
    if (widthChanged && oldScale !== this.scale) {
      this.scroller.scrollTop = y * this.scale - this.offY;
      this.scroller.scrollLeft = x * this.scale - this.offX + this.pageLeft;
    }
    this.readScroll();
    this.syncTiles();
  }

  private readScroll(): void {
    this.scrollTop = this.scroller.scrollTop;
    this.scrollLeft = this.scroller.scrollLeft;
  }

  private columnWidth(scale: number): number {
    return Math.min(this.viewW, Math.round(PAGE_W * scale));
  }

  /** Apply zoom and view width: scale, page box, tile grid. */
  private rescale(): void {
    this.scale = (this.zoom * this.viewW) / PAGE_W;
    // Columns are a page wide, or a view wide when zoomed in. They do not
    // depend on the canvas extent, so growing the canvas never resizes a tile.
    this.colW = this.columnWidth(this.scale);
    this.fitContent();
  }

  /**
   * Zoom to z, keeping the page point under (fx, fy) (client px; default the
   * view's centre) where it is on screen. Not for use while the pencil is down.
   */
  setZoom(z: number, fx?: number, fy?: number): void {
    z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
    if (z === this.zoom || !this.viewW) return;
    const rect = this.scroller.getBoundingClientRect();
    const vx = fx === undefined ? this.viewW / 2 : fx - rect.left;
    const vy = fy === undefined ? this.viewH / 2 : fy - rect.top;
    const { ext, left, top } = this.zoomPosition(z, vx, vy);
    // For buttons and wheel events, prepare the preview before telling the
    // worker to resize any canvases that may still be visible.
    if (this.worker && !this.pinching) this.showPreview(z, left + ext.offX - ext.pageLeft, top + ext.offY, ext);
    this.pinching = false;
    this.zoom = z;
    this.rescale();
    this.scroller.scrollLeft = left;
    this.scroller.scrollTop = top;
    this.readScroll();
    this.syncTiles();
    if (!this.worker) { this.clearPreview(); return; }

    // Keep exactly one copy of the ink visible (including translucent strokes)
    // until the refreshed worker tiles have reached the compositor.
    // Native scroll coordinates can be rounded to whole pixels.
    if (left !== this.scrollLeft || top !== this.scrollTop) this.showPreview(z, this.ox, this.oy);
    const n = ++this.fenceN;
    window.requestAnimationFrame(() => window.requestAnimationFrame(() => {
      if (n === this.fenceN) this.r.fence(n);
    }));
    window.clearTimeout(this.fenceTimer);
    this.fenceTimer = window.setTimeout(() => this.finishZoom(n), 500);
  }

  /** Pinch and commit must agree even when the page is centred or hits an edge. */
  private zoomPosition(z: number, vx: number, vy: number) {
    const k = z / this.zoom;
    const ext = this.extent(z * this.viewW / PAGE_W);
    const left = (vx + this.ox) * k - vx - ext.offX + ext.pageLeft;
    const top = (vy + this.oy) * k - vy - ext.offY;
    return {
      ext,
      left: Math.max(0, Math.min(ext.w - this.viewW, left)),
      top: Math.max(0, Math.min(ext.h - this.viewH, top)),
    };
  }

  previewZoom(k: number, vx: number, vy: number): void {
    this.pinching = true;
    const z = this.zoom * k;
    const { ext, left, top } = this.zoomPosition(z, vx, vy);
    this.showPreview(z, left + ext.offX - ext.pageLeft, top + ext.offY, ext);
  }

  cancelPinch(): void {
    this.pinching = false;
    // A previous zoom may still be waiting for the worker.
    if (this.fenceTimer) this.showPreview(this.zoom, this.ox, this.oy);
    else this.clearPreview();
  }

  private showPreview(z: number, ox: number, oy: number, ext = this.extent(this.scale)): void {
    this.preview ??= new ZoomPreview(this.host, this.viewW, this.viewH, this.dpr);
    this.preview.show(ext, z * this.viewW / PAGE_W, z, ox, oy, this.strokes(), this.ink);
  }

  private onWorkerMessage = (e: MessageEvent<{ fence?: number } | boolean>): void => {
    const n = typeof e.data === "object" ? e.data.fence : undefined;
    if (n === undefined || n !== this.fenceN) return;
    // The tiles are drawn, but their frames reach the screen outside the
    // page's render loop. Frame counting alone is a thin margin at 120 Hz, so
    // also wait a fixed time. The preview shows the same ink, so holding it a
    // little longer costs nothing; dropping it early flashes blank tiles.
    window.setTimeout(() => window.requestAnimationFrame(() => this.finishZoom(n)), 80);
  };

  private finishZoom(n: number): void {
    if (n !== this.fenceN) return;
    window.clearTimeout(this.fenceTimer);
    this.fenceTimer = 0;
    if (!this.pinching) this.clearPreview();
  }

  /** Also called before editing so an old preview can never cover fresh ink. */
  clearPreview(): void {
    if (!this.preview) return;
    ++this.fenceN;
    window.clearTimeout(this.fenceTimer);
    this.fenceTimer = 0;
    this.pinching = false;
    this.preview.destroy();
    this.preview = null;
  }

  private dropTile(key: string, t: { id: number; el: HTMLCanvasElement }): void {
    t.el.remove();
    this.r.dropTile(t.id);
    this.tiles.delete(key);
  }

  /** The last column is only as wide as what is left of the canvas, so no tile sticks out and widens the scroll area. */
  private tileW(col: number): number {
    return Math.min(this.colW, this.rightPx - col * this.colW);
  }

  private pushView(): void {
    this.r.setView({
      scale: this.scale, dpr: this.dpr, ink: this.ink,
      tileW: this.colW, tileH: TILE_H, viewW: this.viewW, viewH: this.viewH,
      // An infinite canvas ends on a column boundary, so no tile is ever cut
      // short; a constant here keeps the renderer from repainting as it grows.
      pageW: this.infinite ? 1e9 : this.rightPx,
    });
  }

  /** Re-read the theme's ink colour; the renderer repaints if it changed. */
  refreshTheme(): void {
    const ink = getComputedStyle(this.host).color || "#000";
    if (ink === this.ink) return;
    this.clearPreview();
    this.ink = ink;
    this.pushView();
  }

  /**
   * Size the canvas to everything written plus room to keep going. Called
   * after a committed change, load, zoom or resize; never while the pencil is
   * down. Page: PAGE_W wide, growing down, widened only to show ink that lies
   * outside (from when the note was infinite). Infinite: ink plus 0.8 of a
   * view on every side, always including (0, 0) to (PAGE_W, one view).
   */
  fitContent(): void {
    if (!this.viewW) return;
    const strokes = this.strokes();
    this.inkBounds = strokes.length ? bounds(strokes) : null;
    const ext = this.extent(this.scale);
    const { offX, offY, rightPx, h, pageLeft } = ext;
    const key = [this.scale, this.colW, rightPx, offX, offY, h, pageLeft, this.infinite].join();
    if (key === this.fitKey) return;
    this.fitKey = key;
    this.applyExtent(ext);
  }

  /** Uses cached ink bounds so a moving pinch never scans the note for layout. */
  private extent(s: number): Extent {
    const b = this.inkBounds, colW = this.columnWidth(s);
    const [minX, minY, maxX, maxY] = b ?? [0, 0, 0, 0];
    // A page ignores ink that only pokes past its edge (a pen's width at the
    // border did so before infinite canvases existed); real ink outside widens it.
    const over = (v: number): number => (v < -50 ? v : 0);
    let left = over(minX), top = over(minY);
    let right = maxX > PAGE_W + 50 ? maxX : PAGE_W;
    const bottomPx = Math.max(this.viewH * 1.5, maxY * s + this.viewH * 0.8);
    if (this.infinite) {
      const roomX = (0.8 * this.viewW) / s, roomY = (0.8 * this.viewH) / s;
      // Half-view steps, so the origin moves rarely, not with every stroke that creeps left or up.
      const stepX = (0.5 * this.viewW) / s, stepY = (0.5 * this.viewH) / s;
      if (b) {
        left = Math.min(0, Math.floor((minX - roomX) / stepX) * stepX);
        top = Math.min(0, Math.floor((minY - roomY) / stepY) * stepY);
      }
      right = Math.max(right, left + this.viewW / s, maxX + roomX);
    }
    const offX = Math.round(left * s), offY = Math.round(top * s);
    const rightPx = this.infinite
      ? Math.ceil(Math.round(right * s) / colW) * colW // whole columns
      : Math.round(right * s);
    const w = rightPx - offX, h = Math.ceil(bottomPx) - offY;
    const pageLeft = Math.max(0, Math.floor((this.viewW - w) / 2));
    return { offX, offY, rightPx, w, h, pageLeft };
  }

  /**
   * Resize the spacer and move the tile box so page (0, 0) sits at
   * (pageLeft - offX, -offY) in scroll-content px. Tiles are placed relative
   * to the box by their page position, so when the origin moves they are
   * neither re-created nor repainted: the box, the paper and the scroll
   * position all shift by the same pixels in this one task, and nothing moves
   * on screen. Untested on iPad: CLAUDE.md fact 4 says worker canvases on iOS
   * 18.0 can blank when their container repaints or resizes; moving the tile
   * box is a new kind of change and needs a device to confirm.
   */
  private applyExtent(ext: Extent): void {
    const { offX, offY, rightPx, h, pageLeft } = ext;
    this.originX = offX / this.scale;
    this.originY = offY / this.scale;
    const dx = pageLeft - offX - (this.pageLeft - this.offX), dy = this.offY - offY;
    this.offX = offX; this.offY = offY; this.rightPx = rightPx;
    this.contentH = h; this.pageLeft = pageLeft;
    sizePaper(this.content, ext, this.scale, this.zoom);
    this.content.style.marginLeft = pageLeft + "px";
    this.tileBox.style.left = pageLeft - offX + "px";
    this.tileBox.style.top = -offY + "px";
    // Whole pixels, so tiles sit on the pixel grid and the paper lines up with
    // the ink. Existing tiles keep their row and column and are moved and
    // resized in place (the renderer repaints them in setView if the scale
    // changed); a new canvas would show blank in worker mode until its first
    // frame lands. Only columns that no longer exist go.
    for (const [key, t] of this.tiles) {
      const tw = this.tileW(t.col);
      if (tw <= 0 || (t.col + 1) * this.colW <= offX) { this.dropTile(key, t); continue; }
      t.el.style.left = t.col * this.colW + "px";
      t.el.style.width = tw + "px";
    }
    this.pushView();
    if (dx || dy) {
      this.scroller.scrollLeft = this.scrollLeft + dx;
      this.scroller.scrollTop = this.scrollTop + dy;
      this.readScroll();
    }
  }

  /** Create tiles entering the viewport (plus a margin), drop those leaving. */
  syncTiles(): void {
    if (!this.viewW) return;
    const margin = 2;
    // Rows and columns are page positions (negative left of or above page
    // (0, 0)), limited to the canvas extent.
    const y = this.oy;
    const first = Math.max(Math.floor(this.offY / TILE_H), Math.floor(y / TILE_H) - margin);
    const last = Math.min(
      Math.ceil((this.offY + this.contentH) / TILE_H) - 1,
      Math.floor((y + this.viewH) / TILE_H) + margin,
    );
    // Columns are a viewport wide, so at most two are visible; a neighbour is
    // made only once it is within half a column, which keeps memory down.
    const x = this.ox, half = this.colW / 2;
    const c0 = Math.max(Math.floor(this.offX / this.colW), Math.floor((x - half) / this.colW));
    const c1 = Math.min(Math.ceil(this.rightPx / this.colW) - 1, Math.floor((x + this.viewW + half) / this.colW));
    for (const [key, t] of this.tiles) {
      if (t.row < first || t.row > last || t.col < c0 || t.col > c1) this.dropTile(key, t);
    }
    const fresh: number[] = [];
    for (let i = first; i <= last; i++) {
      for (let c = c0; c <= c1; c++) {
        const key = i + "," + c;
        if (this.tiles.has(key)) continue;
        const w = this.tileW(c);
        // Always a fresh canvas: it stays transparent until the renderer has
        // painted it, so a recycled tile can never flash stale ink.
        const el = document.createElement("canvas");
        el.className = "handwrite-tile";
        el.style.top = i * TILE_H + "px";
        el.style.left = c * this.colW + "px";
        el.style.width = w + "px";
        el.style.height = TILE_H + "px";
        const id = this.nextId++;
        this.tiles.set(key, { id, el, row: i, col: c });
        this.tileBox.appendChild(el);
        this.r.setTile(id, i, c, w, this.give(el));
        fresh.push(id);
      }
    }
    if (fresh.length && this.worker) {
      // A worker's first frame can land before the page has created the
      // canvas's layer, and is then lost. Tiles are created off-screen, so
      // painting them again two frames later is invisible and closes that gap.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => { for (const id of fresh) this.r.refreshTile(id); }));
    }
  }
}
