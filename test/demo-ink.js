// Natural synthetic Apple Pencil input for README media, shared by
// test/demo.html and scripts/record-obsidian.mjs.
//
// Uses real stroke-order vector glyphs with Catmull-Rom splines, directional
// downstroke pressure, curvature-coupled human velocity, and organic variation
// so playback looks like natural iPad handwriting rather than a font trace.
let e, scroller, root = document;
function attachInk(t) { e = t.engine; scroller = t.scroller; root = t.root || document; }

// Deterministic PRNG so every recording is reproducible.
let seed = 13;
function resetSeed(s = 13) { seed = s; }
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const jitter = (amp) => (rand() - 0.5) * 2 * amp;

// Frame-stepped timeline (25 fps = 40 ms per frame).
// Each entry runs inside a frame; `frame: true` marks the end of one video frame.
const FPS = 25;
const FRAME_MS = 1000 / FPS;
const queue = [];
const act = (run) => queue.push({ run });
const hold = (frames) => { for (let i = 0; i < frames; i++) queue.push({ run() {}, frame: true }); };
const waitMs = (ms) => hold(Math.max(1, Math.round(ms / FRAME_MS)));

window.stepFrame = () => {
  while (queue.length) {
    const it = queue.shift();
    it.run();
    if (it.frame) break;
  }
  return queue.length;
};
window.flush = () => { while (queue.length) queue.shift().run(); };
window.queueFrames = () => queue.reduce((n, it) => n + (it.frame ? 1 : 0), 0);

const COLORS = ["", "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#ffd43b"];
const SIZES = [1.6, 2.6, 4.5];
const INK = "", RED = "#e03131", BLUE = "#1971c2", GREEN = "#2f9e44", ORANGE = "#f08c00", YELLOW = "#ffd43b";
const L = (k) => 36 * k - 5; // baseline on the k-th ruled line

const visible = (el) => el && el.getClientRects().length > 0;
const btn = (label) => [...root.querySelectorAll(`.handwrite-btn[aria-label="${label}"]`)].find(visible)
  || root.querySelector(`.handwrite-btn[aria-label="${label}"]`);
const zoomBtn = (label) => root.querySelector(`.handwrite-zoom-btn[aria-label="${label}"]`);
const menuItem = (text) => [...root.querySelectorAll(".handwrite-item")].find((b) => b.textContent === text);

function showTap(el) {
  if (!el || typeof window.demoTap !== "function") return;
  const r = el.getBoundingClientRect();
  if (r.width && r.height) window.demoTap(r.x + r.width / 2, r.y + r.height / 2);
}

function tapBtn(el, pauseAfter = 140) {
  act(() => {
    const target = typeof el === "function" ? el() : el;
    if (!target) return;
    showTap(target);
    target.click();
  });
  if (pauseAfter > 0) waitMs(pauseAfter);
}

// Selects colour and width via the real toolbar controls.
function choose(color, size, showTouch = false) {
  act(() => {
    if (e.tool !== e.pen || e.color !== color) {
      const sw = [...root.querySelectorAll(".handwrite-swatch")][COLORS.indexOf(color)]?.closest("button");
      if (sw) { if (showTouch) showTap(sw); sw.click(); }
    }
    if (size != null && e.size !== size) {
      const dt = [...root.querySelectorAll(".handwrite-dot")][SIZES.indexOf(size)]?.closest("button");
      if (dt) { if (showTouch) showTap(dt); dt.click(); }
    }
  });
}

function selectTool(label, showTouch = true) {
  act(() => {
    const b = btn(label);
    if (b) { if (showTouch) showTap(b); b.click(); }
  });
}

let unit = 1, box = { left: 0, top: 0 };
function setup() {
  const r = scroller.getBoundingClientRect();
  unit = scroller.clientWidth / 1000;
  box = e.surface ? { left: r.left, top: r.top } : { left: r.left, top: r.top - scroller.scrollTop };
}

function toClient(x, y) {
  const s = e.surface;
  return s
    ? [box.left + x * s.scale - s.ox, box.top + y * s.scale - s.oy]
    : [box.left + x * unit, box.top + y * unit];
}

// ---- spline & human-motion sampling -----------------------------------------

// Centripetal Catmull-Rom evaluation between p1 and p2.
function catmullSegment(p0, p1, p2, p3, steps) {
  const out = [];
  const d01 = Math.max(1e-4, Math.hypot(p1[0] - p0[0], p1[1] - p0[1]));
  const d12 = Math.max(1e-4, Math.hypot(p2[0] - p1[0], p2[1] - p1[1]));
  const d23 = Math.max(1e-4, Math.hypot(p3[0] - p2[0], p3[1] - p2[1]));
  const t0 = 0;
  const t1 = t0 + Math.sqrt(d01);
  const t2 = t1 + Math.sqrt(d12);
  const t3 = t2 + Math.sqrt(d23);
  for (let i = 1; i <= steps; i++) {
    const t = t1 + ((t2 - t1) * i) / steps;
    const lerp = (a, b, ta, tb) => {
      const k = (t - ta) / (tb - ta);
      return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
    };
    const A1 = lerp(p0, p1, t0, t1);
    const A2 = lerp(p1, p2, t1, t2);
    const A3 = lerp(p2, p3, t2, t3);
    const B1 = lerp(A1, A2, t0, t2);
    const B2 = lerp(A2, A3, t1, t3);
    out.push(lerp(B1, B2, t1, t2));
  }
  return out;
}

// Converts control points (with optional `[x, y, 1]` sharp-corner flags) into a dense smooth polyline.
function splinePath(ctrl, spacing = 1.4) {
  if (ctrl.length <= 1) return ctrl.map(([x, y]) => [x, y]);
  // Split into smooth runs at corner points (keep the corner in both adjacent runs).
  const runs = [];
  let cur = [ctrl[0]];
  for (let i = 1; i < ctrl.length; i++) {
    cur.push(ctrl[i]);
    if (ctrl[i][2] && i < ctrl.length - 1) {
      runs.push(cur);
      cur = [ctrl[i]];
    }
  }
  runs.push(cur);

  const pts = [[ctrl[0][0], ctrl[0][1]]];
  for (const run of runs) {
    if (run.length === 2) {
      const [ax, ay] = run[0], [bx, by] = run[1];
      const len = Math.hypot(bx - ax, by - ay);
      const steps = Math.max(2, Math.ceil(len / spacing));
      for (let i = 1; i <= steps; i++) {
        pts.push([ax + ((bx - ax) * i) / steps, ay + ((by - ay) * i) / steps]);
      }
      continue;
    }
    const n = run.length;
    // Extrapolated phantom endpoints preserve natural entry/exit tangents.
    const pFirst = [2 * run[0][0] - run[1][0], 2 * run[0][1] - run[1][1]];
    const pLast = [2 * run[n - 1][0] - run[n - 2][0], 2 * run[n - 1][1] - run[n - 2][1]];
    for (let i = 0; i < n - 1; i++) {
      const p0 = i === 0 ? pFirst : run[i - 1];
      const p1 = run[i];
      const p2 = run[i + 1];
      const p3 = i + 2 < n ? run[i + 2] : pLast;
      const segLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1]);
      const steps = Math.max(3, Math.ceil(segLen / spacing));
      for (const p of catmullSegment(p0, p1, p2, p3, steps)) pts.push(p);
    }
  }
  return pts;
}

