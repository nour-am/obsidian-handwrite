// Run await runGestureTests() on a fresh plugin-stub.html. Uses the built
// plugin, including the worker when available. No iPad hardware is required.
window.runGestureTests = async () => {
  const { mode } = await runPluginTest();
  const { pad } = view, engine = pad.engine, surface = engine.surface;
  const el = surface.scroller;
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const button = (label) => document.querySelector(`button[aria-label="${label}"]`);
  const preview = () => document.querySelector(".handwrite-preview");
  const frame = () => new Promise((done) => requestAnimationFrame(done));
  const touch = (type, touches, changedTouches = touches) =>
    el.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), { touches, changedTouches }));
  const finger = (clientX, clientY = 260) => ({ clientX, clientY, touchType: "direct" });
  const tap = (t = finger(120)) => { touch("touchstart", [t]); touch("touchend", [], [t]); };
  const pen = (type, buttons = 0) => el.dispatchEvent(new PointerEvent(type, {
    pointerId: 5, pointerType: "pen", buttons, clientX: 180, clientY: 220, pressure: buttons ? 0.4 : 0,
  }));
  const gestures = "ongesturestart" in window;
  const gesture = (type, scale) => el.dispatchEvent(Object.assign(new Event(type, { cancelable: true }), {
    scale, clientX: 240, clientY: 260,
  }));
  const start = (scale) => {
    touch("touchstart", [finger(190), finger(290)]);
    if (gestures) { gesture("gesturestart", 1); gesture("gesturechange", scale); }
    else touch("touchmove", [finger(240 - 50 * scale), finger(240 + 50 * scale)]);
  };
  const end = () => {
    if (gestures) gesture("gestureend", 1);
    touch("touchend", [], [finger(190), finger(290)]);
  };

  view.setViewData(JSON.stringify({ version: 3, bg: "dots", canvas: "infinite", strokes: [
    { c: "", s: 4, p: [-3000, -1000, 100, 9000, 7000, 100] },
    { c: "#ffd43b", t: "marker", s: 18, p: [800, 2500, 100, 7500, 2600, 100] },
    { c: "#e03131", s: 18, p: [0, 0, 100] },
  ] }), true);
  const before = pad.data();
  const initialDots = getComputedStyle(surface.content).backgroundImage;
  start(4);
  const dots = getComputedStyle(preview().firstElementChild).backgroundImage;
  check(dots !== initialDots && dots.includes("4.8px"), "dot radius scales during pinch");
  end();
  check(engine.zoom === 4 && getComputedStyle(surface.content).backgroundImage === dots, "dot size on release");
  start(0.125);
  const layer = preview();
  for (let i = 0; i < 6; i++) await frame();
  check(preview() === layer, "previous zoom cannot remove the next pinch preview");
  // The red dot at page (0, 0) was well outside the 400% viewport.
  const ctx = layer.querySelector("canvas").getContext("2d");
  const m = ctx.getTransform();
  const dot = ctx.getImageData(m.e, m.f, 1, 1).data;
  check(dot[0] > 200 && dot[3] > 200, "zoom-out preview includes newly exposed ink");
  const rect = layer.firstElementChild.getBoundingClientRect();
  end();
  const actual = surface.content.getBoundingClientRect();
  check(engine.zoom === 0.5 && Math.abs(rect.x - actual.x) <= 1 && Math.abs(rect.y - actual.y) <= 1,
    "preview and committed paper align after zooming out");
  for (let i = 0; i < 60 && preview(); i++) await frame();
  check(!preview(), "completed zoom releases the preview");
  start(2);
  touch("touchcancel", [], [finger(200), finger(280)]);
  check(!preview() && engine.zoom === 0.5, "cancel does not commit");
  button("Reset zoom").click();
  check(engine.zoom === 1, "zoom reset");
  start(1.5);
  touch("touchcancel", [], [finger(200), finger(280)]);
  check(engine.zoom === 1 && (mode !== "worker" || preview()), "cancel preserves an unfinished zoom");

  button("Switch to previous tool").click();
  check(engine.tool === "eraser", "initial swap goes to eraser");
  tap(); tap();
  check(engine.tool === "pen", "finger double-tap");
  button("Pen").click();
  [...document.querySelectorAll(".handwrite-item")].find((b) => b.textContent === "Highlighter").click();
  button("Width 4.5").click();
  const cmd = log.commands.find((c) => c.id === "previous-tool");
  app.workspace.getActiveViewOfType = (kind) => view instanceof kind ? view : null;
  check(cmd.checkCallback(true) && engine.tool === "marker", "command check has no side effects");
  cmd.checkCallback(false);
  check(engine.tool === "pen", "previous drawing tool survives style changes");
  log.protocols["handwrite-previous-tool"]({});
  check(engine.tool === "marker" && engine.size === 4.5 && button("Highlighter").classList.contains("is-on"),
    "shortcut restores the drawing tool, style and toolbar");
  tap(); touch("touchstart", [finger(120)]); touch("touchmove", [finger(170)]); touch("touchend", [], [finger(120)]);
  tap({ ...finger(120), touchType: "stylus" });
  pad.setOptions({ fingerDraws: true });
  tap(); tap();
  check(engine.tool === "marker", "scroll, stylus and finger drawing are not double-taps");
  pad.setOptions({ fingerDraws: false, fingerDoubleTap: "eraser" });
  tap(); tap();
  check(engine.tool === "eraser", "alternate finger action");
  tap(); tap();
  pad.setOptions({ fingerDoubleTap: "off" });
  tap(); tap();
  check(engine.tool === "marker", "disabled gesture");

  pen("pointermove");
  const alpha = () => document.querySelector(".handwrite-overlay").getContext("2d")
    .getImageData(180 * surface.dpr, 220 * surface.dpr, 1, 1).data[3];
  if (mode === "page") check(alpha() > 0, "hover appears on overlay");
  pen("pointerleave");
  if (mode === "page") check(alpha() === 0, "hover clears on leave");
  check(pad.data() === before && !engine.canUndo && !log.saves, "view and tool changes never edit the note");
  pad.setZoom(2);
  pen("pointerdown", 1);
  pad.switchToPreviousTool();
  check(!preview() && engine.tool === "marker", "drawing takes priority over preview and shortcuts");
  pen("pointerup");
  check(engine.canUndo && JSON.parse(pad.data()).strokes.length === JSON.parse(before).strokes.length + 1,
    "Pencil tap leaves ink");
  engine.undo();
  check(pad.data() === before, "undo restores the original note");
  return { mode, gestures: gestures ? "WebKit" : "touch" };
};
