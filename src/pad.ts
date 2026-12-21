// A drawing pad = engine + a small floating toolbar. No Obsidian imports here,
// so the same code runs in the plain-browser test page.

import { icon, sample } from "./icons";
import { ERASER_SIZES, Engine, EngineOptions, Pen, isPen } from "./engine";

/** Paper templates. All are plain CSS backgrounds, so none costs anything to draw on or scroll. */
export const BACKGROUNDS = {
  plain: "Plain", ruled: "Ruled", narrow: "Narrow ruled", margin: "Ruled with margin", grid: "Grid", dots: "Dots",
} as const;
export type Background = keyof typeof BACKGROUNDS;
const isBackground = (b: string | null): b is Background => b !== null && b in BACKGROUNDS;
export interface PadOptions extends EngineOptions {
  background: Background;
  /** One finger on the paper, only while fingers aren't drawing. */
  fingerDoubleTap?: "previous" | "eraser" | "off";
}

const PENS: Record<Pen, string> = { pen: "Pen", ball: "Ballpoint", brush: "Brush", pencil: "Pencil", marker: "Highlighter" };
const ERASERS = ["Small", "Medium", "Large"];

const COLORS = [
  ["Default ink", ""], ["Red", "#e03131"], ["Blue", "#1971c2"],
  ["Green", "#2f9e44"], ["Orange", "#f08c00"], ["Yellow", "#ffd43b"],
];
const SIZES = [1.6, 2.6, 4.5];
const PAPER_NAMES: Record<Background, string> = { ...BACKGROUNDS, narrow: "Narrow", margin: "Margin" };

function span(parent: HTMLElement, cls: string, text = ""): HTMLSpanElement {
  const el = parent.appendChild(parent.ownerDocument.createElement("span"));
  el.className = cls;
  el.textContent = text;
  return el;
}

function pressed(b: HTMLButtonElement, on: boolean): void {
  if (b.getAttribute("aria-pressed") === String(on)) return;
  b.classList.toggle("is-on", on);
  b.setAttribute("aria-pressed", String(on));
}

