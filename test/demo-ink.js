// Synthetic Apple Pencil input for the README screenshots and GIFs, shared by
// test/demo.html and scripts/record-obsidian.mjs (which injects it into Obsidian).
// Handwriting comes from tracing the centre line of a handwriting font.
// Call attachInk() with the engine, its scroller and the toolbar's root first.
let e, scroller, tipEl = null, root = document;
function attachInk(t) { e = t.engine; scroller = t.scroller; tipEl = t.tip || null; root = t.root || document; }

// Deterministic randomness, so every run writes the same note.
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);

// Everything is queued, so a recorder can play it back a few events per frame.
// cost 0: instant; cost 1: one pencil sample; frame: ends the current frame.
const queue = [];
const act = (run) => queue.push({ run, cost: 0 });
const hold = (frames) => { for (let i = 0; i < frames; i++) queue.push({ run() {}, frame: true }); };
window.step = (budget) => {
  let used = 0;
  while (queue.length) {
    const it = queue[0];
    if (it.frame && used > 0) break;
    queue.shift();
    it.run();
    used += it.cost || 0;
    if (it.frame || used >= budget) break;
  }
  return queue.length;
};
window.flush = () => { while (queue.length) queue.shift().run(); };
window.queueSize = () => queue.reduce((a, it) => a + (it.cost || 0), 0);

const COLORS = ["", "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#ffd43b"], SIZES = [1.6, 2.6, 4.5];
const btn = (label) => root.querySelector(`.handwrite-btn[aria-label="${label}"]`);
const zoomBtn = (label) => root.querySelector(`.handwrite-zoom-btn[aria-label="${label}"]`);
// Taps an entry in the open toolbar menu, by its text.
const menuItem = (text) => [...root.querySelectorAll(".handwrite-item")].find((b) => b.textContent === text);
// Picks colour and width with the real toolbar buttons, so the GIFs show it.
function choose(color, size) {
  act(() => {
    if (e.tool !== e.pen || e.color !== color) root.querySelectorAll(".handwrite-swatch")[COLORS.indexOf(color)].closest("button").click();
    if (e.size !== size) root.querySelectorAll(".handwrite-dot")[SIZES.indexOf(size)].closest("button").click();
  });
}

let unit = 1, box = { left: 0, top: 0 };
function moveTip(ev) {
  if (!tipEl) return;
  tipEl.style.display = ev ? "block" : "none";
  if (ev) tipEl.style.transform = `translate(${ev.clientX}px, ${ev.clientY}px)`;
}
/** `pressure` is a number or a function of progress along the stroke (0..1). */
function pen(points, color, size, pressure = 0.32) {
  if (color !== null) choose(color, size);
  const n = points.length;
  const at = (i) => {
    const [x, y] = points[i];
    // Light at the start and end of a stroke, as a real hand is.
    const t = n < 2 ? 1 : Math.min(1, i / 6, (n - 1 - i) / 6);
    const p = typeof pressure === "function" ? pressure(i / Math.max(1, n - 1)) : pressure * (0.55 + 0.45 * t) + 0.06 * Math.sin(i / 9);
    // Read the view when the sample is sent, so strokes land right after zooming or scrolling.
    const s = e.surface;
    const cx = s ? box.left + x * s.scale - s.ox : box.left + x * unit, cy = s ? box.top + y * s.scale - s.oy : box.top + y * unit;
    return { clientX: cx, clientY: cy, pressure: p,
             pointerType: "pen", pointerId: 7, isPrimary: true, bubbles: true, cancelable: true };
  };
  const send = (type, ev) => { scroller.dispatchEvent(new PointerEvent(type, ev)); moveTip(type === "pointerup" ? null : ev); };
  queue.push({ cost: 1, run: () => send("pointerdown", { ...at(0), button: 0, buttons: 1 }) });
  for (let i = 1; i < n; i++) queue.push({ cost: 1, run: () => send("pointermove", { ...at(i), button: -1, buttons: 1 }) });
  queue.push({ cost: 0, run: () => send("pointerup", { ...at(n - 1), button: 0, buttons: 0 }) });
}

