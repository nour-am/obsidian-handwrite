// A drawing pad = engine + a small floating toolbar. No Obsidian imports here,
// so the same code runs in the plain-browser test page.

import { Engine, EngineOptions } from "./engine";

export type Background = "plain" | "ruled" | "grid" | "dots";
export interface PadOptions extends EngineOptions {
  background: Background;
  /** Draws a named toolbar icon into `el` (Obsidian passes its `setIcon`). Falls back to built-in SVGs. */
  setIcon?: (el: HTMLElement, name: IconName) => void;
}

export type IconName = "pen" | "eraser" | "undo" | "redo";

const COLORS = ["", "#e03131", "#1971c2", "#2f9e44", "#f08c00"];
const SIZES = [1.6, 2.6, 4.5];

// Path data for the built-in icons (Lucide, same as Obsidian's).
const ICONS: Record<IconName, string[]> = {
  pen: ["M12 20h9", "M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"],
  eraser: ["m7 21-4.3-4.3a1 1 0 0 1 0-1.4l9.6-9.6a2 2 0 0 1 2.8 0l5.2 5.2a2 2 0 0 1 0 2.8L13 21", "M22 21H7", "m5 11 9 9"],
  undo: ["M9 14 4 9l5-5", "M4 9h10.5a5.5 5.5 0 0 1 0 11H11"],
  redo: ["m15 14 5-5-5-5", "M20 9H9.5a5.5 5.5 0 0 0 0 11H13"],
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

export class Pad {
  readonly engine: Engine;
  private bar: HTMLDivElement;
  private refreshers: (() => void)[] = [];

  constructor(private host: HTMLElement, private opts: PadOptions) {
    const onChange = opts.onChange;
    this.engine = new Engine(host, { ...opts, onChange: () => { this.sync(); onChange?.(); } });
    this.bar = host.appendChild(document.createElement("div"));
    this.bar.className = "handwrite-toolbar";
    this.build();
    this.setOptions(opts);
  }

  setOptions(opts: Partial<PadOptions>): void {
    Object.assign(this.opts, opts);
    const { fingerDraws, prediction, smoothing, pressure } = this.opts;
    Object.assign(this.engine.opts, { fingerDraws, prediction, smoothing, pressure });
    this.engine.applyOptions();
    for (const b of ["plain", "ruled", "grid", "dots"]) this.host.classList.toggle("handwrite-bg-" + b, b === this.opts.background);
  }

  load(data: string): void { this.engine.load(data); this.sync(); }
  data(): string { return this.engine.data(); }
  refreshTheme(): void { this.engine.surface.refreshTheme(); }

  destroy(): void {
    this.engine.destroy();
    for (const b of ["plain", "ruled", "grid", "dots"]) this.host.classList.remove("handwrite-bg-" + b);
  }

  private sync(): void { for (const f of this.refreshers) f(); }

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
    this.button("Pen", this.icon("pen"), () => { e.tool = "pen"; }, () => e.tool === "pen");
    this.button("Eraser", this.icon("eraser"), () => { e.tool = "eraser"; }, () => e.tool === "eraser");
    this.sep();
    for (const c of COLORS) {
      const b = this.button(c ? "Colour " + c : "Default ink", this.inner("handwrite-swatch"),
        () => { e.color = c; e.tool = "pen"; }, () => e.tool === "pen" && e.color === c);
      if (c) (b.firstElementChild as HTMLElement).style.background = c;
    }
    this.sep();
    for (const s of SIZES) {
      const b = this.button("Width " + s, this.inner("handwrite-dot"),
        () => { e.size = s; e.tool = "pen"; }, () => e.size === s);
      const d = b.firstElementChild as HTMLElement;
      d.style.width = d.style.height = 3 + s * 2.4 + "px";
    }
    this.sep();
    this.button("Undo", this.icon("undo"), () => e.undo(), undefined, () => !e.canUndo);
    this.button("Redo", this.icon("redo"), () => e.redo(), undefined, () => !e.canRedo);
    this.sync();
  }
}
