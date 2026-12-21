// Records the README hero GIF and Dark-Mode Split View screenshot inside the real Obsidian app.
//   npm run build && node scripts/record-obsidian.mjs
// Needs Obsidian (set OBSIDIAN to its executable if it isn't in /Applications) and ffmpeg.
//
// Starts a separate Obsidian instance with its own throwaway settings folder
// and demo vault, so your own vaults and settings are never touched.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, sleep } from "./cdp.mjs";

const OBSIDIAN = process.env.OBSIDIAN ?? "/Applications/Obsidian.app/Contents/MacOS/Obsidian";
const OUT = "docs/images";
const FPS = 25, W = 1140, H = 740, GIF_W = 960, PORT = 9335;

// ---- demo vault -------------------------------------------------------------
const work = mkdtempSync(join(tmpdir(), "handwrite-obsidian-"));
const vault = join(work, "Notes");
const file = (path, text) => { mkdirSync(join(vault, path, ".."), { recursive: true }); writeFileSync(join(vault, path), text); };
file("Physics/Week 3 - Forces.md", "Lecture notes from Tuesday.\n\n![[Newton's laws.handwrite]]\n\n## Review\n- Free-body diagrams on an incline\n- Friction & normal force\n- Problem set 3 (questions 4–7)\n");
file("Physics/Newton's laws.handwrite", "");
file("Physics/Velocity & momentum.handwrite", "");
file("Physics/Week 2 - Kinematics.md", "## Kinematics\n- Displacement, velocity, acceleration\n- Constant-acceleration equations\n");
file("Daily/2026-12-20.md", "- [x] Physics lecture\n- [ ] Problem set 3\n- [ ] Sketch system notes\n");
file(".obsidian/app.json", JSON.stringify({ promptDelete: false }));
for (const f of ["main.js", "manifest.json", "styles.css"]) file(`.obsidian/plugins/handwrite/${f}`, readFileSync(join("dist/handwrite", f)));
const userData = join(work, "userdata");
mkdirSync(userData);
writeFileSync(join(userData, "obsidian.json"), JSON.stringify({ vaults: { a1b2c3d4e5f60718: { path: vault, ts: Date.now(), open: true } }, updateDisabled: true }));

const obsidian = spawn(OBSIDIAN, [`--user-data-dir=${userData}`, `--remote-debugging-port=${PORT}`,
  "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--disable-background-timer-throttling"], { stdio: "ignore" });
const page = await connect(PORT, (t) => t.url.startsWith("app://"));
const { evaluate, capture, send } = page;

async function ready() {
  for (let i = 0; i < 100; i++) {
    try { if (await evaluate("!!(window.app && app.workspace && app.workspace.layoutReady)")) return; } catch { /* reloading */ }
    await sleep(200);
  }
  throw new Error("Obsidian did not finish loading");
}

// ---- page helpers: natural ink, subtle iPad touch ripple, hidden scrollbars -
const inkSource = readFileSync("test/demo-ink.js", "utf8");
async function prepare() {
  await evaluate(`(0, eval)(${JSON.stringify(inkSource)}); (() => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = \`
      * { scrollbar-width: none !important; }
      ::-webkit-scrollbar { display: none !important; width: 0 !important; height: 0 !important; }
      .demo-tap {
        position: fixed; width: 34px; height: 34px; margin: -17px 0 0 -17px;
        border-radius: 50%; z-index: 99999; pointer-events: none;
        background: rgba(120, 120, 128, 0.24);
        border: 1px solid rgba(120, 120, 128, 0.28);
        animation: demo-tap 0.36s ease-out forwards;
      }
      @keyframes demo-tap {
        from { transform: scale(0.55); opacity: 0.95; }
        to { transform: scale(1.25); opacity: 0; }
      }\`;
    window.demoTap = (x, y) => {
      const d = document.body.appendChild(document.createElement("div"));
      d.className = "demo-tap";
      d.style.left = x + "px";
      d.style.top = y + "px";
      setTimeout(() => d.remove(), 420);
    };
    window.attachView = (leaf) => {
      const v = (leaf || app.workspace.getMostRecentLeaf()).view;
      const c = v.contentEl;
      attachInk({ engine: v.pad.engine, scroller: c.querySelector(".handwrite-scroller"), root: c });
      setup();
      return true;
    };
    window.attachEmbed = () => {
      const em = [...app.plugins.plugins.handwrite.embeds].find((x) => x.pad);
      const c = em.el;
      attachInk({ engine: em.pad.engine, scroller: c.querySelector(".handwrite-scroller"), root: c });
      setup();
      return true;
    };
  })()`);
}

