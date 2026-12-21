// A pinch can reveal ink well beyond the tiles currently in memory. Show one
// viewport-sized crop of the strokes over the scroller, independent of both
// native scrolling and the worker's asynchronously presented canvas layers.
import { Stroke, drawFlat, drawStroke } from "./model";

const OVERSCAN = 1.6; // 30% spare on each edge

export interface Extent {
  offX: number; offY: number; rightPx: number;
  w: number; h: number; pageLeft: number;
}

/** The paper and ink share page (0, 0), even on an infinite canvas. */
export function sizePaper(el: HTMLElement, { w, h, offX, offY }: Extent, scale: number, zoom: number): void {
  const c = el.style;
  c.width = w + "px";
  c.height = h + "px";
  c.setProperty("--handwrite-unit", scale + "px");
  c.setProperty("--handwrite-zoom", String(zoom));
  c.backgroundPosition = offX || offY ? `${-offX}px ${-offY}px` : "";
}

export class ZoomPreview {
  private layer: HTMLDivElement;
  private paper: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  // Top left (page units) and pixels per page unit of the cached ink.
  private x = 0;
  private y = 0;
  private resolution = 0;
  private paintedScale = 0;

  constructor(host: HTMLElement, private width: number, private height: number, dpr: number) {
    this.layer = host.appendChild(document.createElement("div"));
    this.layer.className = "handwrite-preview";
    this.paper = this.layer.appendChild(document.createElement("div"));
    this.paper.className = "handwrite-content";
    this.canvas = this.paper.appendChild(document.createElement("canvas"));
    // Include a margin for zooming out. Bound memory independently of the
    // note size, and stay below WebKit's canvas limits even on large iPads.
    const k = Math.min(dpr * OVERSCAN, 3072 / Math.max(width, height));
    this.canvas.width = Math.ceil(width * k);
    this.canvas.height = Math.ceil(height * k);
  }

  show(ext: Extent, scale: number, zoom: number, ox: number, oy: number, strokes: Stroke[], ink: string): void {
    sizePaper(this.paper, ext, scale, zoom);
    this.paper.style.transform = `translate(${ext.offX - ox}px, ${ext.offY - oy}px)`;
    if (!strokes.length) return;

    // Reuse the bitmap while it covers the view. Only redraw when the pinch
    // exposes new ground or has magnified the ink enough to need more detail.
    const c = this.canvas, r = this.resolution;
    const x = ox / scale, y = oy / scale;
    if (!r || x < this.x || y < this.y || x + this.width / scale > this.x + c.width / r
        || y + this.height / scale > this.y + c.height / r || scale > 2 * this.paintedScale) {
      this.paintedScale = scale;
      const k = this.resolution = scale * c.width / (OVERSCAN * this.width);
      this.x = x - (c.width / k - this.width / scale) / 2;
      this.y = y - (c.height / k - this.height / scale) / 2;
      const right = this.x + c.width / k, bottom = this.y + c.height / k;
      const ctx = c.getContext("2d")!;
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, c.width, c.height);
      ctx.setTransform(k, 0, 0, k, -this.x * k, -this.y * k);
      ctx.lineCap = ctx.lineJoin = "round";
      for (const s of strokes) {
        if (s.maxX < this.x || s.minX > right || s.maxY < this.y || s.minY > bottom) continue;
        // Uniform ink (e.g. ballpoint) follows exactly the same midpoints
        // as a single path. Avoid a canvas stroke call for every point while
        // pinching. Pressure and translucent ink use their normal renderer.
        if (!s.kind && nominalWidth(s)) {
          ctx.strokeStyle = ctx.fillStyle = s.color || ink;
          drawFlat(ctx, s, null);
        } else drawStroke(ctx, s, ink);
      }
    }
    const tx = this.x * scale - ext.offX, ty = this.y * scale - ext.offY;
    c.style.transform = `translate(${tx}px, ${ty}px) scale(${scale / this.resolution})`;
  }

  destroy(): void {
    this.layer.remove();
    this.canvas.width = this.canvas.height = 0;
  }
}

function nominalWidth(s: Stroke): boolean {
  for (let i = 2; i < s.pts.length; i += 3) if (s.pts[i] !== 1) return false;
  return true;
}