// Even spacing along a path, with a slow wobble so shapes look hand drawn.
function resample(pts, step = 1.2, wobble = 0) {
  const out = [pts[0]];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    const [ax, ay] = pts[i - 1], [bx, by] = pts[i];
    const len = Math.hypot(bx - ax, by - ay);
    for (let d = step - carry; d <= len; d += step) out.push([ax + ((bx - ax) * d) / len, ay + ((by - ay) * d) / len]);
    carry = (carry + len) % step;
  }
  if (!wobble) return out;
  const p1 = rand() * 6, p2 = rand() * 6;
  return out.map(([x, y], i) => [x + wobble * Math.sin(i / 37 + p1), y + wobble * Math.sin(i / 29 + p2)]);
}

// ---- handwriting from a font: render, thin to a 1 px skeleton, trace ----------
function thin(g, w, h) {
  const idx = (x, y) => y * w + x;
  let changed = true;
  while (changed) {
    changed = false;
    for (const pass of [0, 1]) {
      const del = [];
      for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
        if (!g[idx(x, y)]) continue;
        const p = [g[idx(x, y - 1)], g[idx(x + 1, y - 1)], g[idx(x + 1, y)], g[idx(x + 1, y + 1)],
                   g[idx(x, y + 1)], g[idx(x - 1, y + 1)], g[idx(x - 1, y)], g[idx(x - 1, y - 1)]];
        const b = p.reduce((a, v) => a + v, 0);
        if (b < 2 || b > 6) continue;
        let a = 0;
        for (let k = 0; k < 8; k++) if (!p[k] && p[(k + 1) % 8]) a++;
        if (a !== 1) continue;
        if (pass === 0 ? (p[0] && p[2] && p[4]) || (p[2] && p[4] && p[6]) : (p[0] && p[2] && p[6]) || (p[0] && p[4] && p[6])) continue;
        del.push(idx(x, y));
      }
      for (const i of del) g[i] = 0;
      if (del.length) changed = true;
    }
  }
}

function trace(g, w, h) {
  const N = [[1, 0], [0, 1], [-1, 0], [0, -1], [1, 1], [-1, 1], [-1, -1], [1, -1]];
  const on = (x, y) => x >= 0 && y >= 0 && x < w && y < h && g[y * w + x] === 1;
  const deg = (x, y) => N.reduce((a, [dx, dy]) => a + (on(x + dx, y + dy) ? 1 : 0), 0);
  const seen = new Uint8Array(w * h);
  const junction = (x, y) => deg(x, y) > 2;
  const strokes = [];
  function walk(x, y, nx, ny) {
    const path = [[x, y]];
    if (!junction(x, y)) seen[y * w + x] = 1;
    let cx = nx, cy = ny;
    while (cx !== undefined) {
      path.push([cx, cy]);
      if (junction(cx, cy) && path.length > 1) break;
      seen[cy * w + cx] = 1;
      let next;
      for (const [dx, dy] of N) {
        const tx = cx + dx, ty = cy + dy;
        if (on(tx, ty) && !seen[ty * w + tx] && !(path.length > 1 && tx === path[path.length - 2][0] && ty === path[path.length - 2][1])) { next = [tx, ty]; break; }
      }
      [cx, cy] = next || [];
    }
    if (path.length > 1) strokes.push(path);
  }
  // From a junction, skip neighbouring junction pixels: they are one blob of ink anyway, and walking between them never marks anything seen.
  const first = (x, y) => { for (const [dx, dy] of N) if (on(x + dx, y + dy) && !seen[(y + dy) * w + x + dx] && !(junction(x, y) && junction(x + dx, y + dy))) return [x + dx, y + dy]; };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y) && deg(x, y) === 1 && !seen[y * w + x]) { const n = first(x, y); if (n) walk(x, y, ...n); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y) && junction(x, y)) { let n; while ((n = first(x, y))) walk(x, y, ...n); }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (on(x, y) && !seen[y * w + x]) { const n = first(x, y); seen[y * w + x] = 1; if (n) walk(x, y, ...n); else if (!deg(x, y)) strokes.push([[x, y], [x + 1, y]]); }
  return strokes;
}

const FONT = ["Bradley Hand", "Noteworthy", "Chalkboard SE", "Comic Sans MS"].find((f) => document.fonts.check(`20px "${f}"`)) || "cursive";

