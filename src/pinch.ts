// Two-finger pinch to zoom. Kept apart from the engine's touch handling so the
// two stay easy to change independently.
//
// While the fingers move, only the preview changes. The real zoom, which
// re-lays out and repaints tiles, happens once when the fingers lift.

import { Surface, ZOOM_MAX, ZOOM_MIN } from "./surface";

/** How far the fingers must spread or close before it counts as a pinch, so a two-finger tap never zooms. */
const MOVE_PX = 10;
const SCALE_DEAD = 0.05;

export class Pinch {
  /** True while a pinch is under way (the preview is showing). */
  active = false;
  private armed = false; // two fingers down, not yet moved enough
  private d0 = 0; // finger distance at the start (touch path)
  private vx = 0; // pinch centre at the start, px from the view's top-left corner
  private vy = 0;
  private cx = 0; // ... and in client px, for setZoom
  private cy = 0;
  private k = 1;
  /** WebKit's gesture events give the scale directly; when present, touches only block scrolling. */
  private gestures = typeof window !== "undefined" && "ongesturestart" in window;

  /**
   * @param busy true while the pencil is down or has just lifted (palm)
   * @param commit zoom to z around client point (cx, cy)
   */
  constructor(
    private surface: Surface,
    private busy: () => boolean,
    private commit: (z: number, cx: number, cy: number) => void,
  ) {
    const el = surface.scroller;
    for (const t of ["touchstart", "touchmove", "touchend", "touchcancel"]) {
      el.addEventListener(t, this.onTouch as EventListener, { passive: false });
    }
    if (this.gestures) {
      el.addEventListener("gesturestart", this.onGesture, { passive: false });
      el.addEventListener("gesturechange", this.onGesture, { passive: false });
      el.addEventListener("gestureend", this.onGesture, { passive: false });
    }
  }

  private begin(cx: number, cy: number): void {
    if (this.armed) this.cancel();
    const r = this.surface.scroller.getBoundingClientRect(); // fingers only: the pencil is up
    this.cx = cx; this.cy = cy;
    this.vx = cx - r.left; this.vy = cy - r.top;
    this.armed = true;
    this.active = false;
    this.k = 1;
  }

  private update(k: number, moved: boolean): void {
    if (!this.armed) return;
    if (this.busy()) { this.cancel(); return; }
    if (!this.active && !moved) return;
    const z = this.surface.zoom;
    const next = Math.min(ZOOM_MAX / z, Math.max(ZOOM_MIN / z, k));
    if (next === this.k) return;
    this.active = true;
    this.k = next;
    this.surface.previewZoom(this.k, this.vx, this.vy);
  }

  private end(): void {
    if (!this.active || this.k === 1 || this.busy()) { this.cancel(); return; }
    this.armed = this.active = false;
    // Keep the preview in place while setZoom changes the scroll position.
    this.commit(this.surface.zoom * this.k, this.cx, this.cy);
  }

  cancel(): void {
    if (this.active) this.surface.cancelPinch();
    this.armed = this.active = false;
    this.k = 1;
  }

  private onTouch = (e: TouchEvent): void => {
    if (e.type === "touchcancel") { this.cancel(); return; }
    // The pencil writing (one touch, no pinch under way): nothing to do, so do nothing.
    if (e.touches.length < 2 && !this.armed && !this.active) return;
    const fingers: Touch[] = [];
    for (let i = 0; i < e.touches.length; i++) {
      const t = e.touches[i];
      if ((t as Touch & { touchType?: string }).touchType !== "stylus") fingers.push(t);
    }
    if (!this.gestures) {
      if (fingers.length === 2 && fingers.length === e.touches.length) {
        const [a, b] = fingers;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        if (!this.armed) {
          if (!this.busy() && d > 0) { this.begin((a.clientX + b.clientX) / 2, (a.clientY + b.clientY) / 2); this.d0 = d; }
        } else this.update(d / this.d0, Math.abs(d - this.d0) > MOVE_PX);
      } else if (this.armed) {
        if (e.type === "touchend") this.end();
        else this.cancel(); // a third finger or the pencil joined
      }
    }
    // Stop the browser scrolling under a pinch.
    if (this.active && e.cancelable) e.preventDefault();
  };

  private onGesture = (ev: Event): void => {
    const e = ev as Event & { scale: number; clientX: number; clientY: number };
    if (e.cancelable) e.preventDefault(); // WebKit's own page zoom
    if (e.type === "gesturestart") {
      if (!this.busy()) this.begin(e.clientX, e.clientY);
    } else if (e.type === "gesturechange") {
      this.update(e.scale, e.scale < 1 - SCALE_DEAD || e.scale > 1 + SCALE_DEAD);
    } else if (this.armed) this.end();
  };
}
