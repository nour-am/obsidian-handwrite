// A drawing pad = engine + a small floating toolbar. No Obsidian imports here,
// so the same code runs in the plain-browser test page.

import { ERASER_SIZES, Engine, EngineOptions, Pen, isPen } from "./engine";

/** Paper templates. All are plain CSS backgrounds, so none costs anything to draw on or scroll. */
export const BACKGROUNDS = {
  plain: "Plain", ruled: "Ruled", narrow: "Narrow ruled", margin: "Ruled with margin", grid: "Grid", dots: "Dots",
} as const;
export type Background = keyof typeof BACKGROUNDS;
const isBackground = (b: string | null): b is Background => b !== null && b in BACKGROUNDS;
export interface PadOptions extends EngineOptions {
  background: Background;
  /** Draws a named toolbar icon into `el` (Obsidian passes its `setIcon`). Falls back to built-in SVGs. */
  setIcon?: (el: HTMLElement, name: IconName) => void;
}

export type IconName = Pen | "eraser" | "lasso" | "undo" | "redo" | "paper";

const PENS: Record<Pen, string> = { pen: "Pen", ball: "Ballpoint", brush: "Brush", pencil: "Pencil", marker: "Highlighter" };
const ERASERS = ["Small", "Medium", "Large"];

const COLORS = ["", "#e03131", "#1971c2", "#2f9e44", "#f08c00", "#ffd43b"];
const SIZES = [1.6, 2.6, 4.5];

// Path data for the built-in icons (Lucide, same as Obsidian's).
const ICONS: Record<IconName, string[]> = {
  pen: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"],
  ball: ["M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"],
  brush: ["m9.06 11.9 8.07-8.06a2.85 2.85 0 1 1 4.03 4.03l-8.06 8.08", "M7.07 14.94c-1.66 0-3 1.35-3 3.02 0 1.33-2.5 1.52-2 2.02 1.08 1.1 2.49 2.02 4 2.02 2.2 0 4-1.8 4-4.04a3.01 3.01 0 0 0-3-3.02z"],
  pencil: ["M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z", "m15 5 4 4"],
  marker: ["m9 11-6 6v3h9l3-3", "m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4"],
  lasso: ["M7 22a5 5 0 0 1-2-4", "M3.3 14A6.8 6.8 0 0 1 2 10c0-4.4 4.5-8 10-8s10 3.6 10 8-4.5 8-10 8a12 12 0 0 1-5-1", "M5 18a2 2 0 1 0 0-4 2 2 0 0 0 0 4z"],
  eraser: ["m7 21-4.3-4.3a1 1 0 0 1 0-1.4l9.6-9.6a2 2 0 0 1 2.8 0l5.2 5.2a2 2 0 0 1 0 2.8L13 21", "M22 21H7", "m5 11 9 9"],
  undo: ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
  redo: ["m15 14 5-5-5-5", "M20 9H9.5a5.5 5.5 0 0 0 0 11H13"],
  paper: ["M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z", "M14 2v4a2 2 0 0 0 2 2h4", "M8 13h8", "M8 17h8"],
};

// Built with DOM calls, not innerHTML: Obsidian sanitises HTML strings and its
// plugin guidelines reject innerHTML, and an SVG string there can end up empty.
function builtinIcon(el: HTMLElement, name: IconName): void {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const attrs: Record<string, string> = {
    viewBox: "0 0 24 24", width: "20", height: "20", fill: "none", stroke: "currentColor",
    "stroke-width": "2", "stroke-linecap": "round", "stroke-linejoin": "round",
  };
  for (const k in attrs) svg.setAttribute(k, attrs[k]);
  for (const d of ICONS[name]) svg.appendChild(document.createElementNS(ns, "path")).setAttribute("d", d);
  el.appendChild(svg);
}

/** Stops for the zoom buttons. */
const ZOOM_STEPS = [0.5, 0.75, 1, 1.25, 1.5, 2, 3, 4];

export class Pad {
  readonly engine: Engine;
  private bar: HTMLDivElement;
  private refreshers: (() => void)[] = [];

