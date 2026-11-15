// Turns raw pencil samples into a smooth path.
//
// WebKit reports pencil positions snapped to whole pixels (it does not use the
// sub-pixel location native apps get), so the raw path is a staircase with
// jitter. Averaging the 240 samples per second recovers the real path.
//
// This is a "one euro" filter: a low-pass whose cutoff rises in proportion to
// speed. That makes its lag a fixed *distance* behind the pencil (a couple of
// pixels) instead of a fixed time, so it averages over the same stretch of
// path whether the stroke is slow or fast: enough to hide pixel steps, never
// enough to visibly cut corners or shrink small letters.

const TAU = 2 * Math.PI;
const alpha = (dt: number, cutoff: number): number => 1 / (1 + 1 / (TAU * cutoff * dt));

export class Stabilizer {
  x = 0;
  y = 0;
  private vx = 0;
  private vy = 0;
  private rx = 0;
  private ry = 0;
  private t = 0;
  private minCutoff = 1.5; // Hz when the pencil is still, so the ink settles on it
  private beta = 0.07; // Hz per px/s

  /** amount 0 = raw input, 1 = heaviest smoothing. */
  configure(amount: number): void {
    const a = Math.min(1, Math.max(0, amount));
    const lagPx = 0.3 + 3.2 * a; // how far the smoothed point trails, in CSS px
    this.beta = 1 / (TAU * lagPx);
  }

  /** Start a stroke at (x, y); time in ms. */
  reset(x: number, y: number, time: number): void {
    this.x = this.rx = x;
    this.y = this.ry = y;
    this.vx = this.vy = 0;
    this.t = time;
  }

  /** Feed one raw sample (px, ms); the smoothed position is in .x / .y. */
  push(x: number, y: number, time: number): void {
    let dt = (time - this.t) / 1000;
    if (!(dt > 0.0005)) dt = 1 / 240; // missing or repeated timestamps
    if (dt > 0.1) dt = 0.1;
    this.t = time;
    // Smoothed velocity decides how much to trust the new sample.
    // (8 Hz: quick enough to follow the short, fast strokes of handwriting.)
    const av = alpha(dt, 8);
    this.vx += ((x - this.rx) / dt - this.vx) * av;
    this.vy += ((y - this.ry) / dt - this.vy) * av;
    this.rx = x;
    this.ry = y;
    const a = alpha(dt, this.minCutoff + this.beta * Math.hypot(this.vx, this.vy));
    this.x += (x - this.x) * a;
    this.y += (y - this.y) * a;
  }
}