// Uniform arc-length resampling with optional gentle multi-octave hand drift.
function resample(pts, step = 1.4, wobble = 0) {
  if (pts.length < 2) return pts.slice();
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    if (len < 1e-6) continue;
    for (let d = step - carry; d <= len; d += step) {
      out.push([ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len]);
    }
    carry = (carry + len) % step;
  }
  const last = pts[pts.length - 1];
  const prev = out[out.length - 1];
  if (Math.hypot(last[0] - prev[0], last[1] - prev[1]) > 0.2) out.push(last);
  if (!wobble || out.length < 4) return out;
  const p1 = rand() * 6.28, p2 = rand() * 6.28, p3 = rand() * 6.28;
  const n = out.length - 1;
  return out.map(([x, y], i) => {
    const u = i / n;
    const env = Math.sin(Math.PI * u); // endpoints stay anchored
    const wx = wobble * env * (0.65 * Math.sin(u * 4.5 + p1) + 0.35 * Math.sin(u * 11 + p2));
    const wy = wobble * env * (0.65 * Math.sin(u * 3.8 + p2) + 0.35 * Math.sin(u * 9.5 + p3));
    return [x + wx, y + wy];
  });
}

// Re-parameterizes a polyline by realistic human writing time:
// slows into curves/corners (2/3 power law) and eases in/out at endpoints.
function timeSample(pts, durationMs, subStepsPerFrame = 5) {
  if (pts.length < 2) return [{ x: pts[0][0], y: pts[0][1], u: 0, dx: 0, dy: 1 }];
  const n = pts.length;
  const segLen = new Float64Array(n);
  const cumLen = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    segLen[i] = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    cumLen[i] = cumLen[i - 1] + segLen[i];
  }
  const totalLen = Math.max(1e-3, cumLen[n - 1]);

  // Local turning angle -> time cost weight (slower at curves & corners).
  const cumCost = new Float64Array(n);
  for (let i = 1; i < n; i++) {
    let turn = 0;
    if (i > 1 && i < n - 1) {
      const a1 = Math.atan2(pts[i][1] - pts[i - 1][1], pts[i][0] - pts[i - 1][0]);
      const a2 = Math.atan2(pts[i + 1][1] - pts[i][1], pts[i + 1][0] - pts[i][0]);
      let d = Math.abs(a2 - a1);
      if (d > Math.PI) d = 2 * Math.PI - d;
      turn = d;
    }
    const u = cumLen[i] / totalLen;
    // Gentle ease-in/out near ends.
    const endSlow = 1 + 0.55 * Math.exp(-u * 10) + 0.45 * Math.exp(-(1 - u) * 10);
    const curveSlow = 1 + 2.4 * turn;
    cumCost[i] = cumCost[i - 1] + segLen[i] * endSlow * curveSlow;
  }
  const totalCost = Math.max(1e-3, cumCost[n - 1]);

  const frames = Math.max(2, Math.round(durationMs / FRAME_MS));
  const totalSamples = frames * subStepsPerFrame;
  const samples = [];
  let idx = 1;
  for (let k = 0; k <= totalSamples; k++) {
    const u = k / totalSamples;
    const target = u * totalCost;
    while (idx < n - 1 && cumCost[idx] < target) idx++;
    const c0 = cumCost[idx - 1], c1 = cumCost[idx];
    const f = c1 > c0 ? (target - c0) / (c1 - c0) : 0;
    const x = pts[idx - 1][0] + (pts[idx][0] - pts[idx - 1][0]) * f;
    const y = pts[idx - 1][1] + (pts[idx][1] - pts[idx - 1][1]) * f;
    const dx = pts[idx][0] - pts[idx - 1][0];
    const dy = pts[idx][1] - pts[idx - 1][1];
    const dl = Math.hypot(dx, dy) || 1;
    samples.push({ x, y, u, dx: dx / dl, dy: dy / dl, frameEnd: k > 0 && k % subStepsPerFrame === 0 });
  }
  return samples;
}

// Natural duration (ms) for a stroke of given page-unit length using isochrony (L^0.55).
function strokeDuration(pts, speed = 1) {
  let len = 0;
  for (let i = 1; i < pts.length; i++) len += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return Math.max(65, (28 + 15.5 * Math.pow(Math.max(1, len), 0.56)) / speed);
}

// Dispatches a natural pen stroke into the frame-stepped timeline.
// `pressure` is either a base level (modulated by stroke direction + taper) or a fn(u, dy).
function pen(pts, color, size, opts = {}) {
  const { pressure = 0.34, duration = null, speed = 1, pauseAfter = 45, directional = true } =
    typeof opts === "number" || typeof opts === "function" ? { pressure: opts } : opts;
  if (color !== null) choose(color, size);
  const dense = resample(pts, 1.3);
  const ms = duration ?? strokeDuration(dense, speed);
  const samples = timeSample(dense, ms, 5);
  const phase = rand() * 6.28;

  const ev = (s, type) => {
    const [cx, cy] = toClient(s.x, s.y);
    let p;
    if (typeof pressure === "function") {
      p = pressure(s.u, s.dy);
    } else {
      // Soft touch-down & tapered lift-off; heavier on downstrokes (dy > 0), lighter on upstrokes.
      const enter = Math.min(1, s.u / 0.14);
      const exit = Math.min(1, (1 - s.u) / 0.16);
      const env = 0.32 + 0.68 * Math.min(enter, exit);
      const dir = directional ? (1 + 0.28 * s.dy) : 1;
      const wave = 1 + 0.05 * Math.sin(s.u * 7 + phase);
      p = Math.max(0.03, Math.min(0.85, pressure * env * dir * wave));
    }
    return {
      clientX: cx, clientY: cy, pressure: p,
      pointerType: "pen", pointerId: 7, isPrimary: true, bubbles: true, cancelable: true,
      button: type === "pointermove" ? -1 : 0,
      buttons: type === "pointerup" ? 0 : 1,
    };
  };

  for (let i = 0; i < samples.length; i++) {
    const s = samples[i];
    const type = i === 0 ? "pointerdown" : "pointermove";
    queue.push({
      run: () => scroller.dispatchEvent(new PointerEvent(type, ev(s, type))),
      frame: s.frameEnd,
    });
  }
  const last = samples[samples.length - 1];
  queue.push({
    run: () => scroller.dispatchEvent(new PointerEvent("pointerup", ev(last, "pointerup"))),
    frame: false,
  });
  if (pauseAfter > 0) waitMs(pauseAfter);
}

// Hover glide using Handwrite's own real Apple Pencil hover preview (no fake cursor!).
function hoverGlide(pts, durationMs = 450, pauseAfter = 120) {
  const dense = resample(pts, 2);
  const samples = timeSample(dense, durationMs, 3);
  for (const s of samples) {
    queue.push({
      run: () => {
        const [cx, cy] = toClient(s.x, s.y);
        scroller.dispatchEvent(new PointerEvent("pointermove", {
          clientX: cx, clientY: cy, pressure: 0,
          pointerType: "pen", pointerId: 7, isPrimary: true, bubbles: true, cancelable: true,
          button: -1, buttons: 0,
        }));
      },
      frame: s.frameEnd,
    });
  }
  if (pauseAfter > 0) waitMs(pauseAfter);
}

function hoverLeave() {
  act(() => scroller.dispatchEvent(new PointerEvent("pointerleave", {
    pointerType: "pen", pointerId: 7, isPrimary: true, bubbles: true,
  })));
}