  constructor(private host: HTMLElement, private opts: PadOptions) {
    const onChange = opts.onChange;
    this.engine = new Engine(host, { ...opts, onChange: () => { this.sync(); onChange?.(); }, onSelect: () => this.onSelect(), onZoom: () => this.syncZoom() });
    this.bar = host.appendChild(document.createElement("div"));
    this.bar.className = "handwrite-toolbar";
    host.addEventListener("pointerdown", this.onOutside, true);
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

  // ---- zoom pill -------------------------------------------------------------

  private zoomOut: HTMLButtonElement | null = null;
  private zoomIn: HTMLButtonElement | null = null;
  private zoomPct: HTMLButtonElement | null = null;

  private buildZoom(): void {
    const box = this.host.appendChild(document.createElement("div"));
    box.className = "handwrite-zoom";
    const btn = (text: string, label: string, onTap: () => void): HTMLButtonElement => {
      const b = box.appendChild(document.createElement("button"));
      b.className = "handwrite-zoom-btn";
      b.textContent = text;
      b.setAttribute("aria-label", label);
      b.addEventListener("click", onTap);
      return b;
    };
    // Step to the next stop past the current zoom (Ctrl+wheel leaves it between stops).
    this.zoomOut = btn("\u2212", "Zoom out", () => {
      const z = this.engine.zoom;
      this.setZoom([...ZOOM_STEPS].reverse().find((s) => s < z - 1e-3) ?? z);
    });
    this.zoomPct = btn("100%", "Reset zoom", () => this.setZoom(1));
    this.zoomPct.classList.add("handwrite-zoom-pct");
    this.zoomIn = btn("+", "Zoom in", () => {
      const z = this.engine.zoom;
      this.setZoom(ZOOM_STEPS.find((s) => s > z + 1e-3) ?? z);
    });
    this.syncZoom();
  }

  private syncZoom(): void {
    const z = this.engine.zoom;
    if (this.zoomPct) this.zoomPct.textContent = Math.round(z * 100) + "%";
    if (this.zoomOut) this.zoomOut.disabled = z <= ZOOM_STEPS[0] + 1e-3;
    if (this.zoomIn) this.zoomIn.disabled = z >= ZOOM_STEPS[ZOOM_STEPS.length - 1] - 1e-3;
  }

  load(data: string): void { this.engine.load(data); this.applyBackground(); this.sync(); }
  data(): string { return this.engine.data(); }
  refreshTheme(): void { this.engine.surface.refreshTheme(); }

  destroy(): void {
    this.closeMenu();
    this.host.removeEventListener("pointerdown", this.onOutside, true);
    this.engine.destroy();
    for (const b in BACKGROUNDS) this.host.classList.remove("handwrite-bg-" + b);
  }

  // ---- pop-up menus under the toolbar --------------------------------------

  private menu: HTMLDivElement | null = null;
  private menuFor: HTMLElement | null = null;

  /** Open a menu under `anchor`, or close it if it is the one already open. */
  private toggleMenu(anchor: HTMLElement, fill: (box: HTMLDivElement) => void): void {
    const same = this.menuFor === anchor;
    this.closeMenu();
    if (same) return;
    const box = this.host.appendChild(document.createElement("div"));
    box.className = "handwrite-menu";
    fill(box);
    const a = anchor.getBoundingClientRect(), h = this.host.getBoundingClientRect();
    const half = box.offsetWidth / 2;
    const mid = Math.min(Math.max(a.left + a.width / 2 - h.left, half + 8), h.width - half - 8);
    box.style.left = mid - half + "px";
    box.style.top = a.bottom - h.top + 10 + "px";
    this.menu = box;
    this.menuFor = anchor;
  }

  private closeMenu(): void {
    this.menu?.remove();
    this.menu = this.menuFor = null;
  }

  /** A row in a menu. Tapping it runs `onTap` and closes the menu. */
  private item(box: HTMLElement, label: string, on: boolean, onTap: () => void): HTMLButtonElement {
    const b = box.appendChild(document.createElement("button"));
    b.className = "handwrite-item";
    b.textContent = label;
    b.classList.toggle("is-on", on);
    b.addEventListener("click", () => { onTap(); this.closeMenu(); this.sync(); });
    return b;
  }

  // Touching the page (to write, say) dismisses an open menu. Runs in the
  // capture phase, so the menu is gone before the stroke starts.
  private onOutside = (e: PointerEvent): void => {
    const t = e.target as Node;
    if (this.menu && !this.menu.contains(t) && !this.menuFor?.contains(t)) this.closeMenu();
  };

  private paperMenu = (box: HTMLDivElement): void => {
    const e = this.engine, own = isBackground(e.background) ? e.background : null;
    const pick = (bg: Background | null): void => { e.setBackground(bg); this.applyBackground(); };
    this.item(box, "Default (" + BACKGROUNDS[this.opts.background] + ")", own === null, () => pick(null));
    for (const b in BACKGROUNDS) this.item(box, BACKGROUNDS[b as Background], own === b, () => pick(b as Background));
    box.appendChild(document.createElement("div")).className = "handwrite-menu-sep";
    // Picking a canvas stores it in the note, so it no longer follows the default.
    const mode = e.canvasMode;
    this.item(box, "Page", mode === "page", () => e.setCanvas("page"));
    this.item(box, "Infinite canvas", mode === "infinite", () => e.setCanvas("infinite"));
  };

  private sync(): void { for (const f of this.refreshers) f(); }

  private lassoBtn: HTMLButtonElement | null = null;

  /** A fresh selection brings up its menu beside the lasso button; losing it closes the menu. */
  private onSelect(): void {
    const b = this.lassoBtn;
    if (!b) return;
    if (this.menuFor === b) this.closeMenu();
    if (this.engine.hasSelection) this.toggleMenu(b, this.selectionMenu);
    this.sync();
  }

  private penMenu = (box: HTMLDivElement): void => {
    const e = this.engine;
    for (const p in PENS) this.item(box, PENS[p as Pen], e.pen === p, () => { e.tool = p as Pen; });
  };

  private eraserMenu = (box: HTMLDivElement): void => {
    const e = this.engine;
    ERASER_SIZES.forEach((r, i) => this.item(box, ERASERS[i], e.eraserSize === r, () => { e.eraserSize = r; }));
    this.item(box, "Erase highlighter only", e.eraseMarkerOnly, () => { e.eraseMarkerOnly = !e.eraseMarkerOnly; });
  };

  private selectionMenu = (box: HTMLDivElement): void => {
    const e = this.engine;
    this.item(box, "Duplicate", false, () => e.duplicateSelection());
    this.item(box, "Delete", false, () => e.deleteSelection());
  };

  /** Select a tool, or open its menu if it is already selected. */
  private toolTap(b: HTMLElement, on: boolean, select: () => void, menu: ((box: HTMLDivElement) => void) | null): void {
    if (on && menu) this.toggleMenu(b, menu);
    else { this.closeMenu(); select(); }
  }

  private icon(name: IconName): (b: HTMLElement) => void {
    return (b) => {
      this.opts.setIcon?.(b, name);
      if (!b.firstChild) builtinIcon(b, name); // host icon set lacks this name
    };
  }

  private inner(className: string): (b: HTMLElement) => void {
    return (b) => { b.appendChild(document.createElement("span")).className = className; };
  }

  private button(label: string, fill: (b: HTMLElement) => void, onTap: () => void, isOn?: () => boolean, isDisabled?: () => boolean): HTMLButtonElement {
    const b = this.bar.appendChild(document.createElement("button"));
    b.className = "handwrite-btn";
    b.setAttribute("aria-label", label);
    fill(b);
    b.addEventListener("click", () => { onTap(); this.sync(); });
    this.refreshers.push(() => {
      if (isOn) b.classList.toggle("is-on", isOn());
      if (isDisabled) b.disabled = isDisabled();
    });
    return b;
  }

  private sep(): void { this.bar.appendChild(document.createElement("span")).className = "handwrite-sep"; }

  private build(): void {
    const e = this.engine;
    // One button for all drawing tools, showing the current one's icon.
    let shown: Pen | null = null;
    const pen = this.button("Pen", () => {},
      () => this.toolTap(pen, isPen(e.tool), () => { e.tool = e.pen; }, this.penMenu), () => isPen(e.tool));
    this.refreshers.push(() => {
      if (shown === e.pen) return;
      shown = e.pen;
      pen.replaceChildren();
      this.icon(e.pen)(pen);
      pen.setAttribute("aria-label", PENS[e.pen]);
    });
    const eraser = this.button("Eraser", this.icon("eraser"),
      () => this.toolTap(eraser, e.tool === "eraser", () => { e.tool = "eraser"; }, this.eraserMenu), () => e.tool === "eraser");
    const lasso = this.lassoBtn = this.button("Lasso", this.icon("lasso"),
      () => this.toolTap(lasso, e.tool === "lasso", () => { e.tool = "lasso"; }, e.hasSelection ? this.selectionMenu : null),
      () => e.tool === "lasso");
    this.sep();
    for (const c of COLORS) {
      const b = this.button(c ? "Colour " + c : "Default ink", this.inner("handwrite-swatch"), () => {
        if (e.tool === "lasso" && e.hasSelection) { e.recolorSelection(c); return; }
        e.color = c; e.tool = e.pen;
      }, () => isPen(e.tool) && e.color === c);
      if (c) (b.firstElementChild as HTMLElement).style.background = c;
    }
    this.sep();
    for (const s of SIZES) {
      const b = this.button("Width " + s, this.inner("handwrite-dot"),
        () => { e.size = s; e.tool = e.pen; }, () => isPen(e.tool) && e.size === s);
      const d = b.firstElementChild as HTMLElement;
      d.style.width = d.style.height = 3 + s * 2.4 + "px";
    }
    this.sep();
    this.button("Undo", this.icon("undo"), () => e.undo(), undefined, () => !e.canUndo);
    this.button("Redo", this.icon("redo"), () => e.redo(), undefined, () => !e.canRedo);
    this.sep();
    const paper = this.button("Paper and canvas", this.icon("paper"), () => this.toggleMenu(paper, this.paperMenu));
    this.sync();
  }
}
