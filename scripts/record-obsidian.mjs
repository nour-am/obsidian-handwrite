// Records the README GIFs that show Handwrite inside the real Obsidian app.
//   npm run build && node scripts/record-obsidian.mjs
// Needs Obsidian (set OBSIDIAN to its executable if it isn't in /Applications) and ffmpeg.
//
// Obsidian is started as a separate instance with its own throwaway settings
// folder and demo vault, so your own vaults and settings are never touched,
// and it can run while your normal Obsidian is open. It uses Obsidian's
// built-in mobile emulation, which shows the iPad interface. The pencil is
// simulated with synthetic pen events (test/demo-ink.js); taps and typing are
// real input events.
import { execFileSync, spawn } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connect, sleep } from "./cdp.mjs";

const OBSIDIAN = process.env.OBSIDIAN ?? "/Applications/Obsidian.app/Contents/MacOS/Obsidian";
const OUT = "docs/images";
const FPS = 20, W = 1180, H = 700, GIF_W = 960, PORT = 9335;

// ---- demo vault -------------------------------------------------------------
const work = mkdtempSync(join(tmpdir(), "handwrite-obsidian-"));
const vault = join(work, "Notes");
const file = (path, text) => { mkdirSync(join(vault, path, ".."), { recursive: true }); writeFileSync(join(vault, path), text); };
file("Physics/Week 3 - Forces.md", "Lecture notes from Tuesday.\n\n![[Newton's laws.handwrite]]\n\n## To review\n- Free-body diagrams\n- Friction on an incline\n- Problem set 3, questions 4 to 7\n");
file("Physics/Newton's laws.handwrite", "");
file("Physics/Week 2 - Kinematics.md", "- Displacement, velocity, acceleration\n- Equations of motion\n");
file("Daily/2026-11-15.md", "- [x] Physics lecture\n- [ ] Problem set 3\n- [ ] Plan the weekend\n");
file("Projects/Reading list.md", "- Feynman Lectures, volume 1\n");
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

// ---- page helpers: ink, a pencil drawn at the pen position, tap ripples ------
const inkSource = readFileSync("test/demo-ink.js", "utf8");
async function prepare() {
  await evaluate(`(0, eval)(${JSON.stringify(inkSource)}); (() => {
    const style = document.head.appendChild(document.createElement("style"));
    style.textContent = \`
      #demo-tip { position: fixed; left: 0; top: -100px; z-index: 99999; pointer-events: none; display: none; overflow: visible;
                  filter: drop-shadow(2px 4px 4px rgba(0,0,0,.25)); }
      .demo-tap { position: fixed; width: 46px; height: 46px; margin: -23px 0 0 -23px; border-radius: 50%; z-index: 99999;
                  pointer-events: none; background: rgba(120,120,128,.35); animation: demo-tap .5s ease-out forwards; }
      @keyframes demo-tap { from { transform: scale(.5); opacity: 1; } to { transform: scale(1.3); opacity: 0; } }\`;
    const svg = new DOMParser().parseFromString(\`<svg xmlns="http://www.w3.org/2000/svg" id="demo-tip" viewBox="0 -100 100 100" width="100" height="100">
      <g transform="rotate(-45)"><path d="M0 0 L16 -5.5 L16 5.5 Z" fill="#e9e3d8" stroke="#8a8a8e"/><path d="M0 0 L5 -1.7 L5 1.7 Z" fill="#3a3a3c"/>
      <rect x="16" y="-5.5" width="70" height="11" rx="1.5" fill="#fbfbfd" stroke="#8a8a8e"/><rect x="76" y="-5.5" width="10" height="11" rx="2" fill="#e5e5ea" stroke="#8a8a8e"/></g></svg>\`, "image/svg+xml").documentElement;
    document.body.appendChild(document.importNode(svg, true));
    window.demoTap = (x, y) => { const d = document.body.appendChild(document.createElement("div")); d.className = "demo-tap";
      d.style.left = x + "px"; d.style.top = y + "px"; setTimeout(() => d.remove(), 600); };
    window.attachView = () => { const v = app.workspace.getMostRecentLeaf().view;
      const c = v.contentEl; attachInk({ engine: v.pad.engine, scroller: c.querySelector(".handwrite-scroller"), root: c, tip: document.getElementById("demo-tip") });
      setup(); return true; };
    // The pad an embed shows while it is edited in place.
    window.attachEmbed = () => { const em = [...app.plugins.plugins.handwrite.embeds].find((x) => x.pad);
      const c = em.el; attachInk({ engine: em.pad.engine, scroller: c.querySelector(".handwrite-scroller"), root: c, tip: document.getElementById("demo-tip") });
      setup(); return true; };
  })()`);
}