// ---- freehand shape helpers (organic, never CAD-straight) -------------------

// One natural hand-drawn line between two points (subtle organic bow + micro-wobble).
function freeLine(x1, y1, x2, y2, color, size, opts = {}) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const nx = -(y2 - y1) / (len || 1), ny = (x2 - x1) / (len || 1);
  const bow = (opts.bow ?? (jitter(0.018) * len));
  const mx = (x1 + x2) / 2 + nx * bow;
  const my = (y1 + y2) / 2 + ny * bow;
  const pts = resample(splinePath([[x1, y1], [mx, my], [x2, y2]], 2), 1.5, opts.wobble ?? Math.min(1.1, len * 0.004));
  pen(pts, color, size, { pressure: opts.pressure ?? 0.35, speed: opts.speed ?? 1.15, pauseAfter: opts.pauseAfter ?? 65, duration: opts.duration });
}

// Natural hand-drawn curved arrow (optional curve bend + crisp two-stroke arrowhead).
function freeArrow(x1, y1, x2, y2, color, size, opts = {}) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const nx = -(y2 - y1) / (len || 1), ny = (x2 - x1) / (len || 1);
  const bend = opts.bend ?? jitter(0.03) * len;
  const mx = (x1 + x2) / 2 + nx * bend;
  const my = (y1 + y2) / 2 + ny * bend;
  const shaft = splinePath([[x1, y1], [mx, my], [x2, y2]], 2);
  pen(resample(shaft, 1.5, 0.55), color, size, { speed: opts.speed ?? 1.2, pauseAfter: 45 });
  // Tangent at arrowhead end.
  const endPrev = shaft[Math.max(0, shaft.length - 3)];
  const a = Math.atan2(y2 - endPrev[1], x2 - endPrev[0]);
  const h = opts.head ?? Math.max(11, Math.min(16, len * 0.14));
  const w1 = [x2 - h * Math.cos(a - 0.50), y2 - h * Math.sin(a - 0.50)];
  const w2 = [x2 - h * Math.cos(a + 0.50), y2 - h * Math.sin(a + 0.50)];
  pen(splinePath([w1, [x2, y2, 1], w2], 1.5), color, size, { speed: (opts.speed ?? 1.2) * 1.15, pauseAfter: opts.pauseAfter ?? 75 });
}

// Natural hand-drawn oval (slightly tilted, asymmetric harmonics, gentle overlap & lift).
function freeOval(cx, cy, rx, ry, color, size, opts = {}) {
  const tilt = opts.tilt ?? -0.06;
  const ct = Math.cos(tilt), st = Math.sin(tilt);
  const start = opts.start ?? -1.35;
  const span = opts.span ?? (Math.PI * 2 + 0.32);
  const h1 = rand() * 6.28, h2 = rand() * 6.28;
  const pts = [];
  const N = 72;
  for (let i = 0; i <= N; i++) {
    const u = i / N;
    const t = start + span * u;
    const mod = 1 + 0.04 * Math.sin(2 * t + h1) + 0.025 * Math.cos(3 * t + h2);
    // Natural spiral-out tail on overlap.
    const tail = u > 0.9 ? (u - 0.9) * 0.6 : 0;
    const lx = rx * (mod + tail) * Math.cos(t);
    const ly = ry * (mod - tail * 0.4) * Math.sin(t);
    pts.push([cx + lx * ct - ly * st, cy + lx * st + ly * ct]);
  }
  pen(pts, color, size, { speed: opts.speed ?? 1.25, pauseAfter: opts.pauseAfter ?? 80, duration: opts.duration });
}

// Natural hand-drawn rectangle / box as 4 brisk separate strokes (not a CAD polyline).
function freeBox(corners, color, size, opts = {}) {
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i], b = corners[(i + 1) % corners.length];
    freeLine(a[0], a[1], b[0], b[1], color, size, {
      ...opts,
      bow: jitter(0.015) * Math.hypot(b[0] - a[0], b[1] - a[1]),
      pauseAfter: i === corners.length - 1 ? (opts.pauseAfter ?? 80) : 45,
    });
  }
}

// Natural highlighter sweep (slightly arched, confident brisk swipe).
function highlight(x1, y1, x2, y2, color = YELLOW, size = 2.6, opts = {}) {
  const len = Math.hypot(x2 - x1, y2 - y1);
  const pts = splinePath([
    [x1, y1 + jitter(1.5)],
    [x1 + (x2 - x1) * 0.35, y1 + (y2 - y1) * 0.35 - 1.8 + jitter(1.2)],
    [x1 + (x2 - x1) * 0.72, y1 + (y2 - y1) * 0.72 + 1.2 + jitter(1.2)],
    [x2, y2 + jitter(1.5)],
  ], 2);
  pen(pts, color, size, {
    pressure: 0.4, directional: false,
    duration: opts.duration ?? Math.max(180, Math.min(340, len * 1.15)),
    pauseAfter: opts.pauseAfter ?? 90,
  });
}

