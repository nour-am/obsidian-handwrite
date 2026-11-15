// Records the README GIFs and screenshots from test/demo.html.
//   npm run build && node scripts/record-gifs.mjs
// Needs Google Chrome (set CHROME to its path if it isn't in /Applications) and ffmpeg.
// Each frame is captured after the page has played a fixed number of pencil
// samples, so the result doesn't depend on how fast this machine is.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = "docs/images";
const FPS = 20, W = 1180, H = 820, GIF_W = 960, PORT = 9333;

const GIFS = [
  { name: "writing", query: "scene=note&cursor=1", seconds: 14, endHold: 2.5 },
  { name: "pressure", query: "scene=pressure&cursor=1", seconds: 7, endHold: 0 },
  { name: "erase", query: "scene=erase&cursor=1", seconds: 5, endHold: 0 },
  { name: "themes", query: "scene=themes", seconds: 1, endHold: 0 },
];
const SHOTS = [
  { name: "light", query: "auto=1" },
  { name: "dark", query: "auto=1&dark=1&bg=grid" },
];

// Static server for the test page and the stylesheet only.
const ROOT = resolve(".");
const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css" };
const server = createServer((req, res) => {
  const file = join(ROOT, normalize(new URL(req.url, "http://x").pathname));
  const ok = (file.startsWith(join(ROOT, "test") + "/") || file === join(ROOT, "styles.css")) && existsSync(file);
  if (!ok) { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": TYPES[extname(file)] ?? "application/octet-stream" }).end(readFileSync(file));
});
await new Promise((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${server.address().port}/test/demo.html`;

const profile = mkdtempSync(join(tmpdir(), "handwrite-chrome-"));
const chrome = spawn(CHROME, ["--headless=new", `--remote-debugging-port=${PORT}`, `--user-data-dir=${profile}`,
  "--hide-scrollbars", "--no-first-run", `--window-size=${W},${H}`, "about:blank"], { stdio: "ignore" });

let page;
for (let i = 0; i < 50 && !page; i++) {
  await new Promise((r) => setTimeout(r, 200));
  try { page = (await (await fetch(`http://127.0.0.1:${PORT}/json/list`)).json()).find((t) => t.type === "page"); } catch { /* not up yet */ }
}
if (!page) throw new Error("Chrome did not start");

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let nextId = 1;
const pending = new Map(), waiters = [];
ws.addEventListener("message", (m) => {
  const msg = JSON.parse(m.data);
  if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  for (const w of waiters.filter((w) => w.method === msg.method)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(); }
});
const send = (method, params = {}) => new Promise((resolve, reject) => {
  const id = nextId++;
  pending.set(id, (msg) => (msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result)));
  ws.send(JSON.stringify({ id, method, params }));
});
const once = (method) => new Promise((resolve) => waiters.push({ method, resolve }));
const evaluate = async (expr) => (await send("Runtime.evaluate", { expression: expr, returnByValue: true })).result.value;
const capture = async () => Buffer.from((await send("Page.captureScreenshot", { format: "png" })).data, "base64");

await send("Page.enable");
async function open(query, scale) {
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: scale, mobile: false });
  const loaded = once("Page.loadEventFired");
  await send("Page.navigate", { url: `${base}?${query}` });
  await loaded;
}

mkdirSync(OUT, { recursive: true });
for (const s of SHOTS) {
  await open(s.query, 2);
  writeFileSync(join(OUT, `${s.name}.png`), await capture());
  console.log(`${OUT}/${s.name}.png`);
}

for (const g of GIFS) {
  await open(g.query, 1);
  const budget = Math.max(1, Math.ceil((await evaluate("queueSize()")) / (g.seconds * FPS)));
  const dir = mkdtempSync(join(tmpdir(), `handwrite-${g.name}-`));
  let n = 0;
  const frame = async () => writeFileSync(join(dir, `${String(n++).padStart(5, "0")}.png`), await capture());
  await frame();
  while ((await evaluate(`step(${budget})`)) > 0) await frame();
  await frame();
  for (let i = 0; i < g.endHold * FPS; i++) copyFileSync(join(dir, `${String(n - 1).padStart(5, "0")}.png`), join(dir, `${String(n++).padStart(5, "0")}.png`));
  const out = join(OUT, `${g.name}.gif`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%05d.png"), "-vf",
    `scale=${GIF_W}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, out]);
  rmSync(dir, { recursive: true });
  console.log(`${out} (${n} frames)`);
}

ws.close();
const exited = new Promise((r) => chrome.once("exit", r));
chrome.kill();
await exited;
server.close();
rmSync(profile, { recursive: true, force: true });