/** Writes `text` with its baseline at (x, y), letters `size` page units tall. */
function write(text, x, y, size, color, width) {
  const R = 4, pad = 10;
  const c = document.createElement("canvas");
  const ctx = c.getContext("2d", { willReadFrequently: true });
  const font = `${size * R}px "${FONT}"`;
  ctx.font = font;
  c.width = Math.ceil(ctx.measureText(text).width + pad * 2 * R);
  c.height = Math.ceil(size * R * 1.8);
  ctx.font = font;
  ctx.fillText(text, pad * R, size * R * 1.3);
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  const g = new Uint8Array(c.width * c.height);
  for (let i = 0; i < g.length; i++) g[i] = d[i * 4 + 3] > 110 ? 1 : 0;
  thin(g, c.width, c.height);
  const strokes = trace(g, c.width, c.height)
    .map((s) => s.map(([px, py]) => [x + px / R - pad, y + (py - size * R * 1.3) / R]))
    .sort((a, b) => a[0][0] - b[0][0]);
  for (const s of strokes) pen(resample(s, 1.1), color, width);
}

const line = (pts, color, size, wob = 0.8) => pen(resample(pts, 1.4, wob), color, size, 0.36);
function arrow(x1, y1, x2, y2, color, size) {
  line([[x1, y1], [x2, y2]], color, size);
  const a = Math.atan2(y2 - y1, x2 - x1), h = 14;
  line([[x2 - h * Math.cos(a - 0.45), y2 - h * Math.sin(a - 0.45)], [x2, y2], [x2 - h * Math.cos(a + 0.45), y2 - h * Math.sin(a + 0.45)]], color, size, 0.3);
}
const curve = (f, a, b, n = 200) => Array.from({ length: n + 1 }, (_, i) => f(a + ((b - a) * i) / n));

const INK = "", RED = "#e03131", BLUE = "#1971c2", GREEN = "#2f9e44", ORANGE = "#f08c00", YELLOW = "#ffd43b";
const L = (k) => 36 * k - 5; // baseline on the k-th ruled line

function setup() {
  const r = scroller.getBoundingClientRect();
  unit = scroller.clientWidth / 1000;
  box = e.surface ? { left: r.left, top: r.top } : { left: r.left, top: r.top - scroller.scrollTop };
}

function noteScene() {
  write("Newton's laws of motion", 60, L(3), 34, BLUE, 4.5);
  line(curve((t) => [60 + t, L(3) + 13 + 2.5 * Math.sin(t / 9)], 0, 360), RED, 2.6, 0);
  // Star doodle.
  line(Array.from({ length: 11 }, (_, i) => { const a = -Math.PI / 2 + (i * 4 * Math.PI) / 5; return [480 + 20 * Math.cos(a), L(3) - 14 + 20 * Math.sin(a)]; }), ORANGE, 2.6, 0.3);

  write("1. A body keeps its velocity", 70, L(5), 25, INK, 2.6);
  write("    unless a force acts on it", 70, L(6), 25, INK, 2.6);
  write("2. F = m a", 70, L(7), 25, INK, 2.6);
  write("3. Every action has an equal", 70, L(8), 25, INK, 2.6);
  write("    and opposite reaction", 70, L(9), 25, INK, 2.6);
  // Circle the formula, tick the list.
  line(curve((t) => [160 + 62 * Math.cos(t), L(7) - 8 + 21 * Math.sin(t)], -0.4, 2 * Math.PI + 0.15), ORANGE, 2.6, 1.2);
  for (const k of [5, 7, 8]) line([[36, L(k) - 10], [42, L(k) - 3], [55, L(k) - 20]], GREEN, 2.6, 0.2);

  // Block on a slope with its forces.
  line([[600, L(9)], [940, L(9)], [940, L(3) + 10], [600, L(9)]], INK, 2.6, 0.6);
  const ang = Math.atan2(L(9) - L(3) - 10, 340), cx = 775, cy = L(9) - (775 - 600) * Math.tan(ang);
  const u = [Math.cos(ang), -Math.sin(ang)], nrm = [-Math.sin(ang), -Math.cos(ang)], s = 58;
  const P = (a, b) => [cx + u[0] * a + nrm[0] * b, cy + u[1] * a + nrm[1] * b];
  line([P(-s / 2, 0), P(-s / 2, s), P(s / 2, s), P(s / 2, 0)], BLUE, 2.6, 0.3);
  const c0 = P(0, s / 2);
  arrow(c0[0], c0[1], c0[0], c0[1] + 110, RED, 2.6);
  write("mg", c0[0] + 12, c0[1] + 96, 22, RED, 2.6);
  arrow(c0[0], c0[1], c0[0] + nrm[0] * 100, c0[1] + nrm[1] * 100, GREEN, 2.6);
  write("N", c0[0] + nrm[0] * 100 - 26, c0[1] + nrm[1] * 100 + 4, 22, GREEN, 2.6);

  // Velocity over time.
  arrow(80, L(17), 80, L(11) - 10, INK, 2.6);
  arrow(80, L(17), 520, L(17), INK, 2.6);
  write("v", 52, L(11) + 6, 24, INK, 2.6);
  write("t", 528, L(17) + 8, 24, INK, 2.6);
  line(curve((t) => [80 + t, L(17) - 8 - 170 * (1 - Math.exp(-t / 110))], 0, 420), ORANGE, 4.5, 0.4);
  line(curve((t) => [80 + t, L(17) - 4 - 0.38 * t], 0, 420), BLUE, 1.6, 0.6);
  write("terminal velocity", 300, L(12), 22, ORANGE, 2.6);

  write("p = m v", 620, L(12), 28, INK, 2.6);
  write("momentum is conserved", 620, L(13), 20, INK, 1.6);
  write("in a closed system", 620, L(14), 20, INK, 1.6);
  choose(INK, 2.6);
}