// ---- single-stroke casual handwriting vector alphabet -----------------------
// Normalized to x-height = 1.0:
//   baseline = 0, lowercase top = -1.0, ascender = -1.68, cap = -1.56, descender = +0.56.
//   A trailing `, 1` on a point marks a pen-down corner/retrace (breaks spline tangent).
const GLYPHS = {
  // Lowercase
  a: { w: 0.80, s: [
    [[0.62, -0.82], [0.44, -1.00], [0.16, -0.86], [0.07, -0.44], [0.18, -0.04], [0.44, -0.02], [0.62, -0.34], [0.66, -0.86, 1], [0.64, -0.24], [0.71, 0.02]],
  ] },
  b: { w: 0.80, s: [
    [[0.14, -1.68], [0.13, -0.82], [0.12, -0.02, 1], [0.14, -0.68], [0.38, -0.98], [0.66, -0.82], [0.70, -0.42], [0.54, -0.04], [0.24, -0.02], [0.12, -0.14]],
  ] },
  c: { w: 0.68, s: [
    [[0.60, -0.82], [0.42, -1.00], [0.15, -0.82], [0.08, -0.42], [0.20, -0.04], [0.48, 0.01], [0.64, -0.12]],
  ] },
  d: { w: 0.82, s: [
    [[0.64, -0.80], [0.44, -0.99], [0.16, -0.84], [0.08, -0.42], [0.20, -0.03], [0.48, -0.04], [0.66, -0.46]],
    [[0.68, -1.68], [0.66, -0.82], [0.66, -0.14], [0.73, 0.02]],
  ] },
  e: { w: 0.74, s: [
    [[0.12, -0.46], [0.46, -0.48], [0.66, -0.66], [0.54, -0.98], [0.26, -0.98], [0.08, -0.66], [0.12, -0.18], [0.36, 0.02], [0.64, -0.08]],
  ] },
  f: { w: 0.54, s: [
    [[0.52, -1.56], [0.38, -1.70], [0.22, -1.54], [0.20, -0.82], [0.20, 0.02]],
    [[0.02, -0.96], [0.28, -0.98], [0.48, -0.97]],
  ] },
  g: { w: 0.80, s: [
    [[0.64, -0.82], [0.44, -1.00], [0.16, -0.84], [0.08, -0.44], [0.20, -0.04], [0.46, -0.05], [0.65, -0.42], [0.67, -0.92, 1], [0.64, 0.06], [0.54, 0.46], [0.30, 0.58], [0.10, 0.44]],
  ] },
  h: { w: 0.78, s: [
    [[0.13, -1.68], [0.12, -0.82], [0.12, 0.00, 1], [0.14, -0.64], [0.38, -0.98], [0.62, -0.82], [0.64, -0.34], [0.66, 0.02]],
  ] },
  i: { w: 0.32, s: [
    [[0.16, -0.95], [0.15, -0.42], [0.16, 0.01]],
    [[0.15, -1.36], [0.17, -1.31]],
  ] },
  j: { w: 0.40, s: [
    [[0.26, -0.95], [0.25, -0.12], [0.20, 0.42], [0.06, 0.56], [-0.04, 0.46]],
    [[0.26, -1.36], [0.28, -1.31]],
  ] },
  k: { w: 0.72, s: [
    [[0.13, -1.68], [0.12, -0.84], [0.12, 0.01]],
    [[0.60, -0.96], [0.36, -0.68], [0.15, -0.46, 1], [0.40, -0.26], [0.64, 0.02]],
  ] },
  l: { w: 0.34, s: [
    [[0.16, -1.68], [0.15, -0.78], [0.16, -0.08], [0.23, 0.01]],
  ] },
  m: { w: 1.18, s: [
    [[0.10, -0.96], [0.10, 0.00, 1], [0.12, -0.66], [0.34, -0.98], [0.54, -0.80], [0.56, -0.02, 1], [0.58, -0.66], [0.80, -0.98], [1.02, -0.80], [1.04, -0.32], [1.06, 0.02]],
  ] },
  n: { w: 0.78, s: [
    [[0.11, -0.96], [0.11, 0.00, 1], [0.14, -0.66], [0.38, -0.98], [0.62, -0.80], [0.64, -0.30], [0.66, 0.02]],
  ] },
  o: { w: 0.78, s: [
    [[0.44, -0.99], [0.16, -0.84], [0.08, -0.44], [0.20, -0.04], [0.48, 0.01], [0.68, -0.22], [0.68, -0.66], [0.50, -0.98], [0.36, -0.97]],
  ] },
  p: { w: 0.80, s: [
    [[0.13, -0.96], [0.12, -0.20], [0.11, 0.56]],
    [[0.14, -0.78], [0.38, -0.99], [0.66, -0.82], [0.70, -0.42], [0.54, -0.04], [0.26, -0.02], [0.13, -0.14]],
  ] },
  q: { w: 0.82, s: [
    [[0.65, -0.80], [0.44, -0.99], [0.16, -0.82], [0.08, -0.42], [0.20, -0.04], [0.48, -0.05], [0.66, -0.42]],
    [[0.67, -0.96], [0.66, -0.12], [0.66, 0.56], [0.74, 0.46]],
  ] },
  r: { w: 0.56, s: [
    [[0.13, -0.96], [0.12, 0.00, 1], [0.15, -0.64], [0.34, -0.96], [0.50, -0.92]],
  ] },
  s: { w: 0.66, s: [
    [[0.56, -0.86], [0.38, -1.00], [0.14, -0.90], [0.12, -0.68], [0.34, -0.52], [0.56, -0.38], [0.58, -0.14], [0.38, 0.02], [0.14, -0.04], [0.08, -0.12]],
  ] },
  t: { w: 0.54, s: [
    [[0.24, -1.46], [0.22, -0.68], [0.24, -0.08], [0.38, 0.02], [0.48, -0.04]],
    [[0.04, -0.96], [0.28, -0.98], [0.48, -0.96]],
  ] },
  u: { w: 0.78, s: [
    [[0.12, -0.96], [0.11, -0.36], [0.22, -0.02], [0.46, -0.04], [0.64, -0.44], [0.66, -0.94, 1], [0.65, -0.26], [0.70, 0.02]],
  ] },
  v: { w: 0.72, s: [
    [[0.08, -0.96], [0.22, -0.46], [0.36, 0.02, 1], [0.50, -0.46], [0.66, -0.96]],
  ] },
  w: { w: 1.08, s: [
    [[0.06, -0.96], [0.18, -0.44], [0.29, 0.01, 1], [0.43, -0.44], [0.54, -0.80, 1], [0.66, -0.42], [0.78, 0.01, 1], [0.92, -0.46], [1.02, -0.96]],
  ] },
  x: { w: 0.68, s: [
    [[0.10, -0.96], [0.36, -0.48], [0.60, 0.01]],
    [[0.60, -0.96], [0.34, -0.48], [0.09, 0.01]],
  ] },
  y: { w: 0.74, s: [
    [[0.10, -0.96], [0.14, -0.34], [0.28, -0.02], [0.50, -0.10], [0.64, -0.56], [0.66, -0.95, 1], [0.60, 0.04], [0.46, 0.46], [0.24, 0.58], [0.10, 0.46]],
  ] },
  z: { w: 0.66, s: [
    [[0.10, -0.94], [0.36, -0.96], [0.58, -0.94, 1], [0.34, -0.48], [0.10, -0.02, 1], [0.36, -0.01], [0.60, -0.02]],
  ] },

  // Uppercase
  A: { w: 0.96, s: [
    [[0.08, 0.02], [0.28, -0.78], [0.48, -1.56, 1], [0.68, -0.78], [0.88, 0.02]],
    [[0.22, -0.56], [0.48, -0.58], [0.74, -0.56]],
  ] },
  B: { w: 0.92, s: [
    [[0.14, -1.56], [0.13, -0.78], [0.13, 0.00]],
    [[0.14, -1.54], [0.54, -1.56], [0.76, -1.36], [0.72, -1.04], [0.48, -0.84], [0.16, -0.82, 1], [0.56, -0.80], [0.82, -0.58], [0.78, -0.18], [0.52, 0.00], [0.13, 0.00]],
  ] },
  C: { w: 0.90, s: [
    [[0.80, -1.32], [0.58, -1.58], [0.24, -1.42], [0.08, -0.82], [0.20, -0.16], [0.54, 0.02], [0.82, -0.16]],
  ] },
  D: { w: 0.94, s: [
    [[0.14, -1.56], [0.13, -0.78], [0.13, 0.00]],
    [[0.14, -1.54], [0.52, -1.54], [0.80, -1.24], [0.84, -0.74], [0.72, -0.22], [0.44, 0.00], [0.13, 0.00]],
  ] },
  E: { w: 0.84, s: [
    [[0.15, -1.56], [0.14, -0.78], [0.14, 0.00]],
    [[0.15, -1.55], [0.46, -1.56], [0.76, -1.55]],
    [[0.15, -0.82], [0.42, -0.83], [0.66, -0.82]],
    [[0.14, 0.00], [0.46, 0.01], [0.78, 0.00]],
  ] },
  F: { w: 0.80, s: [
    [[0.15, -1.56], [0.14, -0.78], [0.14, 0.02]],
    [[0.15, -1.55], [0.46, -1.56], [0.74, -1.54]],
    [[0.15, -0.82], [0.40, -0.83], [0.62, -0.82]],
  ] },
  G: { w: 0.96, s: [
    [[0.82, -1.34], [0.58, -1.58], [0.24, -1.40], [0.09, -0.78], [0.22, -0.14], [0.56, 0.02], [0.82, -0.16], [0.84, -0.64, 1], [0.46, -0.66]],
  ] },
  H: { w: 0.94, s: [
    [[0.14, -1.56], [0.13, -0.78], [0.13, 0.02]],
    [[0.80, -1.56], [0.79, -0.78], [0.79, 0.02]],
    [[0.14, -0.80], [0.46, -0.82], [0.79, -0.80]],
  ] },
  I: { w: 0.44, s: [
    [[0.22, -1.56], [0.21, -0.78], [0.21, 0.02]],
  ] },
  J: { w: 0.74, s: [
    [[0.58, -1.56], [0.56, -0.62], [0.48, -0.12], [0.28, 0.02], [0.10, -0.16]],
  ] },
  K: { w: 0.88, s: [
    [[0.14, -1.56], [0.13, -0.78], [0.13, 0.02]],
    [[0.78, -1.54], [0.46, -1.12], [0.16, -0.74, 1], [0.48, -0.38], [0.80, 0.02]],
  ] },
  L: { w: 0.80, s: [
    [[0.15, -1.56], [0.14, -0.76], [0.14, 0.00, 1], [0.46, 0.01], [0.74, 0.00]],
  ] },
  M: { w: 1.24, s: [
    [[0.12, 0.02], [0.14, -0.78], [0.16, -1.56, 1], [0.40, -0.94], [0.62, -0.44, 1], [0.84, -0.96], [1.08, -1.56, 1], [1.10, -0.78], [1.12, 0.02]],
  ] },
  N: { w: 0.96, s: [
    [[0.14, 0.02], [0.14, -0.78], [0.15, -1.56, 1], [0.48, -0.78], [0.81, 0.01, 1], [0.82, -0.78], [0.83, -1.56]],
  ] },
  O: { w: 0.98, s: [
    [[0.52, -1.57], [0.20, -1.36], [0.09, -0.78], [0.22, -0.16], [0.52, 0.02], [0.82, -0.22], [0.88, -0.82], [0.76, -1.40], [0.48, -1.56]],
  ] },
  P: { w: 0.86, s: [
    [[0.14, -1.56], [0.13, -0.78], [0.13, 0.02]],
    [[0.14, -1.54], [0.52, -1.56], [0.78, -1.36], [0.76, -0.98], [0.52, -0.78], [0.15, -0.78]],
  ] },
  Q: { w: 1.00, s: [
    [[0.52, -1.57], [0.20, -1.36], [0.09, -0.78], [0.22, -0.16], [0.52, 0.02], [0.82, -0.22], [0.88, -0.82], [0.76, -1.40], [0.48, -1.56]],
    [[0.56, -0.34], [0.74, -0.14], [0.90, 0.06]],
  ] },
  R: { w: 0.90, s: [
    [[0.14, -1.56], [0.13, -0.78], [0.13, 0.02]],
    [[0.14, -1.54], [0.52, -1.56], [0.76, -1.36], [0.74, -1.00], [0.48, -0.80], [0.15, -0.78, 1], [0.48, -0.44], [0.80, 0.02]],
  ] },
  S: { w: 0.86, s: [
    [[0.74, -1.36], [0.52, -1.58], [0.20, -1.46], [0.14, -1.16], [0.38, -0.90], [0.70, -0.68], [0.78, -0.32], [0.54, 0.02], [0.20, -0.02], [0.10, -0.18]],
  ] },
  T: { w: 0.88, s: [
    [[0.06, -1.55], [0.44, -1.56], [0.82, -1.55]],
    [[0.44, -1.55], [0.43, -0.78], [0.43, 0.02]],
  ] },
  U: { w: 0.94, s: [
    [[0.14, -1.56], [0.13, -0.64], [0.26, -0.10], [0.52, 0.02], [0.76, -0.16], [0.82, -0.72], [0.83, -1.56]],
  ] },
  V: { w: 0.92, s: [
    [[0.08, -1.56], [0.28, -0.76], [0.46, 0.02, 1], [0.64, -0.76], [0.84, -1.56]],
  ] },
  W: { w: 1.32, s: [
    [[0.06, -1.56], [0.22, -0.74], [0.34, 0.02, 1], [0.52, -0.68], [0.66, -1.18, 1], [0.80, -0.66], [0.96, 0.02, 1], [1.10, -0.76], [1.24, -1.56]],
  ] },
  X: { w: 0.88, s: [
    [[0.10, -1.56], [0.44, -0.78], [0.78, 0.02]],
    [[0.78, -1.56], [0.44, -0.78], [0.10, 0.02]],
  ] },
  Y: { w: 0.86, s: [
    [[0.08, -1.56], [0.26, -1.14], [0.44, -0.78]],
    [[0.78, -1.56], [0.60, -1.14], [0.44, -0.78, 1], [0.43, -0.38], [0.43, 0.02]],
  ] },
  Z: { w: 0.84, s: [
    [[0.10, -1.55], [0.42, -1.56], [0.74, -1.55, 1], [0.42, -0.78], [0.10, 0.00, 1], [0.42, 0.01], [0.76, 0.00]],
  ] },

  // Digits
  "0": { w: 0.82, s: [[[0.44, -1.54], [0.18, -1.30], [0.10, -0.76], [0.20, -0.16], [0.44, 0.01], [0.68, -0.22], [0.72, -0.82], [0.62, -1.36], [0.42, -1.54]]] },
  "1": { w: 0.50, s: [[[0.12, -1.24], [0.30, -1.54, 1], [0.29, -0.76], [0.29, 0.01]]] },
  "2": { w: 0.80, s: [[[0.12, -1.24], [0.34, -1.54], [0.64, -1.42], [0.68, -1.08], [0.44, -0.66], [0.12, -0.02, 1], [0.44, -0.01], [0.74, -0.02]]] },
  "3": { w: 0.78, s: [[[0.14, -1.36], [0.42, -1.56], [0.68, -1.36], [0.62, -1.00], [0.34, -0.82, 1], [0.64, -0.70], [0.72, -0.30], [0.46, 0.02], [0.16, -0.06], [0.10, -0.16]]] },
  "4": { w: 0.82, s: [[[0.54, -1.54], [0.30, -1.02], [0.08, -0.52, 1], [0.42, -0.52], [0.76, -0.52]], [[0.56, -1.52], [0.55, -0.76], [0.55, 0.02]]] },
  "5": { w: 0.78, s: [[[0.66, -1.54], [0.38, -1.55], [0.16, -1.54, 1], [0.14, -0.88, 1], [0.42, -1.00], [0.68, -0.82], [0.70, -0.34], [0.46, 0.02], [0.16, -0.06]]] },
  "6": { w: 0.80, s: [[[0.62, -1.44], [0.34, -1.52], [0.14, -1.04], [0.12, -0.32], [0.34, 0.02], [0.64, -0.14], [0.68, -0.56], [0.46, -0.80], [0.18, -0.66]]] },
  "7": { w: 0.76, s: [[[0.10, -1.54], [0.42, -1.55], [0.70, -1.54, 1], [0.48, -0.78], [0.28, 0.02]]] },
  "8": { w: 0.80, s: [[[0.44, -0.82], [0.18, -1.04], [0.20, -1.42], [0.46, -1.56], [0.68, -1.36], [0.62, -1.00], [0.36, -0.78], [0.14, -0.46], [0.18, -0.08], [0.46, 0.02], [0.70, -0.20], [0.66, -0.58], [0.42, -0.82]]] },
  "9": { w: 0.80, s: [[[0.64, -1.24], [0.44, -1.54], [0.16, -1.36], [0.14, -0.94], [0.40, -0.76], [0.64, -0.94], [0.66, -1.38, 1], [0.62, -0.52], [0.46, 0.02]]] },

  // Punctuation & symbols
  ".": { w: 0.28, s: [[[0.13, -0.06], [0.16, -0.01]]] },
  ",": { w: 0.30, s: [[[0.16, -0.08], [0.14, 0.10], [0.06, 0.24]]] },
  ":": { w: 0.30, s: [[[0.14, -0.74], [0.16, -0.68]], [[0.14, -0.08], [0.16, -0.02]]] },
  "-": { w: 0.56, s: [[[0.10, -0.48], [0.28, -0.49], [0.46, -0.48]]] },
  "=": { w: 0.74, s: [[[0.10, -0.66], [0.36, -0.67], [0.64, -0.66]], [[0.10, -0.34], [0.36, -0.35], [0.64, -0.34]]] },
  "+": { w: 0.74, s: [[[0.37, -0.84], [0.37, -0.18]], [[0.10, -0.50], [0.64, -0.50]]] },
  "'": { w: 0.26, s: [[[0.14, -1.56], [0.12, -1.32], [0.08, -1.16]]] },
  "!": { w: 0.32, s: [[[0.16, -1.54], [0.15, -0.42]], [[0.15, -0.08], [0.17, -0.02]]] },
  "?": { w: 0.74, s: [[[0.14, -1.26], [0.36, -1.54], [0.64, -1.40], [0.62, -1.08], [0.38, -0.78], [0.36, -0.44]], [[0.36, -0.08], [0.38, -0.02]]] },
  "(": { w: 0.44, s: [[[0.34, -1.62], [0.16, -1.14], [0.14, -0.48], [0.22, 0.04], [0.36, 0.24]]] },
  ")": { w: 0.44, s: [[[0.10, -1.62], [0.28, -1.14], [0.30, -0.48], [0.22, 0.04], [0.08, 0.24]]] },
  "/": { w: 0.58, s: [[[0.48, -1.56], [0.28, -0.74], [0.10, 0.14]]] },
  "&": { w: 0.96, s: [[[0.84, -0.58], [0.56, -0.14], [0.24, 0.02], [0.08, -0.22], [0.26, -0.60], [0.56, -1.04], [0.60, -1.42], [0.40, -1.56], [0.22, -1.36], [0.30, -0.94], [0.60, -0.34], [0.84, 0.02]]] },
  "·": { w: 0.36, s: [[[0.17, -0.52], [0.20, -0.48]]] },
  " ": { w: 0.52, s: [] },
};