// ---- recording ---------------------------------------------------------------
let frames, dir, n;
function start(name) { frames = name; dir = mkdtempSync(join(tmpdir(), `handwrite-${name}-`)); n = 0; }
async function frame() { writeFileSync(join(dir, `${String(n++).padStart(5, "0")}.png`), await capture()); }
/** Records real time, for animations and UI changes. */
async function rec(ms) {
  for (let i = 0; i < Math.round((ms / 1000) * FPS); i++) {
    const t = Date.now();
    await frame();
    await sleep(Math.max(0, 1000 / FPS - (Date.now() - t)));
  }
}
/** Plays the queued pencil strokes over about `seconds`, one capture per step. */
async function draw(seconds) {
  const budget = Math.max(1, Math.ceil((await evaluate("queueSize()")) / (seconds * FPS)));
  while ((await evaluate(`step(${budget})`)) > 0) { await sleep(25); await frame(); }
  await sleep(40);
  await frame();
}
async function tap(selector) {
  const r = await evaluate(`(() => { const r = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
  await evaluate(`demoTap(${r.x}, ${r.y})`);
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x: r.x, y: r.y, button: "left", clickCount: 1 });
}
async function type(text) {
  for (const ch of text) { await send("Input.insertText", { text: ch }); await rec(100); }
}
async function key(name, code) {
  for (const t of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type: t, key: name, code: name, windowsVirtualKeyCode: code });
}
function finish(holdSeconds) {
  for (let i = 0; i < holdSeconds * FPS; i++) copyFileSync(join(dir, `${String(n - 1).padStart(5, "0")}.png`), join(dir, `${String(n++).padStart(5, "0")}.png`));
  const out = join(OUT, `${frames}.gif`);
  execFileSync("ffmpeg", ["-y", "-loglevel", "error", "-framerate", String(FPS), "-i", join(dir, "%05d.png"), "-vf",
    `scale=${GIF_W}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=128:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, out]);
  rmSync(dir, { recursive: true });
  console.log(`${out} (${n} frames)`);
}
const open = (path) => evaluate(`app.workspace.getLeaf(false).openFile(app.vault.getAbstractFileByPath(${JSON.stringify(path)})).then(() => true)`);

try {
  await ready();
  // Turn on community plugins and Handwrite, size the window like an iPad, switch to the iPad interface.
  await evaluate(`(async () => { await app.plugins.setEnable(true); await app.plugins.loadManifests?.(); await app.plugins.enablePluginAndSave("handwrite"); window.resizeTo(${W}, ${H}); })()`);
  writeFileSync(join(vault, ".obsidian/community-plugins.json"), JSON.stringify(["handwrite"]));
  await sleep(500);
  await evaluate("app.emulateMobile(true)");
  await sleep(1500);
  await ready();
  for (let i = 0; i < 50 && !(await evaluate("!!app.plugins.plugins.handwrite?._loaded")); i++) await sleep(200);
  await sleep(1000);
  await prepare();
  await evaluate(`app.changeTheme("moonstone")`);

  // The first half of the handwritten note already exists before recording.
  await open("Physics/Newton's laws.handwrite");
  await sleep(800);
  await evaluate(`(async () => { attachView();
    write("Newton's laws of motion", 60, L(3), 34, BLUE, 4.5);
    line(curve((t) => [60 + t, L(3) + 13 + 2.5 * Math.sin(t / 9)], 0, 360), RED, 2.6, 0);
    write("1. A body keeps its velocity", 70, L(5), 25, INK, 2.6);
    write("    unless a force acts on it", 70, L(6), 25, INK, 2.6);
    write("2. F = m a", 70, L(7), 25, INK, 2.6);
    write("3. Every action has an equal", 70, L(8), 25, INK, 2.6);
    write("    and opposite reaction", 70, L(9), 25, INK, 2.6);
    choose(INK, 2.6);
    flush(); await app.workspace.getMostRecentLeaf().view.save(); })()`);

  // GIF 1: open a Markdown note, tap the handwritten page, add a diagram right there, tap Done.
  await open("Physics/Week 3 - Forces.md");
  await sleep(1200);
  start("obsidian-edit");
  await rec(1800);
  await tap(".handwrite-embed");
  await rec(1200);
  await evaluate(`(() => { attachEmbed();
    line(curve((t) => [160 + 62 * Math.cos(t), L(7) - 8 + 21 * Math.sin(t)], -0.4, 2 * Math.PI + 0.15), ORANGE, 2.6, 1.2);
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
    for (const k of [5, 7, 8]) line([[36, L(k) - 10], [42, L(k) - 3], [55, L(k) - 20]], GREEN, 2.6, 0.2);
    choose(INK, 2.6); })()`);
  await draw(7);
  await rec(800);
  await tap('.handwrite-embed-btn[aria-label="Done"]');
  await rec(1500);
  finish(2.5);

  // GIF 2: dark theme, create a new handwritten note from the command palette and write in it.
  await evaluate(`app.changeTheme("obsidian")`);
  await open("Daily/2026-11-15.md");
  await sleep(1200);
  start("obsidian-new");
  await rec(1200);
  await evaluate(`app.commands.executeCommandById("command-palette:open")`);
  await rec(600);
  await type("handwrite new");
  await rec(900);
  await key("Enter", 13);
  await rec(1200);
  await evaluate(`(() => { attachView();
    write("Weekend plans", 60, L(3), 34, ORANGE, 4.5);
    write("- hike the ridge trail", 70, L(5), 25, INK, 2.6);
    write("- finish the Feynman book", 70, L(6), 25, INK, 2.6);
    write("- call grandma", 70, L(7), 25, INK, 2.6);
    line([[620, L(8)], [700, L(5)], [750, L(6) + 10], [810, L(4) + 10], [900, L(8)], [620, L(8)]], GREEN, 2.6, 0.6);
    line(curve((t) => [880 + 26 * Math.cos(t), L(3) - 6 + 26 * Math.sin(t)], 0, 2 * Math.PI + 0.2), ORANGE, 2.6, 0.6);
    choose(INK, 2.6); })()`);
  await draw(7);
  finish(2.5);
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
