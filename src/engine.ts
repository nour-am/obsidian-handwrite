// Input handling, undo history, and the public API of the drawing pad.
//
// The latency rules this file follows:
//  1. Samples go to the renderer synchronously inside the pointer event
//     handler, never deferred to requestAnimationFrame.
//  2. Every coalesced sample is used (Apple Pencil reports at 240 Hz; one
//     pointermove can carry several samples).
//  3. Only the new segments are drawn. Nothing is cleared or redrawn mid-stroke.
//  4. Predicted samples are drawn on a throwaway overlay to hide the display
//     pipeline's lag, and replaced by real ink as it arrives.
//  5. No layout reads while drawing.
//
// This file keeps the authoritative copy of the strokes (for saving, erasing
// and undo). The renderer keeps its own copy for painting.

import { bounds, caught, copyStroke } from "./lasso";
import { Kind, Stroke, StrokeData, addPoint, deserialize, hitStroke, newStroke, serialize } from "./model";
import { Pinch } from "./pinch";
import { Stabilizer } from "./stabilizer";
import { Surface } from "./surface";

/** Drawing tools: fountain pen, ballpoint, brush, pencil, highlighter. */
export type Pen = "pen" | "ball" | "brush" | "pencil" | "marker";
export type Tool = Pen | "eraser" | "lasso";
export const isPen = (t: Tool): t is Pen => t !== "eraser" && t !== "lasso";

export interface EngineOptions {
  /** Let a finger draw too (for use without a pencil). Two fingers scroll. */
  fingerDraws: boolean;
  /** Draw the unfinished tip and predicted samples ahead of the pencil. */
  prediction: boolean;
  /** Stroke smoothing, 0 (raw input) to 1 (heaviest). Default 0.65. */
  smoothing?: number;
  /** How much pencil pressure changes line width, 0 (none) to 1. Default 0.5. */
  pressure?: number;
  /** Script URL of the render worker. Null draws on the page (capped near 60 fps on iPad). */
  workerUrl?: string | null;
  /** Called after every committed change (stroke added, erased, undo, redo). */
  onChange?: () => void;
  /** Called when the lasso selection changes. */
  onSelect?: () => void;
  /** Called after the zoom changes. */
  onZoom?: () => void;
  /** Canvas for notes that do not choose their own. Default "page". */
  canvas?: Canvas;
}

export type Canvas = "page" | "infinite";

/**
 * One undoable change. `removed` are in the order they were taken out (each
 * index is the position at that moment); `added` are then put in, in order,
 * each at its index. Undo runs it backwards. Keeping indices keeps z-order.
 */
interface Op {
  added: { stroke: Stroke; index: number }[];
  removed: { stroke: Stroke; index: number }[];
}

/** Eraser radii to choose from, CSS px. */
export const ERASER_SIZES = [5, 9, 18];
const MARKER_SCALE = 6; // a highlighter is this many times the chosen width
const DUP_OFFSET = 20; // page units a duplicate is moved down and right

const data = (s: Stroke): StrokeData => ({ id: s.id, color: s.color, size: s.size, kind: s.kind, pts: s.pts });

export class Engine {
  /** The drawing tool last chosen; colour and width belong to it. */
  pen: Pen = "pen";
  /** Each drawing tool keeps its own colour ("" = theme ink) and width. */
  readonly styles: Record<Pen, { color: string; size: number }> = {
    pen: { color: "", size: 2.6 },
    ball: { color: "", size: 1.6 },
    brush: { color: "", size: 2.6 },
    pencil: { color: "", size: 1.6 },
    marker: { color: "#ffd43b", size: 2.6 },
  };
  eraserSize = ERASER_SIZES[1];
  /** The eraser leaves everything but highlighter strokes alone. */
  eraseMarkerOnly = false;
  /** This note's own paper, or null to follow the default. */
  background: string | null = null;
  /** This note's own canvas, or null to follow the default. */
  canvas: Canvas | null = null;
  readonly surface: Surface;
  /** Input rate of the most recent stroke, for on-device diagnostics. */
  stats = { type: "-", events: 0, samples: 0, predicted: 0, ms: 0 };