/**
 * Writes `text` in natural stroke-order handwriting with baseline at (x, y).
 * `size` is the x-height scale in page units (~15 for body notes, ~22 for titles).
 */
function write(text, x, y, size, color, width, opts = {}) {
  const xh = size * 0.62; // convert font-like size arg to x-height so existing layouts match nicely
  const baseSlant = opts.slant ?? 0.11;
  const speed = opts.speed ?? 1.25;
  const tracking = opts.tracking ?? 0.14;
  const pressure = opts.pressure ?? 0.34;
  let cx = x;
  let driftY = 0;

  for (let idx = 0; idx < text.length; idx++) {
    const ch = text[idx];
    const g = GLYPHS[ch] ?? GLYPHS[ch.toLowerCase()];
    if (!g) { cx += xh * 0.45; continue; }
    if (!g.s.length) {
      cx += g.w * xh * (1 + jitter(0.06));
      waitMs(Math.round(95 / speed));
      continue;
    }

    // Gentle per-character human variation (never identical twins).
    driftY = driftY * 0.65 + jitter(xh * 0.032);
    const scX = 1 + jitter(0.035);
    const scY = 1 + jitter(0.035);
    const slant = baseSlant + jitter(0.025);
    const strokes = g.s;

    for (let si = 0; si < strokes.length; si++) {
      const raw = strokes[si].map(([gx, gy, corner]) => {
        const jx = gx + jitter(0.018);
        const jy = gy + jitter(0.018);
        const px = cx + (jx * scX - jy * slant) * xh;
        const py = y + driftY + jy * scY * xh;
        return corner ? [px, py, 1] : [px, py];
      });
      const smooth = splinePath(raw, Math.max(0.8, xh * 0.07));
      const isDot = strokes[si].length === 2 && Math.hypot(
        strokes[si][1][0] - strokes[si][0][0], strokes[si][1][1] - strokes[si][0][1],
      ) < 0.15;
      const pause = si < strokes.length - 1 ? Math.round(35 / speed) : Math.round(45 / speed);
      pen(smooth, color, width, {
        pressure: isDot ? pressure * 1.1 : pressure,
        speed: isDot ? speed * 1.3 : speed,
        pauseAfter: pause,
        duration: isDot ? Math.max(45, Math.round(60 / speed)) : null,
      });
    }
    cx += (g.w + tracking) * xh * (1 + jitter(0.03));
  }
  return cx;
}