// ---- recording --------------------------------------------------------------
let frames, dir, n;
function start(name) { frames = name; dir = mkdtempSync(join(tmpdir(), `handwrite-${name}-`)); n = 0; }
async function frame() { writeFileSync(join(dir, `${String(n++).padStart(5, "0")}.png`), await capture()); }
async function rec(ms) {
  for (let i = 0; i < Math.round((ms / 1000) * FPS); i++) {
    const t = Date.now();
    await frame();
    await sleep(Math.max(0, 1000 / FPS - (Date.now() - t)));
  }
}
async function play() {
  while ((await evaluate("stepFrame()")) > 0) {
    await evaluate("new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))");
    await sleep(14);
    await frame();
  }
  await sleep(40);
  await frame();
}
async function tap(selector) {
  const r = await evaluate(`(() => { const el = document.querySelector(${JSON.stringify(selector)}); const r = el.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await evaluate(`demoTap(${r.x}, ${r.y})`);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
}
function finish(holdSeconds) {
  for (let i = 0; i < Math.round(holdSeconds * FPS); i++) copyFileSync(join(dir, `${String(n - 1).padStart(5, "0")}.png`), join(dir, `${String(n++).padStart(5, "0")}.png`));
  const out = join(OUT, `${frames}.gif`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%05d.png"), "-vf",
    `scale=${GIF_W}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=160:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, out]);
  rmSync(dir, { recursive: true });
  console.log(`${out} (${n} frames, ${(n / FPS).toFixed(1)}s)`);
}
const open = (path) => evaluate(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)})).then(() => true)`);

try {
  await ready();
  await evaluate(`(async () => { await app.plugins.setEnable(true); await app.plugins.loadManifests?.(); await app.plugins.enablePluginAndSave("handwrite"); window.resizeTo(${W}, ${H}); })()`);
  writeFileSync(join(vault, ".obsidian/community-plugins.json"), JSON.stringify(["handwrite"]));
  await sleep(500);
  await evaluate("app.emulateMobile(true)");
  await sleep(1500);
  await ready();
  for (let i = 0; i < 50 && !(await evaluate("!!app.plugins.plugins.handwrite?._loaded")); i++) await sleep(200);
  await sleep(900);
  await prepare();
  await evaluate(`app.changeTheme("moonstone")`);
  mkdirSync(OUT, { recursive: true });

  // Prepare the initial embedded handwritten note (already has the left-column text).
  await open("Physics/Newton's laws.handwrite");
  await sleep(700);
  await evaluate(`(async () => {
    resetSeed(13);
    attachView();
    physicsLeftColumn();
    flush();
    await app.workspace.getMostRecentLeaf().view.save();
  })()`);

  // Prepare a rich note for the Dark Mode Split View screenshot.
  await open("Physics/Velocity & momentum.handwrite");
  await sleep(700);
  await evaluate(`(async () => {
    resetSeed(13);
    attachView();
    const v = app.workspace.getMostRecentLeaf().view;
    v.pad.engine.background = "dots";
    v.pad.setOptions({ background: "dots" });
    velocityNote();
    flush();
    await v.save();
  })()`);

  // ---- Hero GIF: tap embedded note in Markdown, highlight & sketch diagram, tap Done ----
  await open("Physics/Week 3 - Forces.md");
  await sleep(1000);
  start("obsidian-edit");
  await rec(900);
  await tap(".handwrite-embed");
  await rec(650);
  await evaluate(`(() => {
    resetSeed(19);
    attachEmbed();
    waitMs(120);
    // 1. Highlight F = m a
    tapBtn(() => btn("Highlighter"), 160);
    choose(YELLOW, 2.6);
    highlight(96, L(7) - 9, 204, L(7) - 10, YELLOW, 2.6, { duration: 240, pauseAfter: 140 });
    // 2. Circle F = m a in orange
    tapBtn(() => btn("Pen"), 120);
    choose(ORANGE, 2.6, false);
    freeOval(150, L(7) - 9, 54, 19, ORANGE, 2.6, { duration: 360, pauseAfter: 160 });
    // 3. Sketch the free-body diagram cleanly on the right
    physicsDiagram(1.85);
    choose(INK, 2.6);
    waitMs(220);
  })()`);
  await play();
  await rec(320);
  await tap('.handwrite-embed-btn[aria-label="Done"]');
  await rec(600);
  finish(2.0);

  // ---- Crisp 2x Retina PNG: Dark Mode Split View with adaptive compact toolbar ----
  await evaluate(`app.changeTheme("obsidian")`);
  await sleep(600);
  await evaluate(`(async () => {
    const left = app.workspace.getMostRecentLeaf();
    await left.openFile(app.vault.getAbstractFileByPath("Physics/Week 3 - Forces.md"));
    const right = app.workspace.getLeaf("split", "vertical");
    await right.openFile(app.vault.getAbstractFileByPath("Physics/Velocity & momentum.handwrite"));
    // Make sure the right pane is narrow enough to show the adaptive compact toolbar cleanly.
    const leaves = document.querySelectorAll(".workspace-split.mod-root > .workspace-tabs");
    if (leaves.length === 2) {
      leaves[0].style.flexGrow = "0.95";
      leaves[1].style.flexGrow = "1.05";
    }
  })()`);
  await sleep(1000);
  // Open "Ink and width" popover if the narrow compact bar is visible, otherwise keep clean single-row bar.
  await send("Emulation.setDeviceMetricsOverride", { width: W, height: H, deviceScaleFactor: 2, mobile: false });
  await sleep(400);
  const splitOut = join(OUT, "obsidian-split.png");
  writeFileSync(splitOut, await capture());
  // Scale down gently to 1800px wide for crisp 2x display with a lean file size.
  execFileSync("sips", ["-Z", "1800", splitOut], { stdio: "ignore" });
  console.log(splitOut);
} catch (err) {
  console.error(await evaluate(`JSON.stringify({ view: app.workspace.getMostRecentLeaf()?.view?.getViewType(), file: app.workspace.getMostRecentLeaf()?.view?.file?.path,
    plugins: Object.keys(app.plugins.plugins), enabled: app.plugins.isEnabled(), mobile: app.isMobile, w: innerWidth })`).catch(() => "no state"));
  throw err;
} finally {
  page.close();
  const exited = new Promise((r) => obsidian.once("exit", r));
  obsidian.kill();
  await exited;
  rmSync(work, { recursive: true, force: true });
}
