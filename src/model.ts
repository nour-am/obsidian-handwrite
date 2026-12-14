// Stroke data and the on-disk format.
//
// All geometry lives in "page units": the page is always PAGE_W units wide and
// is scaled to fit whatever width the view has. That keeps a note looking the
// same in portrait, landscape, and on desktop.

export const PAGE_W = 1000;

/** Works for both on-page canvases and worker (offscreen) canvases. */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;

/**
 * How a stroke is painted. "" is opaque ink drawn segment by segment (pen,
 * ballpoint, brush: they differ only in the width factors stored per point).
 * "pencil" and "marker" are translucent, even-width "flat" strokes.
 */
export type Kind = "" | "pencil" | "marker";

/** The part of a stroke that is saved and sent to the renderer. */
export interface StrokeData { id: number; color: string; size: number; kind: Kind; pts: number[]; }

export interface Stroke {
  /** Unique within the open note; not saved. */
  id: number;
  /** CSS colour, or "" for the theme's default ink colour. */
  color: string;
  /** Nominal width in page units. */
  size: number;
  kind: Kind;
  /** Flat [x, y, w, x, y, w, ...]. w scales the nominal width (1 = nominal). */
  pts: number[];
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

let nextId = 1;

export function newStroke(color: string, size: number, kind: Kind = "", id = nextId++): Stroke {
  return { id, color, size, kind, pts: [], minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
}

/** Width of the ink at a point. Shared by live drawing and redraws. */
export function widthAt(size: number, w: number): number {
  return size * w;
}

export function addPoint(s: Stroke, x: number, y: number, w: number): void {
  // Snap to the precision the file stores, so ink looks identical after a reload.
  x = Math.round(x * 10) / 10;
  y = Math.round(y * 10) / 10;
  w = Math.round(Math.min(2, Math.max(0.2, w)) * 100) / 100;
  s.pts.push(x, y, w);
  const pad = s.size; // max half-width is 1.0 * size
  if (x - pad < s.minX) s.minX = x - pad;
  if (y - pad < s.minY) s.minY = y - pad;
  if (x + pad > s.maxX) s.maxX = x + pad;
  if (y + pad > s.maxY) s.maxY = y + pad;
}

/**
 * Trace segments [from, to) of a stroke onto a context whose transform already
 * maps page units to pixels. Segment i joins the midpoints around point i with
 * a quadratic curve through it, which is what makes the line look smooth.
 * Segment indices run 1..n (n = point count); segment n is the closing tail.
 */
export function drawSegments(ctx: Ctx, s: Stroke, from: number, to: number): void {
  const p = s.pts;
  const n = p.length / 3;
  if (n === 0) return;
  if (n === 1) {
    if (from <= 1 && to > 1) {
      ctx.beginPath();
      ctx.arc(p[0], p[1], widthAt(s.size, p[2]) / 2, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  // One path per segment, in both live drawing and repaints, so a repainted
  // page is pixel-identical to what was drawn live (no visible "pop").
  for (let i = Math.max(1, from); i < to && i <= n; i++) {
    const a = (i - 1) * 3; // point i-1
    ctx.beginPath();
    if (i === n) {
      // closing tail: last midpoint -> last point
      const b = (n - 2) * 3;
      ctx.lineWidth = widthAt(s.size, p[a + 2]);
      ctx.moveTo((p[b] + p[a]) / 2, (p[b + 1] + p[a + 1]) / 2);
      ctx.lineTo(p[a], p[a + 1]);
    } else {
      const c = i * 3; // point i
      const ex = (p[a] + p[c]) / 2, ey = (p[a + 1] + p[c + 1]) / 2;
      ctx.lineWidth = widthAt(s.size, (p[a + 2] + p[c + 2]) / 2);
      if (i === 1) {
        ctx.moveTo(p[0], p[1]);
        ctx.lineTo(ex, ey);
      } else {
        const b = (i - 2) * 3;
        ctx.moveTo((p[b] + p[a]) / 2, (p[b + 1] + p[a + 1]) / 2);
        ctx.quadraticCurveTo(p[a], p[a + 1], ex, ey);
      }
    }
    ctx.stroke();
  }
}

const ALPHA: Record<Kind, number> = { "": 1, pencil: 0.7, marker: 0.35 };

/**
 * Trace a whole flat stroke as ONE path, then any `tip` points ([x, y, ...]).
 * Translucent ink cannot be drawn a segment at a time like drawSegments: the
 * overlapping round joints would show as dark beads. Same curve geometry as
 * drawSegments (quadratics through the midpoints), constant width.
 */
export function drawFlat(ctx: Ctx, s: Stroke, tip: number[] | null): void {
  const p = s.pts;
  const n = p.length / 3;
  if (n === 0) return;
  ctx.lineWidth = s.size;
  ctx.beginPath();
  if (n === 1 && !(tip && tip.length)) {
    ctx.arc(p[0], p[1], s.size / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  ctx.moveTo(p[0], p[1]);
  if (n >= 2) ctx.lineTo((p[0] + p[3]) / 2, (p[1] + p[4]) / 2);
  for (let i = 1; i < n - 1; i++) {
    const a = i * 3, c = a + 3;
    ctx.quadraticCurveTo(p[a], p[a + 1], (p[a] + p[c]) / 2, (p[a + 1] + p[c + 1]) / 2);
  }
  ctx.lineTo(p[n * 3 - 3], p[n * 3 - 2]);
  if (tip) for (let i = 0; i < tip.length; i += 2) ctx.lineTo(tip[i], tip[i + 1]);
  ctx.stroke();
}

/**
 * Paint a whole stroke in `ink` if it has no colour of its own. Every full
 * paint (tiles, embeds, the lasso's moving copy) goes through here so all
 * routes agree. Leaves the context's style as it found it, apart from colour.
 */
export function drawStroke(ctx: Ctx, s: Stroke, ink: string, tip: number[] | null = null): void {
  ctx.strokeStyle = ctx.fillStyle = s.color || ink;
  if (!s.kind) { drawSegments(ctx, s, 1, s.pts.length / 3 + 1); return; }
  ctx.save();
  ctx.globalAlpha = ALPHA[s.kind];
  if (s.kind === "marker") ctx.lineCap = "butt"; // a highlighter's flat ends
  drawFlat(ctx, s, tip);
  ctx.restore();
}

/** True if any part of the stroke passes within r of (x, y). */
export function hitStroke(s: Stroke, x: number, y: number, r: number): boolean {
  if (x < s.minX - r || x > s.maxX + r || y < s.minY - r || y > s.maxY + r) return false;
  const p = s.pts;
  const rr = (r + s.size / 2) ** 2;
  if (p.length === 3) return (p[0] - x) ** 2 + (p[1] - y) ** 2 <= rr;
  for (let i = 3; i < p.length; i += 3) {
    const ax = p[i - 3], ay = p[i - 2], bx = p[i], by = p[i + 1];
    const dx = bx - ax, dy = by - ay;
    const len = dx * dx + dy * dy;
    let t = len ? ((x - ax) * dx + (y - ay) * dy) / len : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const cx = ax + t * dx - x, cy = ay + t * dy - y;
    if (cx * cx + cy * cy <= rr) return true;
  }
  return false;
}

// ---- file format -----------------------------------------------------------
// { "version": 3, "bg": "grid", "strokes": [ { "c": "#rrggbb" | "", "s": 2.5, "t": "marker", "p": [x10, y10, w100, ...] } ] }
// Coordinates are stored as integers (tenths of a page unit) to keep files small.
// "bg" is this note's own paper; it is left out when the note follows the default.
// "canvas" ("page" | "infinite") is this note's own canvas; likewise left out.
// "t" is the stroke's Kind; it is left out for ordinary ink ("").
// Version 1 stored raw pressure instead of the width factor; it is converted on load.

/** What a note file holds besides its strokes. */
export interface Doc {
  strokes: Stroke[];
  /** Paper chosen for this note, or null to follow the default setting. */
  bg: string | null;
  /** Canvas chosen for this note, or null to follow the default setting. */
  canvas?: "page" | "infinite" | null;
}

export function serialize(doc: Doc): string {
  const strokes = doc.strokes.map((s) => {
    const p = new Array<number>(s.pts.length);
    for (let i = 0; i < s.pts.length; i += 3) {
      p[i] = Math.round(s.pts[i] * 10);
      p[i + 1] = Math.round(s.pts[i + 1] * 10);
      p[i + 2] = Math.round(s.pts[i + 2] * 100);
    }
    return s.kind ? { c: s.color, s: s.size, t: s.kind, p } : { c: s.color, s: s.size, p };
  });
  return JSON.stringify({
    version: 3,
    ...(doc.bg ? { bg: doc.bg } : {}),
    ...(doc.canvas ? { canvas: doc.canvas } : {}),
    strokes,
  });
}

interface RawFile { version?: unknown; bg?: unknown; canvas?: unknown; strokes?: unknown }
interface RawStroke { c?: unknown; s?: unknown; t?: unknown; p?: unknown }

export function deserialize(data: string): Doc {
  if (!data.trim()) return { strokes: [], bg: null, canvas: null };
  const raw = JSON.parse(data) as RawFile | null; // throws on a corrupt file; callers must not overwrite it
  const v1 = !(Number(raw?.version) >= 2);
  const strokes: Stroke[] = [];
  // Not checked with Array.isArray on purpose: a non-iterable `strokes` must throw (corrupt file).
  for (const r of (raw?.strokes ?? []) as Iterable<RawStroke | null>) {
    const p = r?.p;
    if (!Array.isArray(p) || p.length < 3) continue;
    const n = p as number[];
    const kind: Kind = r?.t === "pencil" || r?.t === "marker" ? r.t : "";
    const s = newStroke(typeof r?.c === "string" ? r.c : "", Number(r?.s) || 2.5, kind);
    for (let i = 0; i + 2 < n.length; i += 3) {
      const w = n[i + 2] / 100;
      addPoint(s, n[i] / 10, n[i + 1] / 10, v1 ? 0.4 + 1.2 * w : w);
    }
    strokes.push(s);
  }
  const canvas = raw?.canvas === "page" || raw?.canvas === "infinite" ? raw.canvas : null;
  return { strokes, bg: typeof raw?.bg === "string" && raw.bg ? raw.bg : null, canvas };
}