// ---- reusable note content --------------------------------------------------

function physicsLeftColumn() {
  write("Newton's laws", 64, L(3), 32, BLUE, 4.5, { speed: 1.5 });
  freeLine(62, L(3) + 12, 316, L(3) + 10, RED, 2.6, { bow: 3.5, wobble: 0.9, speed: 1.5 });

  write("1. Inertia: velocity stays constant", 68, L(5), 24, INK, 2.6, { speed: 1.5 });
  write("   unless a net force acts", 68, L(6), 24, INK, 2.6, { speed: 1.5 });
  write("2. F = m a", 68, L(7), 24, INK, 2.6, { speed: 1.5 });
  write("3. Equal and opposite reaction", 68, L(8), 24, INK, 2.6, { speed: 1.5 });
  choose(INK, 2.6);
}

function physicsDiagram(speed = 1.45) {
  // Natural incline drawn as 3 brisk separate strokes (never a CAD triangle).
  const baseY = L(9) + 4;
  freeLine(585, baseY, 920, baseY - 2, INK, 2.6, { bow: 2.2, speed, pauseAfter: 50 });
  freeLine(918, baseY, 916, L(3) + 18, INK, 2.6, { bow: -1.8, speed, pauseAfter: 50 });
  freeLine(916, L(3) + 20, 587, baseY - 1, INK, 2.6, { bow: -3.2, speed, pauseAfter: 80 });

  // Tilted block resting on the slope.
  const ang = Math.atan2(baseY - (L(3) + 20), 916 - 587);
  const cx = 758, cy = baseY - (758 - 587) * Math.tan(ang) - 2;
  const u = [Math.cos(ang), -Math.sin(ang)];
  const nrm = [-Math.sin(ang), -Math.cos(ang)];
  const s = 54;
  const P = (a, b) => [cx + u[0] * a + nrm[0] * b, cy + u[1] * a + nrm[1] * b];
  freeBox([P(-s / 2, 0), P(-s / 2, s), P(s / 2, s), P(s / 2, 0)], BLUE, 2.6, { speed, pauseAfter: 80 });

  const c0 = P(0, s / 2);
  freeArrow(c0[0], c0[1], c0[0] + 2, c0[1] + 108, RED, 2.6, { bend: -2.5, speed, pauseAfter: 55 });
  write("mg", c0[0] + 14, c0[1] + 98, 22, RED, 2.6, { speed: speed * 1.1 });
  freeArrow(c0[0], c0[1], c0[0] + nrm[0] * 98, c0[1] + nrm[1] * 98, GREEN, 2.6, { bend: 2.2, speed, pauseAfter: 55 });
  write("N", c0[0] + nrm[0] * 98 - 28, c0[1] + nrm[1] * 98 + 8, 22, GREEN, 2.6, { speed: speed * 1.1 });
}