  private _tool: Tool = "pen";
  private previousTool: Tool = "eraser";
  private strokes: Stroke[] = [];
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];

  // State of the gesture in progress.
  private active: number | null = null;
  private erasing = false;
  private drawPen: Pen = "pen"; // tool of the stroke in progress
  private stroke: Stroke | null = null;
  private op: Op | null = null;
  private left = 0;
  private top = 0;
  private t0 = 0;
  private lastX = 0; // last accepted (smoothed) point, page units
  private lastY = 0;
  private rawX = 0; // where the pencil really is, page units
  private rawY = 0;
  private lastW = 1;
  private stab = new Stabilizer();
  private lastPenEnd = -Infinity;
  private hovering = false;
  private fingers = new Map<number, [number, number]>(); // pointerId -> client x, y (finger-draw mode)
  private pinch: Pinch;

  constructor(host: HTMLElement, public opts: EngineOptions) {
    this.surface = new Surface(host, opts.workerUrl ?? null, () => this.strokes);
    const el = this.surface.scroller;
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointercancel", this.onUp);
    el.addEventListener("pointerleave", this.onLeave);
    el.addEventListener("touchstart", this.onTouch, { passive: false });
    el.addEventListener("touchmove", this.onTouch, { passive: false });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    el.addEventListener("scroll", this.onScroll, { passive: true });
    el.addEventListener("wheel", this.onWheel, { passive: false });
    // Fingers only, and never under or just after the pencil (palm), the same rule as onTouch.
    this.pinch = new Pinch(this.surface,
      () => this.penBusy,
      (z, x, y) => this.setZoom(z, x, y));
    this.applyOptions();
  }

  get tool(): Tool { return this._tool; }
  set tool(t: Tool) {
    if (t === this._tool || this.active !== null) return;
    this.hideHover();
    this.select([]);
    this.previousTool = this._tool;
    this._tool = t;
    if (isPen(t)) this.pen = t;
  }

  /** Changing colour, width or options doesn't replace either tool. */
  switchToPreviousTool(): void {
    if (!this.pinch.active) this.tool = this.previousTool;
  }

  get penBusy(): boolean {
    return (this.active !== null && this.stats.type === "pen") || performance.now() - this.lastPenEnd < 250;
  }

  /** Colour and width of the current drawing tool. */
  get color(): string { return this.styles[this.pen].color; }
  set color(c: string) { this.styles[this.pen].color = c; }
  get size(): number { return this.styles[this.pen].size; }
  set size(s: number) { this.styles[this.pen].size = s; }

  destroy(): void { this.surface.destroy(); }

  applyOptions(): void {
    // With a pencil, fingers scroll natively. In finger-draw mode the browser
    // must not scroll at all, so scrolling is done by hand with two fingers.
    this.surface.scroller.style.touchAction = this.opts.fingerDraws ? "none" : "pan-x pan-y";
    this.stab.configure(this.opts.smoothing ?? 0.65);
    this.applyCanvas();
  }

  /** The canvas in effect: the note's own, else the default. */
  get canvasMode(): Canvas { return this.canvas ?? this.opts.canvas ?? "page"; }

  private applyCanvas(): void {
    const infinite = this.canvasMode === "infinite";
    if (infinite === this.surface.infinite) return;
    this.surface.clearPreview();
    this.surface.infinite = infinite;
    this.surface.fitContent();
    this.surface.syncTiles();
  }

  /** Give this note its own canvas (null = follow the default). Saved with the note. */
  setCanvas(c: Canvas | null): void {
    if (c === this.canvas) return;
    this.canvas = c;
    this.applyCanvas();
    this.opts.onChange?.();
  }

  // ---- data ----------------------------------------------------------------

  load(text: string): void {
    const doc = deserialize(text);
    this.hideHover();
    this.pinch.cancel();
    this.surface.clearPreview();
    this.select([]);
    this.strokes = doc.strokes;
    this.background = doc.bg;
    this.canvas = doc.canvas ?? null;
    this.surface.infinite = this.canvasMode === "infinite";
    this.undoStack = [];
    this.redoStack = [];
    this.surface.r.load(this.strokes.map(data));
    this.surface.fitContent();
    // The first load opens at page (0, 0), like a page; later loads (the file
    // changed on disk) keep the reader where they are.
    if (!this.loaded) this.surface.home();
    else this.surface.syncTiles();
    this.loaded = true;
  }
  private loaded = false;

  data(): string { return serialize({ strokes: this.strokes, bg: this.background, canvas: this.canvas }); }

  /** Give this note its own paper (null = follow the default). Saved with the note. */
  setBackground(bg: string | null): void {
    if (bg === this.background) return;
    this.background = bg;
    this.opts.onChange?.();
  }
  get zoom(): number { return this.surface.zoom; }

  /** Zoom (clamped to 0.5-4) around a point in client px, or the view's centre. */
  setZoom(z: number, focalX?: number, focalY?: number): void {
    if (this.active !== null || this.pinch.active) return; // never re-lay out under the pencil
    this.hideHover();
    const before = this.surface.zoom;
    this.surface.setZoom(z, focalX, focalY);
    if (this.surface.zoom === before) return;
    if (this.sel.length) this.lassoShow(); // the overlay box is in old screen px
    this.opts.onZoom?.();
  }

  /** Ctrl/Cmd + wheel, which is also what a desktop trackpad pinch sends. */
  private onWheel = (e: WheelEvent): void => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaY;
    this.setZoom(this.surface.zoom * Math.exp(-dy / 200), e.clientX, e.clientY);
  };

  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  undo(): void {
    const op = this.undoStack.pop();
    if (!op) return;
    this.select([]);
    this.apply(op.removed.slice().reverse(), op.added);
    this.redoStack.push(op);
    this.changed();
  }

  redo(): void {
    const op = this.redoStack.pop();
    if (!op) return;
    this.select([]);
    this.apply(op.added, op.removed);
    this.undoStack.push(op);
    this.changed();
  }

  /** Take strokes out, then put others in at their indices, in both copies of the strokes. */
  private apply(put: Op["added"], take: Op["removed"]): void {
    for (const r of take) this.strokes.splice(this.strokes.indexOf(r.stroke), 1);
    for (const a of put) this.strokes.splice(a.index, 0, a.stroke);
    this.surface.r.remove(take.map((r) => r.stroke.id));
    this.surface.r.insert(put.map((a) => ({ index: a.index, stroke: data(a.stroke) })));
  }

  private changed(): void {
    this.surface.clearPreview();
    this.surface.fitContent();
    this.surface.syncTiles();
    this.opts.onChange?.();
  }

  private commit(op: Op): void {
    if (!op.added.length && !op.removed.length) return;
    this.undoStack.push(op);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.changed();
  }

  // ---- touch arbitration (iOS) ---------------------------------------------
  // The scroller pans natively for fingers. A pencil must not pan, and a palm
  // resting next to the pencil must not either, so those touches are cancelled
  // before the browser can turn them into a scroll.
  private onTouch = (e: TouchEvent): void => {
    let stylus = false;
    for (let i = 0; i < e.changedTouches.length; i++) {
      if ((e.changedTouches[i] as Touch & { touchType?: string }).touchType === "stylus") stylus = true;
    }
    const penBusy = this.active !== null || performance.now() - this.lastPenEnd < 250;
    if (stylus || penBusy || this.opts.fingerDraws) {
      if (e.cancelable) e.preventDefault();
      e.stopPropagation(); // keep Obsidian's sidebar swipe from seeing pencil strokes
    }
  };

  // ---- pointer input -------------------------------------------------------

  private onDown = (e: PointerEvent): void => {
    this.hideHover();
    if (e.pointerType === "touch" && this.opts.fingerDraws) {
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.fingers.size > 1) { this.abort(); return; } // second finger: scroll instead
    }
    if (this.active !== null) return;
    const draws =
      e.pointerType === "pen" ||
      (e.pointerType === "mouse" && e.button === 0 && e.offsetX < this.surface.viewW) ||
      (e.pointerType === "touch" && this.opts.fingerDraws);
    if (!draws) return;
    this.pinch.cancel();
    this.surface.clearPreview();
    e.preventDefault();
    try { this.surface.scroller.setPointerCapture(e.pointerId); } catch { /* not capturable */ }

    const rect = this.surface.scroller.getBoundingClientRect(); // the one layout read per stroke
    this.left = rect.left;
    this.top = rect.top;
    this.active = e.pointerId;
    this.stats = { type: e.pointerType, events: 0, samples: 0, predicted: 0, ms: 0 };
    this.t0 = e.timeStamp;
    this.erasing = this.tool === "eraser" || e.button === 5 || (e.buttons & 32) !== 0;
    this.op = { added: [], removed: [] };
    const x = this.px(e), y = this.py(e);
    this.lastX = x; this.lastY = y;
    if (this.erasing) {
      this.select([]);
      this.eraseTo(x, y);
    } else if (this.tool === "lasso") {
      this.lassoDown(x, y);
    } else {
      const pen = this.drawPen = this.pen;
      const kind: Kind = pen === "pencil" || pen === "marker" ? pen : "";
      this.stroke = newStroke(this.color, pen === "marker" ? Math.round(this.size * MARKER_SCALE * 100) / 100 : this.size, kind);
      this.stab.reset(this.cx(e), this.cy(e), e.timeStamp);
      this.rawX = x; this.rawY = y;
      this.lastW = this.widthTarget(e);
      addPoint(this.stroke, x, y, this.lastW);
      this.surface.r.begin(data(this.stroke), this.surface.ox, this.surface.oy);
    }
  };

  private onMove = (e: PointerEvent): void => {
    if (this.active === null && e.pointerType === "pen" && !e.buttons) {
      this.hover(e);
      return;
    }
    if (e.pointerType === "touch" && this.fingers.size > 1 && this.fingers.has(e.pointerId)) {
      // Two-finger scroll in finger-draw mode (held still while pinching, so
      // the preview's focal point stays put).
      const [px, py] = this.fingers.get(e.pointerId)!, n = this.fingers.size;
      this.fingers.set(e.pointerId, [e.clientX, e.clientY]);
      if (this.pinch.active) return;
      this.surface.scroller.scrollLeft -= (e.clientX - px) / n;
      this.surface.scroller.scrollTop -= (e.clientY - py) / n;
      return;
    }
    if (e.pointerId !== this.active) return;
    const batch = e.getCoalescedEvents ? e.getCoalescedEvents() : null;
    this.stats.events++;
    this.stats.samples += batch && batch.length ? batch.length : 1;
    this.stats.ms = e.timeStamp - this.t0;
    if (this.erasing) {
      if (batch && batch.length) for (const c of batch) this.eraseTo(this.px(c), this.py(c));
      else this.eraseTo(this.px(e), this.py(e));
      return;
    }
    if (this.lasso) {
      if (batch && batch.length) for (const c of batch) this.lassoMove(this.px(c), this.py(c));
      else this.lassoMove(this.px(e), this.py(e));
      this.lassoShow();
      return;
    }
    const s = this.stroke!;
    const before = s.pts.length;
    if (batch && batch.length) for (const c of batch) this.sample(s, c);
    else this.sample(s, e);
    // The tip: from the last smoothed point to where the pencil really is,
    // then on through the predicted samples.
    const tip = [this.rawX, this.rawY];
    if (this.opts.prediction && e.getPredictedEvents) {
      for (const q of e.getPredictedEvents()) tip.push(this.px(q), this.py(q));
      this.stats.predicted += tip.length / 2 - 1;
    }
    this.surface.r.points(s.pts.slice(before), tip);
  };

  private onUp = (e: PointerEvent): void => {
    if (e.type === "pointercancel") this.hideHover();
    this.fingers.delete(e.pointerId);
    if (e.pointerId !== this.active) return;
    this.active = null;
    if (e.pointerType === "pen") this.lastPenEnd = performance.now();
    const s = this.stroke, op = this.op!;
    this.stroke = this.op = null;
    if (s) {
      // Smoothing trails the pencil slightly; finish exactly where it lifted.
      const scale = this.surface.scale;
      if (Math.hypot(this.rawX - this.lastX, this.rawY - this.lastY) * scale > 0.3) {
        const n = s.pts.length;
        addPoint(s, this.rawX, this.rawY, this.lastW);
        this.surface.r.points(s.pts.slice(n), null);
      }
      this.surface.r.end(true);
      op.added.push({ stroke: s, index: this.strokes.length });
      this.strokes.push(s);
    } else if (this.lasso) {
      this.lassoUp();
    } else {
      this.surface.r.cursor(0, 0, 0, null, this.surface.ox, this.surface.oy);
    }
    this.commit(op);
  };

  /** Throw away the gesture in progress (a second finger landed). */
  private abort(): void {
    if (this.active === null) return;
    const s = this.stroke, op = this.op!;
    this.active = null;
    this.stroke = this.op = null;
    if (s) this.surface.r.end(false);
    else if (this.lasso) this.lassoCancel();
    else this.surface.r.cursor(0, 0, 0, null, this.surface.ox, this.surface.oy);
    this.commit(op); // keeps anything already erased
  }

  // Hover uses the existing overlay. Never replace a lasso selection or put
  // hover samples into the stroke stream.
  private hover(e: PointerEvent): void {
    if (this.tool === "lasso" || this.pinch.active || this.fingers.size) return;
    const v = this.surface;
    if (!this.hovering) {
      const rect = v.scroller.getBoundingClientRect();
      this.left = rect.left;
      this.top = rect.top;
      this.hovering = true;
    }
    const erase = this.tool === "eraser";
    const width = this.pen === "marker" ? this.size * MARKER_SCALE : this.size;
    const r = erase ? this.eraserSize / v.scale : Math.max(width / 2, 1.5 / v.scale);
    v.r.cursor(this.px(e), this.py(e), r, erase ? null : this.color, v.ox, v.oy);
  }

  private hideHover(): void {
    if (!this.hovering) return;
    this.hovering = false;
    this.surface.r.cursor(0, 0, 0, null, this.surface.ox, this.surface.oy);
  }

  private onLeave = (e: PointerEvent): void => {
    if (e.pointerType === "pen") this.hideHover();
  };

  private px(e: PointerEvent): number { return this.cx(e) / this.surface.scale; }
  private py(e: PointerEvent): number { return this.cy(e) / this.surface.scale; }

  /** Position in CSS px relative to the page's top-left corner. */
  private cx(e: PointerEvent): number { return e.clientX - this.left + this.surface.ox; }
  private cy(e: PointerEvent): number { return e.clientY - this.top + this.surface.oy; }

  /** Line-width factor the pencil is asking for right now (1 = nominal). */
  private widthTarget(e: PointerEvent): number {
    const pen = this.drawPen;
    if (e.pointerType !== "pen" || (pen !== "pen" && pen !== "brush")) return 1; // the others are even
    // Normal writing pressure spans roughly 0 to 0.5 of the sensor's range.
    const t = Math.min(1, e.pressure / 0.5);
    const eased = t * (2 - t);
    const p = this.opts.pressure ?? 0.5;
    // A brush spans about 0.2x to 1.8x at the default setting, a pen 0.65x to 1.25x.
    if (pen === "brush") return 1 + 2 * p * (1.6 * eased - 0.8);
    return 1 + p * (1.2 * eased - 0.7);
  }

  private sample(s: Stroke, e: PointerEvent): void {
    const scale = this.surface.scale;
    const cx = this.cx(e), cy = this.cy(e);
    this.rawX = cx / scale; this.rawY = cy / scale;
    this.stab.push(cx, cy, e.timeStamp);
    // Width follows pressure slowly, so the line swells and thins gradually.
    this.lastW += (this.widthTarget(e) - this.lastW) * 0.12;
    const x = this.stab.x / scale, y = this.stab.y / scale;
    const dx = x - this.lastX, dy = y - this.lastY;
    // Control points are kept this far apart (CSS px). The curve drawn through
    // widely spaced points cannot follow pixel-sized steps in the input, which
    // is what removes the staircase that time-based filtering leaves behind.
    const min = (0.3 + 2.2 * (this.opts.smoothing ?? 0.65)) / scale;
    if (dx * dx + dy * dy < min * min) return;
    this.lastX = x; this.lastY = y;
    addPoint(s, x, y, this.lastW);
  }

  // ---- eraser (removes whole strokes) --------------------------------------

  /** Sweep the eraser from its last position to (x, y) and show its cursor. */
  private eraseTo(x: number, y: number): void {
    const r = this.eraserSize / this.surface.scale;
    const dx = x - this.lastX, dy = y - this.lastY;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / r));
    const gone: number[] = [];
    for (let k = 1; k <= steps; k++) {
      const cx = this.lastX + (dx * k) / steps, cy = this.lastY + (dy * k) / steps;
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const s = this.strokes[i];
        if (this.eraseMarkerOnly && s.kind !== "marker") continue;
        if (!hitStroke(s, cx, cy, r)) continue;
        this.strokes.splice(i, 1);
        this.op!.removed.push({ stroke: s, index: i });
        gone.push(s.id);
      }
    }
    this.lastX = x; this.lastY = y;
    if (gone.length) this.surface.r.remove(gone);
    this.surface.r.cursor(x, y, r, null, this.surface.ox, this.surface.oy);
  }

  // ---- lasso and selection -------------------------------------------------
  // A loop drawn with the lasso selects the strokes mostly inside it. Dragging
  // inside the selection box moves them. Every change to the selection's
  // strokes is "remove the old ones, add changed copies at the same indices",
  // so ordinary undo and redo cover it and z-order is kept.

  /** Selected strokes (engine copies), in page order. */
  private sel: Stroke[] = [];
  private lasso: "loop" | "drag" | null = null;
  private loop: number[] = [];
  private dragX = 0; // where a drag started, page units
  private dragY = 0;

  get hasSelection(): boolean { return this.sel.length > 0; }

  deleteSelection(): void { this.replaceSelection(null); }

  /** Copies of the selection, a little down and right; the copies become the selection. */
  duplicateSelection(): void {
    if (!this.sel.length) return;
    const op: Op = { added: [], removed: [] };
    for (const s of this.sel) op.added.push({ stroke: copyStroke(s, DUP_OFFSET, DUP_OFFSET), index: this.strokes.length + op.added.length });
    this.apply(op.added, []);
    this.select(op.added.map((a) => a.stroke));
    this.commit(op);
  }

  recolorSelection(color: string): void {
    if (this.sel.some((s) => s.color !== color)) this.replaceSelection((s) => copyStroke(s, 0, 0, color));
  }

  /** Change the selection, show it, and tell the host (null = no host to tell). */
  private select(list: Stroke[]): void {
    const had = this.sel.length > 0;
    this.sel = list;
    if (had || list.length) {
      this.lassoShow();
      this.opts.onSelect?.();
    }
  }

  /** Replace each selected stroke by `make(stroke)` in place, or delete them all (null). */
  private replaceSelection(make: ((s: Stroke) => Stroke) | null): void {
    if (!this.sel.length) return;
    const op: Op = { added: [], removed: [] };
    // Out from the back, so each index is still the stroke's original one...
    const at = this.sel.map((s) => this.strokes.indexOf(s)).sort((a, b) => b - a);
    for (const i of at) op.removed.push({ stroke: this.strokes[i], index: i });
    // ...then the copies in at the same places, from the front.
    if (make) for (const r of op.removed.slice().reverse()) op.added.push({ stroke: make(r.stroke), index: r.index });
    this.apply(op.added, op.removed);
    this.select(op.added.map((a) => a.stroke));
    this.commit(op);
  }

  /** Selection box, padded a little, moved by (dx, dy). */
  private box(dx: number, dy: number): number[] {
    const b = bounds(this.sel), pad = 4 / this.surface.scale;
    return [b[0] - pad + dx, b[1] - pad + dy, b[2] + pad + dx, b[3] + pad + dy];
  }

  private lassoDown(x: number, y: number): void {
    const b = this.sel.length ? this.box(0, 0) : null;
    if (b && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3]) {
      this.lasso = "drag";
      this.dragX = x; this.dragY = y;
      this.surface.r.lift(this.sel.map((s) => s.id));
    } else {
      this.lasso = "loop";
      this.loop = [x, y];
    }
    this.lassoShow();
  }

  private lassoMove(x: number, y: number): void {
    this.lastX = x; this.lastY = y;
    const l = this.loop;
    // Loop points a few CSS px apart are plenty, and keep the message small.
    if (this.lasso === "loop" && Math.hypot(x - l[l.length - 2], y - l[l.length - 1]) * this.surface.scale > 3) l.push(x, y);
  }

  /** Draw the lasso state on the overlay: the loop, the dragged copy, or the selection box. */
  private lassoShow(): void {
    const r = this.surface.r, ox = this.surface.ox, oy = this.surface.oy;
    if (this.lasso === "loop") r.marks(this.loop.concat(this.lastX, this.lastY), null, ox, oy);
    else if (this.lasso === "drag") {
      const dx = this.lastX - this.dragX, dy = this.lastY - this.dragY;
      r.drag(dx, dy, this.box(dx, dy), ox, oy);
    } else r.marks(null, this.sel.length ? this.box(0, 0) : null, ox, oy);
  }

  private lassoUp(): void {
    const mode = this.lasso;
    this.lasso = null;
    if (mode === "drag") {
      const dx = this.lastX - this.dragX, dy = this.lastY - this.dragY;
      if (Math.hypot(dx, dy) * this.surface.scale >= 1) this.replaceSelection((s) => copyStroke(s, dx, dy));
      this.surface.r.lift([]);
      this.lassoShow();
      return;
    }
    const loop = this.loop.concat(this.lastX, this.lastY);
    this.loop = [];
    // A tap, or a loop that catches nothing, clears the selection.
    this.select(loop.length >= 6 ? this.strokes.filter((s) => caught(s, loop)) : []);
    this.lassoShow();
  }

  private lassoCancel(): void {
    if (this.lasso === "drag") this.surface.r.lift([]);
    this.lasso = null;
    this.loop = [];
    this.lassoShow();
  }

  /** The overlay does not scroll with the page, so the selection box is redrawn. */
  private onScroll = (): void => {
    this.hideHover();
    if (this.sel.length && this.active === null) this.lassoShow();
  };
}
