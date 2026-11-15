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

import { Stroke, StrokeData, addPoint, deserialize, hitStroke, newStroke, serialize } from "./model";
import { Stabilizer } from "./stabilizer";
import { Surface } from "./surface";

export type Tool = "pen" | "eraser";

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
}

interface Op {
  added: Stroke[];
  removed: { stroke: Stroke; index: number }[];
}

const ERASER_R = 9; // CSS px

const data = (s: Stroke): StrokeData => ({ id: s.id, color: s.color, size: s.size, pts: s.pts });

export class Engine {
  tool: Tool = "pen";
  color = "";
  size = 2.6;
  readonly surface: Surface;
  /** Input rate of the most recent stroke, for on-device diagnostics. */
  stats = { type: "-", events: 0, samples: 0, predicted: 0, ms: 0 };

  private strokes: Stroke[] = [];
  private undoStack: Op[] = [];
  private redoStack: Op[] = [];

  // State of the gesture in progress.
  private active: number | null = null;
  private erasing = false;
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
  private lastPenEnd = 0;
  private fingers = new Map<number, number>(); // pointerId -> clientY (finger-draw mode)

  constructor(host: HTMLElement, public opts: EngineOptions) {
    this.surface = new Surface(host, opts.workerUrl ?? null, () => {
      let max = 0;
      for (const s of this.strokes) if (s.maxY > max) max = s.maxY;
      return max;
    });
    const el = this.surface.scroller;
    el.addEventListener("pointerdown", this.onDown);
    el.addEventListener("pointermove", this.onMove);
    el.addEventListener("pointerup", this.onUp);
    el.addEventListener("pointercancel", this.onUp);
    el.addEventListener("touchstart", this.onTouch, { passive: false });
    el.addEventListener("touchmove", this.onTouch, { passive: false });
    el.addEventListener("contextmenu", (e) => e.preventDefault());
    this.applyOptions();
  }

  destroy(): void { this.surface.destroy(); }

  applyOptions(): void {
    // With a pencil, fingers scroll natively. In finger-draw mode the browser
    // must not scroll at all, so scrolling is done by hand with two fingers.
    this.surface.scroller.style.touchAction = this.opts.fingerDraws ? "none" : "pan-y";
    this.stab.configure(this.opts.smoothing ?? 0.65);
  }

  // ---- data ----------------------------------------------------------------

  load(text: string): void {
    this.strokes = deserialize(text);
    this.undoStack = [];
    this.redoStack = [];
    this.surface.r.load(this.strokes.map(data));
    this.surface.fitContent();
    this.surface.syncTiles();
  }

  data(): string { return serialize(this.strokes); }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }

  undo(): void {
    const op = this.undoStack.pop();
    if (!op) return;
    for (const s of op.added) this.strokes.splice(this.strokes.indexOf(s), 1);
    const back = op.removed.slice().reverse();
    for (const r of back) this.strokes.splice(r.index, 0, r.stroke);
    this.surface.r.remove(op.added.map((s) => s.id));
    this.surface.r.insert(back.map((r) => ({ index: r.index, stroke: data(r.stroke) })));
    this.redoStack.push(op);
    this.changed();
  }

  redo(): void {
    const op = this.redoStack.pop();
    if (!op) return;
    for (const r of op.removed) this.strokes.splice(this.strokes.indexOf(r.stroke), 1);
    const at = this.strokes.length;
    this.strokes.push(...op.added);
    this.surface.r.remove(op.removed.map((r) => r.stroke.id));
    this.surface.r.insert(op.added.map((s, i) => ({ index: at + i, stroke: data(s) })));
    this.undoStack.push(op);
    this.changed();
  }

  private changed(): void {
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
    if (e.pointerType === "touch" && this.opts.fingerDraws) {
      this.fingers.set(e.pointerId, e.clientY);
      if (this.fingers.size > 1) { this.abort(); return; } // second finger: scroll instead
    }
    if (this.active !== null) return;
    const draws =
      e.pointerType === "pen" ||
      (e.pointerType === "mouse" && e.button === 0 && e.offsetX < this.surface.viewW) ||
      (e.pointerType === "touch" && this.opts.fingerDraws);
    if (!draws) return;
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
      this.eraseTo(x, y);
    } else {
      this.stroke = newStroke(this.color, this.size);
      this.stab.reset(this.cx(e), this.cy(e), e.timeStamp);
      this.rawX = x; this.rawY = y;
      this.lastW = this.widthTarget(e);
      addPoint(this.stroke, x, y, this.lastW);
      this.surface.r.begin(data(this.stroke), this.surface.scrollTop);
    }
  };

  private onMove = (e: PointerEvent): void => {
    if (e.pointerType === "touch" && this.fingers.size > 1 && this.fingers.has(e.pointerId)) {
      // Two-finger scroll in finger-draw mode.
      const prev = this.fingers.get(e.pointerId)!;
      this.fingers.set(e.pointerId, e.clientY);
      this.surface.scroller.scrollTop -= (e.clientY - prev) / this.fingers.size;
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
      this.strokes.push(s);
      op.added.push(s);
    } else {
      this.surface.r.eraser(0, 0, 0, this.surface.scrollTop);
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
    else this.surface.r.eraser(0, 0, 0, this.surface.scrollTop);
    this.commit(op); // keeps anything already erased
  }

  private px(e: PointerEvent): number { return (e.clientX - this.left) / this.surface.scale; }
  private py(e: PointerEvent): number { return (e.clientY - this.top + this.surface.scrollTop) / this.surface.scale; }

  /** Position in CSS px relative to the page's top-left corner. */
  private cx(e: PointerEvent): number { return e.clientX - this.left; }
  private cy(e: PointerEvent): number { return e.clientY - this.top + this.surface.scrollTop; }

  /** Line-width factor the pencil is asking for right now (1 = nominal). */
  private widthTarget(e: PointerEvent): number {
    if (e.pointerType !== "pen") return 1;
    // Normal writing pressure spans roughly 0 to 0.5 of the sensor's range.
    const t = Math.min(1, e.pressure / 0.5);
    const eased = t * (2 - t);
    return 1 + (this.opts.pressure ?? 0.5) * (1.2 * eased - 0.7);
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
    const r = ERASER_R / this.surface.scale;
    const dx = x - this.lastX, dy = y - this.lastY;
    const steps = Math.max(1, Math.ceil(Math.hypot(dx, dy) / r));
    const gone: number[] = [];
    for (let k = 1; k <= steps; k++) {
      const cx = this.lastX + (dx * k) / steps, cy = this.lastY + (dy * k) / steps;
      for (let i = this.strokes.length - 1; i >= 0; i--) {
        const s = this.strokes[i];
        if (!hitStroke(s, cx, cy, r)) continue;
        this.strokes.splice(i, 1);
        this.op!.removed.push({ stroke: s, index: i });
        gone.push(s.id);
      }
    }
    this.lastX = x; this.lastY = y;
    if (gone.length) this.surface.r.remove(gone);
    this.surface.r.eraser(x, y, r, this.surface.scrollTop);
  }
}