function noteScene() {
  physicsLeftColumn();
  selectTool("Highlighter", false);
  highlight(92, L(7) - 9, 198, L(7) - 10, YELLOW, 2.6, { pauseAfter: 40 });
  selectTool("Pen", false);
  freeOval(146, L(7) - 9, 58, 20, ORANGE, 2.6, { pauseAfter: 40 });
  physicsDiagram();

  // Velocity-time sketch below.
  freeArrow(78, L(16), 78, L(11) - 8, INK, 2.6, { bend: -1.5, pauseAfter: 40 });
  freeArrow(78, L(16), 495, L(16), INK, 2.6, { bend: 1.8, pauseAfter: 40 });
  write("v", 50, L(11) + 4, 23, INK, 2.6, { speed: 1.5 });
  write("t", 506, L(16) + 7, 23, INK, 2.6, { speed: 1.5 });
  const expPts = Array.from({ length: 50 }, (_, i) => {
    const t = (i / 49) * 395;
    return [82 + t, L(16) - 6 - 148 * (1 - Math.exp(-t / 105))];
  });
  pen(resample(expPts, 2, 0.9), ORANGE, 4.5, { speed: 1.4, pauseAfter: 40 });
  freeLine(82, L(16) - 4, 472, L(12) + 8, BLUE, 1.6, { bow: -4, speed: 1.4, pauseAfter: 40 });
  write("terminal velocity", 268, L(12) - 12, 21, ORANGE, 2.6, { speed: 1.5 });

  write("p = m v", 590, L(12), 27, INK, 2.6, { speed: 1.5 });
  write("momentum conserved", 590, L(13) + 4, 20, INK, 1.6, { speed: 1.5 });
  write("in a closed system", 590, L(14) + 4, 20, INK, 1.6, { speed: 1.5 });
  choose(INK, 2.6);
}

function velocityNote() {
  write("Velocity & momentum", 64, L(3), 31, BLUE, 4.5, { speed: 1.5 });
  freeLine(62, L(3) + 12, 412, L(3) + 10, ORANGE, 2.6, { bow: 3, wobble: 0.8, speed: 1.5 });

  // Velocity-time graph at top.
  freeArrow(78, L(11), 78, L(5) - 6, INK, 2.6, { bend: -1.5, pauseAfter: 30 });
  freeArrow(78, L(11), 540, L(11), INK, 2.6, { bend: 1.8, pauseAfter: 30 });
  write("v", 48, L(5) + 6, 24, INK, 2.6, { speed: 1.5 });
  write("t", 554, L(11) + 7, 24, INK, 2.6, { speed: 1.5 });
  const expPts = Array.from({ length: 50 }, (_, i) => {
    const t = (i / 49) * 435;
    return [82 + t, L(11) - 6 - 178 * (1 - Math.exp(-t / 115))];
  });
  pen(resample(expPts, 2, 0.9), ORANGE, 4.5, { speed: 1.4, pauseAfter: 30 });
  freeLine(82, L(11) - 4, 510, L(6) + 12, BLUE, 1.6, { bow: -4, speed: 1.4, pauseAfter: 30 });
  write("terminal velocity", 280, L(6) - 6, 22, ORANGE, 2.6, { speed: 1.5 });

  // Momentum notes on the right & below.
  write("p = m v", 620, L(6), 28, GREEN, 2.6, { speed: 1.5 });
  freeOval(680, L(6) - 9, 82, 24, GREEN, 1.6, { pauseAfter: 30 });
  write("Conserved in a", 620, L(8), 22, INK, 2.6, { speed: 1.5 });
  write("closed system:", 620, L(9), 22, INK, 2.6, { speed: 1.5 });
  write("p1 + p2 = const", 620, L(10) + 6, 22, INK, 2.6, { speed: 1.5 });

  selectTool("Highlighter", false);
  highlight(68, L(13) - 10, 324, L(13) - 11, YELLOW, 2.6, { pauseAfter: 30 });
  selectTool("Pen", false);
  write("Impulse: J = F dt", 72, L(13), 25, INK, 2.6, { speed: 1.5 });
  write("- area under the F-t curve", 82, L(15) - 4, 22, INK, 2.6, { speed: 1.5 });
  write("- equals change in momentum", 82, L(16) - 4, 22, INK, 2.6, { speed: 1.5 });
  choose(INK, 2.6);
}

// ---- scenes for README media ------------------------------------------------

// Scene 1 (showcase): Five drawing tools, live pressure variation & Apple Pencil hover.
// Starts with neat sample lines already on the page so the GIF gets right to the action.
function inkScene() {
  resetSeed(21);
  // Pre-populated clean comparison sheet so the GIF jumps right into action.
  write("Ink and pressure", 68, L(3), 32, BLUE, 4.5);
  selectTool("Pen", false);
  write("Fountain pen", 72, L(5) + 4, 22, INK, 2.6);
  selectTool("Ballpoint", false);
  write("Ballpoint", 72, L(7) + 4, 22, INK, 1.6);
  write("crisp, steady line", 340, L(7) + 4, 22, BLUE, 1.6);
  selectTool("Brush", false);
  write("Brush", 72, L(9) + 4, 22, RED, 2.6);
  selectTool("Pencil", false);
  write("Pencil", 72, L(11) + 4, 22, INK, 2.6);
  selectTool("Pen", false);
  choose(INK, 2.6);
  flush();

  // Live recording (~6.5 s total).
  act(() => window.pad?.setOptions({ pressure: 0.95 }));
  hold(8);

  // 1. Fountain pen: hover dot glides in, writes a natural tapered phrase with varied pressure.
  hoverGlide([[295, L(5) + 18], [340, L(5) - 4]], 200, 70);
  write("light to heavy", 340, L(5) + 4, 24, INK, 2.6, { speed: 1.9, pressure: 0.42 });
  waitMs(100);

  // 2. Brush: tap Brush -> bold organic freehand swoosh (not a mechanical sine wave) showing wide pressure dynamic range.
  tapBtn(() => btn("Brush"), 140);
  choose(RED, 4.5);
  hoverGlide([[305, L(9) + 14], [342, L(9) - 2]], 180, 60);
  const brushStroke = splinePath([
    [342, L(9) - 2], [405, L(9) - 18], [468, L(9) + 10], [535, L(9) - 22],
    [608, L(9) + 12], [685, L(9) - 16], [762, L(9) + 4], [820, L(9) - 10],
  ], 2);
  pen(brushStroke, RED, 4.5, {
    duration: 720, pauseAfter: 140,
    pressure: (u, dy) => Math.max(0.03, Math.min(0.7, (0.04 + 0.52 * Math.sin(Math.PI * Math.pow(u, 0.85))) * (1 + 0.25 * dy))),
  });

  // 3. Pencil: soft textured graphite sample.
  tapBtn(() => btn("Pencil"), 140);
  choose(INK, 2.6);
  write("soft graphite", 340, L(11) + 4, 22, INK, 2.6, { speed: 1.95 });
  waitMs(110);

  // 4. Highlighter: translucent yellow hover disc glides in, sweeps over the title.
  tapBtn(() => btn("Highlighter"), 150);
  choose(YELLOW, 4.5);
  hoverGlide([[290, L(3) + 26], [64, L(3) - 10]], 300, 90);
  highlight(64, L(3) - 10, 314, L(3) - 12, YELLOW, 4.5, { duration: 320, pauseAfter: 120 });
  hoverGlide([[314, L(3) - 12], [420, L(3) + 16]], 220, 80);
  hoverLeave();
  hold(28);
}