function pressureScene() {
  write("Pressure sensitive", 60, L(3), 34, BLUE, 4.5);
  write("light", 70, L(5), 22, INK, 1.6);
  write("heavy", 840, L(5), 22, INK, 1.6);
  arrow(150, L(5) - 8, 820, L(5) - 8, INK, 1.6);
  // Looping springs, pressing harder from left to right.
  act(() => window.pad?.setOptions({ pressure: 1 })); // the Pressure slider at its maximum
  const ramp = (u) => 0.005 + 0.6 * u;
  const spring = (y0) => curve((t) => [90 + 12.5 * t - 24 * Math.sin(t), y0 - 24 * Math.cos(t)], 0, 62, 1400);
  pen(resample(spring(L(8)), 1.2), INK, 2.6, ramp);
  pen(resample(spring(L(11)), 1.2), BLUE, 4.5, ramp);
  pen(resample(spring(L(14)), 1.2), ORANGE, 2.6, ramp);
  hold(30);
}

function eraseScene() {
  write("Erase and undo", 60, L(3), 34, BLUE, 4.5);
  // A small house under a sun.
  line([[200, L(13)], [200, L(9)], [420, L(9)], [420, L(13)], [200, L(13)]], INK, 2.6, 0.6);
  line([[180, L(9) + 6], [310, L(6)], [440, L(9) + 6]], RED, 2.6, 0.5);
  line([[285, L(13)], [285, L(11)], [335, L(11)], [335, L(13)]], INK, 2.6, 0.4);
  line(curve((t) => [700 + 48 * Math.cos(t), L(7) + 48 * Math.sin(t)], 0, 2 * Math.PI + 0.2), ORANGE, 2.6, 0.6);
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4;
    line([[700 + 64 * Math.cos(a), L(7) + 64 * Math.sin(a)], [700 + 92 * Math.cos(a), L(7) + 92 * Math.sin(a)]], ORANGE, 2.6, 0.2);
  }
  write("home", 230, L(15), 30, GREEN, 2.6);
  hold(15);
  act(() => btn("Eraser").click());
  hold(8);
  // Scrub across the sun; whole strokes disappear.
  pen(resample(curve((t) => [600 + t, L(7) + 70 * Math.sin(t / 14)], 0, 200, 300), 2.2), null, 0, 0.3);
  hold(20);
  act(() => btn("Undo").click());
  hold(20);
  act(() => btn("Redo").click());
  hold(15);
  act(() => btn("Undo").click());
  hold(10);
  choose(INK, 2.6);
  hold(20);
}

// Picks a drawing tool from the pen button's menu, as a user does (tap the selected pen, then an entry).
function pickPen(name) {
  act(() => root.querySelector(".handwrite-toolbar .handwrite-btn").click());
  hold(12);
  act(() => menuItem(name).click());
  hold(4);
}

