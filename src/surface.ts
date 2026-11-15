// The page side of the drawing surface: a natively scrolling column of canvas
// tiles. It owns layout and scrolling only. Pixels are the Renderer's job,
// which runs in a worker when possible (see renderer.ts for why).
//
// Why tiles: the page scrolls with the system's own scrolling, so finger
// scrolling has real momentum and never waits on JavaScript. Only tiles near
// the viewport exist, so memory stays bounded however long the note gets.

import { PAGE_W } from "./model";
import { Renderer } from "./renderer";

const TILE_H = 256; // CSS px. Small tiles keep each frame handed to the compositor small.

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

  /** CSS px per page unit. */
  scale = 1;
  dpr = 1;
  /** Cached so input handlers never have to read layout. */
  scrollTop = 0;
  viewW = 0;
  viewH = 0;
  ink = "#000";

  private worker: Worker | null = null;
  private tiles = new Map<number, { id: number; el: HTMLCanvasElement }>(); // by row index
  private nextId = 1;
  private contentH = 0;
  private syncQueued = false;
  private ro: ResizeObserver;

  /**
   * @param workerUrl script for the render worker, or null to draw on the page
   * @param maxY lowest ink on the page, in page units
   */
  constructor(private host: HTMLElement, workerUrl: string | null, private maxY: () => number) {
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
    this.scroller.removeEventListener("scroll", this.onScroll);
    this.r.destroy();
    this.worker?.terminate();
    this.tiles.clear();
    this.host.replaceChildren();
    this.host.classList.remove("handwrite-host");
  }

  private onScroll = (): void => {
    this.scrollTop = this.scroller.scrollTop;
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
    this.viewW = w;
    this.viewH = h;
    this.dpr = window.devicePixelRatio || 1;
    this.scale = w / PAGE_W;
    this.ink = getComputedStyle(this.host).color || "#000";
    this.content.style.setProperty("--handwrite-unit", this.scale + "px");
    this.pushView();
    this.fitContent();
    if (widthChanged && oldScale !== this.scale) this.scroller.scrollTop = (this.scrollTop * this.scale) / oldScale;
    this.scrollTop = this.scroller.scrollTop;
    this.syncTiles();
  }

  private pushView(): void {
    this.r.setView({
      scale: this.scale, dpr: this.dpr, ink: this.ink,
      tileW: this.viewW, tileH: TILE_H, viewW: this.viewW, viewH: this.viewH,
    });
  }

  /** Re-read the theme's ink colour; the renderer repaints if it changed. */
  refreshTheme(): void {
    const ink = getComputedStyle(this.host).color || "#000";
    if (ink === this.ink) return;
    this.ink = ink;
    this.pushView();
  }

  /** Make the page tall enough: everything written plus room to keep going. */
  fitContent(): void {
    const h = Math.ceil(Math.max(this.viewH * 1.5, this.maxY() * this.scale + this.viewH * 0.8));
    if (h !== this.contentH) {
      this.contentH = h;
      this.content.style.height = h + "px";
    }
  }

  /** Create tiles entering the viewport (plus a margin), drop those leaving. */
  syncTiles(): void {
    if (!this.viewW) return;
    const margin = 2;
    const first = Math.max(0, Math.floor(this.scrollTop / TILE_H) - margin);
    const last = Math.min(
      Math.ceil(this.contentH / TILE_H) - 1,
      Math.floor((this.scrollTop + this.viewH) / TILE_H) + margin,
    );
    for (const [i, t] of this.tiles) {
      if (i < first || i > last) {
        t.el.remove();
        this.r.dropTile(t.id);
        this.tiles.delete(i);
      }
    }
    const fresh: number[] = [];
    for (let i = first; i <= last; i++) {
      if (this.tiles.has(i)) continue;
      // Always a fresh canvas: it stays transparent until the renderer has
      // painted it, so a recycled tile can never flash stale ink.
      const el = document.createElement("canvas");
      el.className = "handwrite-tile";
      el.style.top = i * TILE_H + "px";
      el.style.height = TILE_H + "px";
      const id = this.nextId++;
      this.tiles.set(i, { id, el });
      this.tileBox.appendChild(el);
      this.r.setTile(id, i, this.give(el));
      fresh.push(id);
    }
    if (fresh.length && this.worker) {
      // A worker's first frame can land before the page has created the
      // canvas's layer, and is then lost. Tiles are created off-screen, so
      // painting them again two frames later is invisible and closes that gap.
      window.requestAnimationFrame(() => window.requestAnimationFrame(() => { for (const id of fresh) this.r.refreshTile(id); }));
    }
  }
}