// Scene 2 (showcase): Lasso select, drag, recolour, erase whole stroke, undo.
// Starts with a clean note & diagram already on the page!
function lassoScene() {
  resetSeed(42);
  write("System layout", 68, L(3), 32, BLUE, 4.5);
  write("- local .handwrite files", 74, L(5), 23, INK, 2.6);
  write("- syncs with your vault", 74, L(6) + 2, 23, INK, 2.6);
  write("- embed in Markdown", 74, L(7) + 4, 23, INK, 2.6);

  // A neat little sketch on the lower-left (well clear of the bottom toolbar).
  freeBox([[140, L(9) + 6], [320, L(9) + 6], [320, L(11) + 12], [140, L(11) + 12]], INK, 2.6, { pauseAfter: 20 });
  write("iPad", 195, L(10) + 16, 25, INK, 2.6);
  freeArrow(230, L(11) + 16, 230, L(13) + 2, INK, 2.6, { bend: 2, pauseAfter: 20 });
  freeBox([[140, L(13) + 6], [320, L(13) + 6], [320, L(15) + 12], [140, L(15) + 12]], INK, 2.6, { pauseAfter: 20 });
  write("Vault", 188, L(14) + 16, 25, INK, 2.6);

  // One stray orange underline to erase & undo at the end.
  freeLine(66, L(3) + 12, 286, L(3) + 10, ORANGE, 2.6, { bow: 4, wobble: 1.2 });
  choose(INK, 2.6);
  flush();

  // Live recording (~6 s total).
  hold(10);
  tapBtn(() => btn("Lasso"), 180);

  // Organic freehand lasso loop around the diagram.
  const loop = [];
  for (let i = 0; i <= 64; i++) {
    const u = i / 64;
    const t = -1.1 + u * (Math.PI * 2 + 0.12);
    const mod = 1 + 0.05 * Math.sin(2 * t + 0.7) + 0.03 * Math.cos(3 * t + 1.4);
    loop.push([232 + 126 * mod * Math.cos(t), L(12) + 10 + 132 * mod * Math.sin(t)]);
  }
  pen(loop, null, 0, { duration: 640, pauseAfter: 200, directional: false });

  // Drag the selected diagram smoothly across to the open right side.
  const drag = splinePath([[245, L(12) + 8], [455, L(10) + 12], [685, L(9) + 6]], 3);
  pen(drag, null, 0, { duration: 720, pauseAfter: 220, directional: false });

  // Recolour to blue.
  tapBtn(() => [...root.querySelectorAll(".handwrite-swatch")][2]?.closest("button"), 320);

  // Tap empty paper to drop selection.
  pen([[470, L(14)], [471, L(14)]], null, 0, { duration: 60, pauseAfter: 160, directional: false });

  // Switch to Eraser, hover over the underline, swipe to remove whole stroke, then Undo!
  tapBtn(() => btn("Eraser"), 170);
  hoverGlide([[350, L(4)], [292, L(3) + 10]], 240, 120);
  pen(splinePath([[288, L(3) + 10], [210, L(3) + 14], [140, L(3) + 8]], 2), null, 0, { duration: 220, pauseAfter: 300, directional: false });
  tapBtn(() => btn("Undo"), 240);
  choose(INK, 2.6);
  hold(28);
}

// Scene 3 (showcase): Infinite canvas & zoom.
// Starts with a clean mind-map already drawn on dotted paper, zooms out, adds branches, snaps back to 100%.
function canvasScene() {
  resetSeed(77);
  act(() => e.setCanvas("infinite"));
  flush();

  // Pre-populated central map on dotted infinite canvas.
  write("Release plan", 375, 340, 38, BLUE, 4.5);
  freeOval(485, 324, 152, 46, ORANGE, 2.6, { pauseAfter: 20 });
  freeArrow(338, 306, 200, 212, GREEN, 2.6, { bend: -14, pauseAfter: 20 });
  write("120 fps ink", 62, 186, 28, GREEN, 2.6);
  freeArrow(632, 308, 768, 220, RED, 2.6, { bend: 12, pauseAfter: 20 });
  write("embeds", 772, 204, 28, RED, 2.6);
  freeArrow(460, 372, 345, 476, INK, 2.6, { bend: 10, pauseAfter: 20 });
  write("offline sync", 198, 516, 28, INK, 2.6);
  choose(BLUE, 4.5);
  flush();

  // Live recording (~6 s total).
  hold(14);
  tapBtn(() => zoomBtn("Zoom out"), 260);
  tapBtn(() => zoomBtn("Zoom out"), 360);

  // Add two fresh branches out into the newly exposed infinite canvas space!
  act(() => {
    const s = e.surface, x0 = s.ox / s.scale, y0 = s.oy / s.scale;
    const w = scroller.clientWidth / s.scale, h = scroller.clientHeight / s.scale;
    const P = (fx, fy) => [x0 + fx * w, y0 + fy * h];
    const [tx1, ty1] = P(0.75, 0.70);
    freeArrow(618, 356, tx1, ty1, BLUE, 4.5, { bend: -18, head: 22, speed: 1.4, pauseAfter: 80 });
    write("hover preview", tx1 - 30, ty1 + 52, 44, BLUE, 4.5, { speed: 1.9 });
    waitMs(120);
    const [tx2, ty2] = P(0.20, 0.70);
    freeArrow(338, 358, tx2, ty2, ORANGE, 4.5, { bend: 16, head: 22, speed: 1.4, pauseAfter: 80 });
    write("split view", tx2 - 100, ty2 + 64, 44, ORANGE, 4.5, { speed: 1.9 });
    waitMs(380);
    tapBtn(() => zoomBtn("Reset zoom"), 120);
    hold(30);
  });
}

// Specimen sheet for verifying every glyph visually.
function specimenScene() {
  resetSeed(13);
  write("Handwrite: Apple Pencil notes", 54, L(3), 32, BLUE, 4.5);
  write("abcdefghijklmnopqrstuvwxyz", 54, L(5), 25, INK, 2.6);
  write("ABCDEFGHIJKLMNOPQRSTUVWXYZ", 54, L(7), 25, INK, 2.6);
  write("0123456789 . , : - = + ' ! ? ( ) /", 54, L(9), 24, INK, 2.6);
  write("The quick brown fox jumps over the lazy dog.", 54, L(11), 24, INK, 2.6);
  write("1. F = ma   2. p = mv   3. E = mc2", 54, L(13), 24, RED, 2.6);
  flush();
}

Object.assign(window, {
  FPS, attachInk, setup, resetSeed, act, hold, waitMs, btn, zoomBtn, tapBtn, choose, selectTool,
  pen, hoverGlide, hoverLeave, freeLine, freeArrow, freeOval, freeBox, highlight,
  write, resample, splinePath, L, INK, RED, BLUE, GREEN, ORANGE, YELLOW,
  physicsLeftColumn, physicsDiagram, velocityNote, noteScene, inkScene, lassoScene, canvasScene, specimenScene,
});
