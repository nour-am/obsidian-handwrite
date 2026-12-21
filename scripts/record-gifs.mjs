// Records the README and release-note GIFs (and a still) from test/demo.html in headless Chrome.
// The GIFs inside Obsidian come from record-obsidian.mjs.
//   npm run build && node scripts/record-gifs.mjs
// Needs Google Chrome (set CHROME to its path if it isn't in /Applications) and ffmpeg.
// Each frame is captured after the page has played a fixed number of pencil
// samples, so the result doesn't depend on how fast this machine is.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { connect } from "./cdp.mjs";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = "docs/images";
const FPS = 20, W = 1180, H = 820, GIF_W = 960, PORT = 9333;

// `budget` (pencil samples per frame) replaces `seconds` for scenes that queue
// more strokes while playing, so queueSize() at the start is not the total.
const ALL = [
  { name: "pressure", query: "scene=pressure&cursor=1", seconds: 7, endHold: 0 },
  { name: "erase", query: "scene=erase&cursor=1", seconds: 5, endHold: 0 },
  { name: "themes", query: "scene=themes", seconds: 1, endHold: 0 },
  { name: "pens", query: "scene=pens&cursor=1", seconds: 8, endHold: 0 },
  { name: "lasso", query: "scene=lasso&cursor=1", seconds: 6, endHold: 0 },
  { name: "canvas", query: "scene=canvas&cursor=1&bg=grid", budget: 60, endHold: 0 },
  { name: "toolbar", query: "scene=toolbar", seconds: 1, endHold: 0 },
  { name: "hover", query: "scene=hover&cursor=1", budget: 5, endHold: 0 },
];
// Still pictures (PNG at 2x): a view size, and a toolbar button to tap first.
const ALL_STILLS = [
  { name: "toolbar-narrow", query: "auto=1&dark=1", width: 440, height: 700, tap: "Ink and width" },
];
// Names on the command line record only those: node scripts/record-gifs.mjs pens lasso
const only = process.argv.slice(2);
const pick = (list) => (only.length ? list.filter((g) => only.includes(g.name)) : list);
const GIFS = pick(ALL), STILLS = pick(ALL_STILLS);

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
process.on("exit", () => chrome.kill()); // also when a scene throws
const { send, once, evaluate, capture, close } = await connect(PORT);

await send("Page.enable");
async function open(query, scale, width = W, height = H) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
  const loaded = once("Page.loadEventFired");
  await send("Page.navigate", { url: `${base}?${query}` });
  await loaded;
}

mkdirSync(OUT, { recursive: true });
for (const g of GIFS) {
  await open(g.query, 1);
  const budget = g.budget ?? Math.max(1, Math.ceil((await evaluate("queueSize()")) / (g.seconds * FPS)));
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

for (const s of STILLS) {
  await open(s.query, 2, s.width, s.height);
  // The same control exists once per toolbar layout; tap the one that is showing.
  await evaluate(`[...document.querySelectorAll('.handwrite-btn[aria-label="${s.tap}"]')].find((b) => b.getClientRects().length).click()`);
  const out = join(OUT, `${s.name}.png`);
  writeFileSync(out, await capture());
  console.log(out);
}

close();
const exited = new Promise((r) => chrome.once("exit", r));
chrome.kill();
await exited;
server.close();
rmSync(profile, { recursive: true, force: true });
