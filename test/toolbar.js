// Run on a fresh plugin-stub.html. Exercise the visible controls, including
// the narrow version of the tray used inside Markdown.
window.runToolbarTests = async () => {
  await runPluginTest();
  const root = view.contentEl;
  const { pad } = view, e = pad.engine;
  const check = (ok, message) => { if (!ok) throw new Error(message); };
  const frame = () => new Promise((resolve) => requestAnimationFrame(resolve));
  // SVG elements have no offsetWidth, so measure the box instead.
  const visible = (selector) => [...root.querySelectorAll(selector)].filter((b) => b.getBoundingClientRect().width);
  const button = (label) => {
    const [b] = visible('button[aria-label="' + label + '"]');
    check(b, "Missing button: " + label);
    return b;
  };
  const tap = (label) => button(label).click();
  const menu = () => root.querySelector(".handwrite-menu");
  const resize = async (width) => {
    root.style.width = width + "px";
    await frame();
    await frame();
    for (const group of visible(".handwrite-cluster, .handwrite-zoom, .handwrite-menu")) {
      const r = group.getBoundingClientRect(), h = root.getBoundingClientRect();
      check(r.left >= h.left && r.right <= h.right && r.bottom <= h.bottom && r.top >= h.top, "Clipped controls at " + width);
      check(group.scrollWidth <= group.clientWidth, "Horizontal overflow at " + width);
    }
  };
  const initial = pad.data();
  root.style.height = "320px";
  await resize(1100);
  check(visible(".handwrite-pen").length === 5, "All pens fit the wide tray");
  tap("Brush"); tap("Blue"); tap("Width 4.5"); tap("Highlighter");
  check(e.color === "#ffd43b", "Highlighter kept its own ink");
  tap("Switch to previous tool");
  check(e.tool === "brush" && e.color === "#1971c2" && e.size === 4.5, "Restore brush preset");
  check(button("Brush").classList.contains("has-options") && !button("Pencil").classList.contains("has-options"), "Caret marks the selected tool");
  tap("Lasso");
  check(!button("Lasso").classList.contains("has-options"), "No caret on the lasso without a selection");
  tap("Brush");
  tap("Move toolbar to top");
  check(button("Brush").getBoundingClientRect().top < 60, "Dock above paper");
  tap("Brush");
  await resize(768);
  check(menu() && visible(".handwrite-sample").length === 5, "Writing samples survive resize");
  tap("Ink and width");
  await resize(390);
  check(menu() && visible(".handwrite-width").length === 3 && visible(".handwrite-swatch").length === 6, "Compact palette");
  tap("Width 1.6");
  check(e.size === 1.6 && !menu(), "Width picked");
  tap("Eraser"); tap("Eraser"); tap("Erase highlighter only");
  check(e.eraseMarkerOnly, "Highlighter-only eraser");
  tap("Move toolbar to bottom");
  tap("Paper and canvas");
  await resize(320);
  check(menu().scrollHeight > menu().clientHeight, "Paper menu scrolls on a short pad");
  menu().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
  check(!menu() && document.activeElement === button("Paper and canvas"), "Escape restores focus");
  check(pad.data() === initial && !log.saves, "Changing tools and layout does not edit ink");
  tap("Paper and canvas"); tap("Grid");
  tap("Paper and canvas"); tap("Infinite canvas");
  check(e.background === "grid" && e.canvasMode === "infinite", "Paper and canvas applied");
  tap("Paper and canvas"); tap("Default (Ruled)");
  check(e.background === null, "Return to the default paper");
  root.style.removeProperty("width");
  root.style.removeProperty("height");
  await frame();

  // The drawing path: while the pencil is down the controls must not change
  // the page or measure it. Watch the whole note, count every layout read.
  const scroller = root.querySelector(".handwrite-scroller");
  const box = scroller.getBoundingClientRect();
  const pen = (type, x, y, buttons = 1) => scroller.dispatchEvent(new PointerEvent(type, {
    pointerId: 7, pointerType: "pen", buttons, bubbles: true, cancelable: true,
    clientX: box.left + x, clientY: box.top + y, pressure: buttons ? 0.5 : 0,
  }));
  tap("Pen");
  const changes = [];
  const watcher = new MutationObserver((records) => changes.push(...records));
  watcher.observe(root, { subtree: true, childList: true, attributes: true, characterData: true });
  const measure = Element.prototype.getBoundingClientRect;
  let reads = 0;
  pen("pointerdown", 80, 120);
  Element.prototype.getBoundingClientRect = function () { reads++; return measure.call(this); };
  for (let i = 1; i <= 120; i++) pen("pointermove", 80 + i * 3, 120 + Math.sin(i / 9) * 40);
  Element.prototype.getBoundingClientRect = measure;
  const during = watcher.takeRecords().concat(changes.splice(0));
  pen("pointerup", 440, 120, 0);
  watcher.disconnect();
  check(e.strokes.length === 1, "The test stroke was drawn");
  check(!during.length, "Page changed during a stroke: " + during.map((r) => r.type + " " + (r.attributeName || "") + " on " + (r.target.className || r.target.nodeName)).join("; "));
  check(!reads, reads + " layout reads during a stroke");
  check(!button("Undo").disabled, "Undo lights up after the pencil lifts");
  return "Toolbar checks passed";
};