/** Stops for the zoom buttons. */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export class Pad {
  readonly engine: Engine;
  private bar: HTMLDivElement;
  private refreshers: (() => void)[] = [];
  private syncHistory!: () => void;

  constructor(private host: HTMLElement, private opts: PadOptions) {
    const onChange = opts.onChange;
    this.engine = new Engine(host, { ...opts, onChange: () => { this.syncHistory(); onChange?.(); }, onSelect: () => this.onSelect(), onZoom: () => this.syncZoom() });
    this.bar = host.appendChild(host.ownerDocument.createElement("div"));
    this.bar.className = "handwrite-toolbar";
    this.bar.setAttribute("role", "group");
    this.bar.setAttribute("aria-label", "Drawing tools");
    host.addEventListener("keydown", this.onKey);
    for (const type of ["touchstart", "touchmove", "touchend", "touchcancel"] as const) {
      this.engine.surface.scroller.addEventListener(type, this.onFingerTap, { passive: true });
    }
    this.build();
    this.buildZoom();
    this.setOptions(opts);
  }

  setOptions(opts: Partial<PadOptions>): void {
    Object.assign(this.opts, opts);
    const { fingerDraws, prediction, smoothing, pressure, canvas } = this.opts;
    Object.assign(this.engine.opts, { fingerDraws, prediction, smoothing, pressure, canvas });
    this.engine.applyOptions();
    this.applyBackground();
  }

  /** The note's own paper if it has one, otherwise the default. */
  private applyBackground(): void {
    const own = this.engine.background;
    const bg = isBackground(own) ? own : this.opts.background;
    for (const b in BACKGROUNDS) this.host.classList.toggle("handwrite-bg-" + b, b === bg);
  }

  /** Zoom (0.5 to 4) around a point in client px, or the view's centre. View state only. */
  setZoom(z: number, focalX?: number, focalY?: number): void { this.engine.setZoom(z, focalX, focalY); }

  // ---- paper and zoom -------------------------------------------------------------

  private zoomOut: HTMLButtonElement | null = null;
  private zoomIn: HTMLButtonElement | null = null;
  private zoomPct: HTMLButtonElement | null = null;

  private buildZoom(): void {
    const box = this.host.appendChild(this.host.ownerDocument.createElement("div"));
    box.className = "handwrite-zoom";
    // A pinch or wheel event can leave the zoom between stops.
    this.zoomOut = this.control(box, "Zoom out", () => {
      const z = this.engine.zoom;
      this.setZoom([...ZOOM_STEPS].reverse().find((s) => s < z - 1e-3) ?? z);
    });
    icon(this.zoomOut, "minus");
    this.zoomPct = this.control(box, "Reset zoom", () => this.setZoom(1));
    this.zoomPct.classList.add("handwrite-zoom-pct");
    this.zoomIn = this.control(box, "Zoom in", () => {
      const z = this.engine.zoom;
      this.setZoom(ZOOM_STEPS.find((s) => s > z + 1e-3) ?? z);
    });
    icon(this.zoomIn, "plus");
    for (const b of [this.zoomOut, this.zoomPct, this.zoomIn]) b.classList.add("handwrite-zoom-btn");
    this.syncZoom();
  }

  private syncZoom(): void {
    const z = this.engine.zoom;
    if (this.zoomPct) this.zoomPct.textContent = Math.round(z * 100) + "%";
    if (this.zoomOut) this.zoomOut.disabled = z <= ZOOM_STEPS[0] + 1e-3;
    if (this.zoomIn) this.zoomIn.disabled = z >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 1e-3;
  }

  load(data: string): void { this.closeMenu(); this.engine.load(data); this.applyBackground(); this.sync(); }
  data(): string { return this.engine.data(); }
  refreshTheme(): void { this.engine.surface.refreshTheme(); }

  switchToPreviousTool(): void {
    this.closeMenu();
    this.engine.switchToPreviousTool();
    this.sync();
  }

  // Pencil taps on the paper are ink (e.g. punctuation). Use a finger for
  // double-tap, rejecting drags, multi-touch, palm contacts and cancelled pans.
  private tapStart: TouchEvent | null = null;
  private lastTap: TouchEvent | null = null;
  private onFingerTap = (e: TouchEvent): void => {
    if (!this.tapStart && e.type !== "touchstart") return;
    const t = e.changedTouches[0];
    if (this.opts.fingerDraws || this.opts.fingerDoubleTap === "off" || this.engine.penBusy
        || e.type === "touchcancel" || e.touches.length > 1 || e.changedTouches.length !== 1
        || (t as Touch & { touchType?: string }).touchType === "stylus") {
      this.tapStart = this.lastTap = null;
      return;
    }
    if (e.type === "touchstart") { this.tapStart = e; return; }
    const start = this.tapStart!;
    const distance = (p: Touch) => Math.hypot(t.clientX - p.clientX, t.clientY - p.clientY);
    if (e.timeStamp - start.timeStamp > 250 || distance(start.changedTouches[0]) > 10) {
      this.tapStart = this.lastTap = null;
      return;
    }
    if (e.type !== "touchend") return;
    this.tapStart = null;
    const last = this.lastTap;
    if (!last || e.timeStamp - last.timeStamp > 350 || distance(last.changedTouches[0]) > 32) {
      this.lastTap = e;
      return;
    }
    this.lastTap = null;
    if (this.opts.fingerDoubleTap === "eraser") {
      this.closeMenu();
      this.engine.tool = this.engine.tool === "eraser" ? this.engine.pen : "eraser";
      this.sync();
    } else this.switchToPreviousTool();
  };

  destroy(): void {
    this.closeMenu();
    this.host.removeEventListener("keydown", this.onKey);
    this.host.classList.remove("handwrite-docked-above");
    this.engine.destroy();
    for (const b in BACKGROUNDS) this.host.classList.remove("handwrite-bg-" + b);
  }

  // ---- popovers ------------------------------------------------------------

  private menu: HTMLDivElement | null = null;
  private menuFor: HTMLElement | null = null;
  private menuObserver: ResizeObserver | null = null;

  private toggleMenu(anchor: HTMLElement, fill: (box: HTMLDivElement) => void): void {
    const same = this.menuFor === anchor;
    this.closeMenu();
    if (same) return;
    const box = this.host.appendChild(this.host.ownerDocument.createElement("div"));
    box.className = "handwrite-menu";
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", anchor.getAttribute("aria-label")!);
    fill(box);
    this.menu = box;
    this.menuFor = anchor;
    anchor.setAttribute("aria-expanded", "true");
    // Only track the viewport while a popover is open. Rotation or a split
    // view resize can hide its anchor or move it to a different column.
    const position = (): void => {
      if (box !== this.menu) return;
      if (!anchor.offsetWidth) { this.closeMenu(); return; }
      const h = this.host.getBoundingClientRect(), a = anchor.getBoundingClientRect();
      const left = a.left - h.left + (a.width - box.offsetWidth) / 2;
      box.style.left = Math.max(8, Math.min(left, this.host.clientWidth - box.offsetWidth - 8)) + "px";
      const edge = anchor.closest(".handwrite-cluster")?.getBoundingClientRect() ?? a;
      const above = edge.top > h.top + h.height / 2;
      const gap = (above ? h.bottom - edge.top : edge.bottom - h.top) + 8;
      box.style[above ? "bottom" : "top"] = gap + "px";
      box.style.maxHeight = Math.max(0, this.host.clientHeight - gap - 8) + "px";
    };
    position();
    if (!this.menu) return;
    this.menuObserver = new ResizeObserver(position);
    this.menuObserver.observe(this.host);
    this.host.ownerDocument.addEventListener("pointerdown", this.onOutside, true);
    if (anchor.matches(":focus-visible")) {
      const current = box.querySelector<HTMLButtonElement>(".is-on") ?? box.querySelector("button");
      current?.focus({ preventScroll: true });
    }
  }

  private closeMenu(): void {
    if (!this.menu) return;
    this.menuObserver?.disconnect();
    this.menuObserver = null;
    this.host.ownerDocument.removeEventListener("pointerdown", this.onOutside, true);
    this.menuFor?.setAttribute("aria-expanded", "false");
    this.menu.remove();
    this.menu = this.menuFor = null;
  }

  private onKey = (e: KeyboardEvent): void => {
    if (e.key !== "Escape" || !this.menu) return;
    e.preventDefault();
    e.stopPropagation();
    const anchor = this.menuFor;
    this.closeMenu();
    anchor?.focus({ preventScroll: true });
  };

  // Dismiss in capture, before the first point of a stroke is handed to the engine.
  private onOutside = (e: PointerEvent): void => {
    const t = e.target as Node;
    if (this.menu && !this.menu.contains(t) && !this.menuFor?.contains(t)) this.closeMenu();
  };

  private item(box: HTMLElement, label: string, on: boolean | null, onTap: () => void): HTMLButtonElement {
    const b = this.control(box, label, () => {
      const anchor = this.menuFor;
      const keyboard = b.matches(":focus-visible");
      this.closeMenu();
      onTap();
      if (keyboard && anchor) {
        // Choosing a different pen can replace the anchor in a compact tray.
        if (anchor.classList.contains("handwrite-pen")) this.sync();
        const target = anchor.offsetWidth ? anchor : this.bar.querySelector<HTMLButtonElement>(".handwrite-pen.is-current");
        target?.focus({ preventScroll: true });
      }
    });
    b.className = "handwrite-item";
    if (on !== null) pressed(b, on);
    return b;
  }

  private paperMenu = (box: HTMLDivElement): void => {
    const e = this.engine, own = isBackground(e.background) ? e.background : null;
    const pick = (bg: Background | null): void => { e.setBackground(bg); this.applyBackground(); };
    box.classList.add("handwrite-paper-menu");
    span(box, "handwrite-heading", "Paper");
    const grid = span(box, "handwrite-papers");
    for (const bg of Object.keys(BACKGROUNDS) as Background[]) {
      const b = this.item(grid, BACKGROUNDS[bg], own === bg, () => pick(bg));
      b.classList.add("handwrite-bg-" + bg);
      span(b, "handwrite-sheet");
      span(b, "handwrite-caption", PAPER_NAMES[bg]);
    }
    const label = "Default (" + BACKGROUNDS[this.opts.background] + ")";
    const reset = this.item(box, label, own === null, () => pick(null));
    span(reset, "handwrite-caption", label);
    icon(reset, "check");
    span(box, "handwrite-menu-sep");
    span(box, "handwrite-heading", "Canvas");
    const modes = span(box, "handwrite-modes");
    for (const mode of ["page", "infinite"] as const) {
      const name = mode === "page" ? "Page" : "Infinite canvas";
      const b = this.item(modes, name, e.canvasMode === mode, () => e.setCanvas(mode));
      icon(b, mode);
      span(b, "handwrite-caption", name);
    }
  };

  private sync(): void { for (const f of this.refreshers) f(); }

  private lassoBtn: HTMLButtonElement | null = null;

  private onSelect(): void {
    const b = this.lassoBtn;
    if (!b) return;
    if (this.menuFor === b) this.closeMenu();
    if (this.engine.hasSelection) this.toggleMenu(b, this.selectionMenu);
    this.sync();
  }

  private penMenu = (box: HTMLDivElement): void => {
    const e = this.engine;
    span(box, "handwrite-heading", "Writing tools");
    for (const p of Object.keys(PENS) as Pen[]) {
      const b = this.item(box, PENS[p], e.pen === p, () => { e.tool = p; });
      icon(b, p, false);
      span(b, "handwrite-caption", PENS[p]);
      const swash = span(b, "handwrite-swash");
      if (e.styles[p].color) {
        b.style.setProperty("--handwrite-ink", e.styles[p].color);
        swash.style.color = e.styles[p].color;
      }
      sample(swash, p, e.styles[p].size);
      icon(b, "check");
    }
  };

  private eraserMenu = (box: HTMLDivElement): void => {
    const e = this.engine;
    span(box, "handwrite-heading", "Eraser size");
    const sizes = span(box, "handwrite-sizes");
    ERASER_SIZES.forEach((r, i) => {
      const b = this.item(sizes, ERASERS[i], e.eraserSize === r, () => { e.eraserSize = r; });
      span(b, "handwrite-radius").style.width = r * 1.6 + "px";
      span(b, "handwrite-caption", ERASERS[i]);
    });
    span(box, "handwrite-menu-sep");
    const label = "Erase highlighter only";
    const b = this.item(box, label, e.eraseMarkerOnly, () => { e.eraseMarkerOnly = !e.eraseMarkerOnly; });
    span(b, "handwrite-caption", label);
    icon(b, "check");
  };

  private selectionMenu = (box: HTMLDivElement): void => {
    const e = this.engine;
    box.classList.add("handwrite-selection");
    const copy = this.item(box, "Duplicate", null, () => e.duplicateSelection());
    icon(copy, "duplicate");
    span(copy, "handwrite-caption", "Duplicate");
    const del = this.item(box, "Delete", null, () => e.deleteSelection());
    del.classList.add("handwrite-delete");
    icon(del, "delete");
    span(del, "handwrite-caption", "Delete");
  };

  // ---- drawing tray --------------------------------------------------------

  private control(parent: HTMLElement, label: string, onTap: () => void): HTMLButtonElement {
    const b = parent.appendChild(parent.ownerDocument.createElement("button"));
    b.type = "button";
    b.className = "handwrite-btn";
    b.setAttribute("aria-label", label);
    b.title = label;
    b.addEventListener("click", () => {
      if (this.menu && !this.menu.contains(b) && this.menuFor !== b) this.closeMenu();
      onTap();
      this.sync();
    });
    return b;
  }

  private build(): void {
    const e = this.engine;
    const history = span(this.bar, "handwrite-cluster handwrite-history");
    const undo = this.control(history, "Undo", () => e.undo());
    const redo = this.control(history, "Redo", () => e.redo());
    icon(undo, "undo");
    icon(redo, "redo");
    this.syncHistory = () => {
      if (undo.disabled === e.canUndo) undo.disabled = !e.canUndo;
      if (redo.disabled === e.canRedo) redo.disabled = !e.canRedo;
    };
    this.refreshers.push(this.syncHistory);
    const tray = span(this.bar, "handwrite-cluster handwrite-tools");
    // A compact tray has one shared spot for the fountain pen, ballpoint
    // and brush. Keep that choice when switching to the highlighter.
    let nib: Pen = "pen";
    this.refreshers.push(() => {
      if (e.pen !== "pencil" && e.pen !== "marker") nib = e.pen;
    });
    const tools = [...(Object.keys(PENS) as Pen[]), "eraser", "lasso"] as const;
    for (const tool of tools) {
      const label = tool === "lasso" ? "Lasso" : tool === "eraser" ? "Eraser" : PENS[tool];
      const b = this.control(tray, label, () => {
        if (e.tool !== tool) { e.tool = tool; return; }
        if (tool === "lasso" && !e.hasSelection) return;
        this.toggleMenu(b, tool === "lasso" ? this.selectionMenu : tool === "eraser" ? this.eraserMenu : this.penMenu);
      });
      b.setAttribute("aria-expanded", "false");
      icon(b, tool);
      if (tool === "lasso") this.lassoBtn = b;
      if (isPen(tool)) b.classList.add("handwrite-pen");
      this.refreshers.push(() => {
        // The icon's tip and trace show the colour this tool will write in.
        if (isPen(tool) && b.style.getPropertyValue("--handwrite-ink") !== e.styles[tool].color) {
          b.style.setProperty("--handwrite-ink", e.styles[tool].color);
        }
        pressed(b, e.tool === tool);
        // A caret on the selected tool says a second tap opens its options.
        b.classList.toggle("has-options", e.tool === tool && (tool !== "lasso" || e.hasSelection));
        if (isPen(tool)) {
          b.classList.toggle("is-current", e.pen === tool);
          b.classList.toggle("handwrite-primary", tool === nib || tool === "pencil" || tool === "marker");
        }
      });
    }
    icon(this.control(tray, "Switch to previous tool", () => this.switchToPreviousTool()), "swap");
    span(tray, "handwrite-sep");
    const style = this.control(tray, "Ink and width", () => this.toggleMenu(style, (box) => {
      span(box, "handwrite-heading", e.hasSelection ? "Recolour selection" : "Ink and width");
      this.buildStyles(box, false);
    }));
    style.classList.add("handwrite-style");
    style.setAttribute("aria-expanded", "false");
    const line = span(style, "handwrite-width-preview");
    icon(style, "chevron");
    this.refreshers.push(() => {
      if (style.style.getPropertyValue("--handwrite-ink") !== e.color) style.style.setProperty("--handwrite-ink", e.color);
      if (line.style.height !== e.size + "px") line.style.height = e.size + "px";
    });
    this.buildStyles(tray, true);

    const layout = span(this.bar, "handwrite-cluster handwrite-layout");
    const paper = this.control(layout, "Paper and canvas", () => this.toggleMenu(paper, this.paperMenu));
    paper.setAttribute("aria-expanded", "false");
    icon(paper, "paper");
    const dock = this.control(layout, "Move toolbar to top", () => {
      const above = this.host.classList.toggle("handwrite-docked-above");
      dock.title = above ? "Move toolbar to bottom" : "Move toolbar to top";
      dock.setAttribute("aria-label", dock.title);
    });
    icon(dock, "dock");
    this.sync();
  }

  /** The same controls appear in a popover when the pane can't fit the full tray. */
  private buildStyles(parent: HTMLElement, inline: boolean): void {
    const e = this.engine;
    const group = span(parent, "handwrite-styles");
    const button = (label: string, on: () => boolean, tap: () => void): HTMLButtonElement => {
      if (!inline) return this.item(group, label, on(), tap);
      const b = this.control(group, label, tap);
      this.refreshers.push(() => pressed(b, on()));
      return b;
    };
    if (inline || !e.hasSelection) {
      for (const size of SIZES) {
        const b = button("Width " + size, () => isPen(e.tool) && e.size === size, () => {
          e.size = size;
          e.tool = e.pen;
        });
        b.classList.add("handwrite-width");
        span(b, "handwrite-dot").style.height = size + "px";
      }
      span(group, "handwrite-sep");
    }
    for (const [label, color] of COLORS) {
      const b = button(label, () => isPen(e.tool) && e.color === color, () => {
        if (e.hasSelection) { e.recolorSelection(color); return; }
        e.color = color;
        e.tool = e.pen;
      });
      b.classList.add("handwrite-colour");
      const ink = span(b, "handwrite-swatch");
      if (color) ink.style.backgroundColor = color;
    }
  }
}
