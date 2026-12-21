// Records the README showcase GIFs from test/demo.html in headless Chrome.
// The real-Obsidian hero GIF and Split View screenshot come from record-obsidian.mjs.
//   npm run build && node scripts/record-gifs.mjs
// Needs Google Chrome (set CHROME to its path if it isn't in /Applications) and ffmpeg.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { extname, join, normalize, resolve } from "node:path";
import { connect } from "./cdp.mjs";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const OUT = "docs/images";
const FPS = 25, W = 1140, H = 740, GIF_W = 920, PORT = 9333;

const ALL = [
  { name: "ink", query: "scene=ink" },
  { name: "lasso", query: "scene=lasso" },
  { name: "canvas", query: "scene=canvas&bg=grid" },
];
const only = process.argv.slice(2);
const GIFS = only.length ? ALL.filter((g) => only.includes(g.name)) : ALL;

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
process.on("exit", () => chrome.kill());
const { send, once, evaluate, capture, close } = await connect(PORT);

await send("Page.enable");
async function open(query, scale = 1, width = W, height = H) {
  await send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: scale, mobile: false });
  const loaded = once("Page.loadEventFired");
  await send("Page.navigate", { url: `${base}?${query}` });
  await loaded;
}

mkdirSync(OUT, { recursive: true });
for (const g of GIFS) {
  await open(g.query, 1);
  const dir = mkdtempSync(join(tmpdir(), `handwrite-${g.name}-`));
  let n = 0;
  const frame = async () => writeFileSync(join(dir, `${String(n++).padStart(5, "0")}.png`), await capture());
  await frame();
  while ((await evaluate("stepFrame()")) > 0) await frame();
  await frame();
  const out = join(OUT, `${g.name}.gif`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%05d.png"), "-vf",
    `scale=${GIF_W}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, out]);
  rmSync(dir, { recursive: true });
  console.log(`${out} (${n} frames, ${(n / FPS).toFixed(1)}s)`);
}

close();
const exited = new Promise((r) => chrome.once("exit", r));
chrome.kill();
await exited;
server.close();
rmSync(profile, { recursive: true, force: true });