function pensScene() {
  write("Five drawing tools", 60, L(3), 34, BLUE, 4.5);
  pickPen("Pen");
  write("Pen: smooth and even", 70, L(5), 25, INK, 2.6);
  pickPen("Ballpoint");
  write("Ballpoint: thin and steady", 70, L(7), 25, BLUE, 1.6);
  pickPen("Brush");
  write("Brush: bold and lively", 70, L(9), 27, RED, 2.6);
  pickPen("Pencil");
  write("Pencil: soft graphite", 70, L(11), 25, INK, 2.6);
  pickPen("Highlighter");
  // Over the word "bold".
  pen(resample([[150, L(9) - 10], [207, L(9) - 11]], 1.4), YELLOW, 2.6, 0.4);
  hold(10);
  pickPen("Pen");
  hold(25);
}

function lassoScene() {
  write("Lasso: move and recolour", 60, L(3), 34, BLUE, 4.5);
  // A small boat on waves.
  line([[150, L(9)], [350, L(9)], [320, L(10)], [180, L(10)], [150, L(9)]], INK, 2.6, 0.4);
  line([[250, L(9)], [250, L(5) + 10]], INK, 2.6, 0.2);
  line([[250, L(5) + 14], [330, L(8) + 10], [250, L(8) + 10]], INK, 2.6, 0.3);
  line(curve((t) => [130 + t, L(11) + 6 * Math.sin(t / 14)], 0, 240), INK, 2.6, 0);
  hold(10);
  act(() => btn("Lasso").click());
  hold(10);
  // Loop around the boat.
  pen(resample(curve((t) => [245 + 155 * Math.cos(t), L(8) + 10 + 140 * Math.sin(t)], -1.2, 2 * Math.PI - 0.9, 240), 3), null, 0, 0.3);
  hold(18);
  // Drag it to the right.
  pen(resample([[250, L(8)], [470, L(8) + 30], [600, L(8) + 70]], 3.2), null, 0, 0.3);
  hold(15);
  act(() => root.querySelectorAll(".handwrite-swatch")[2].closest("button").click());
  hold(18);
  act(() => root.querySelectorAll(".handwrite-swatch")[1].closest("button").click());
  hold(18);
  // Tap empty paper to drop the selection, then back to the pen.
  pen([[180, L(15)], [180.5, L(15)]], null, 0, 0.3);
  hold(8);
  choose(INK, 2.6);
  hold(25);
}

function canvasScene() {
  write("Brainstorm", 60, L(3), 34, INK, 2.6);
  hold(8);
  act(() => btn("Paper and canvas").click());
  hold(16);
  act(() => menuItem("Infinite canvas").click());
  hold(8);
  write("Project ideas", 300, 420, 44, BLUE, 4.5);
  line(curve((t) => [430 + 190 * Math.cos(t), 405 + 62 * Math.sin(t)], -0.3, 2 * Math.PI), ORANGE, 2.6, 1);
  hold(10);
  for (let i = 0; i < 2; i++) { act(() => zoomBtn("Zoom out").click()); hold(10); }
  // Branches out into the space now in view, left of and above the first page too.
  act(() => {
    const s = e.surface, x0 = s.ox / s.scale, y0 = s.oy / s.scale;
    const w = scroller.clientWidth / s.scale, h = scroller.clientHeight / s.scale;
    const P = (fx, fy) => [x0 + fx * w, y0 + fy * h];
    const branch = (from, to, text, color, dx, dy) => {
      arrow(from[0], from[1], to[0], to[1], color, 4.5);
      write(text, to[0] + dx, to[1] + dy, 60, color, 4.5);
    };
    branch([240, 400], P(0.2, 0.45), "sketches", RED, -260, -20);
    branch([430, 340], P(0.42, 0.2), "reading", GREEN, -100, -30);
    branch([620, 400], P(0.72, 0.38), "garden", ORANGE, 20, 10);
    branch([500, 470], P(0.6, 0.78), "a trip", BLUE, 10, 60);
    hold(20);
    act(() => zoomBtn("Reset zoom").click());
    hold(30);
  });
}


// Explicit globals, so a recorder can inject this file with eval and still reach them.
Object.assign(window, { attachInk, setup, act, hold, choose, pen, write, line, arrow, curve, resample, L, INK, RED, BLUE, GREEN, ORANGE,
  YELLOW, noteScene, pressureScene, eraseScene, pensScene, lassoScene, canvasScene, FONT });
