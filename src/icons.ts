// Original 24-point symbols at one stroke weight. Each drawing tool is shown
// with the mark it leaves, in that tool's own ink colour.
// Build SVG nodes directly so these work identically in Obsidian and the harness.
import type { Pen } from "./engine";

const NS = "http://www.w3.org/2000/svg";

function svgNode<K extends keyof SVGElementTagNameMap>(doc: Document, tag: K, attrs: Record<string, string>): SVGElementTagNameMap[K] {
  const node = doc.createElementNS(NS, tag);
  for (const key in attrs) node.setAttribute(key, attrs[key]);
  return node;
}

function drawing(parent: HTMLElement, viewBox: string, cls: string): SVGSVGElement {
  return parent.appendChild(svgNode(parent.ownerDocument, "svg", {
    viewBox, class: cls, "aria-hidden": "true", focusable: "false", fill: "none",
    "stroke-linecap": "round", "stroke-linejoin": "round",
  }));
}

// The plugin's mark in Obsidian's ribbon and tabs: a fountain-pen nib.
const NIB = "m3.1 20.9 1.95-9.45L13 7.1l3.9 3.9-4.35 7.95z M13 7.1l3.7-3.7a2 2 0 0 1 2.8 0l1.1 1.1a2 2 0 0 1 0 2.8L16.9 11M3.5 20.5l5.7-5.7M11.4 13.5a.9.9 0 1 1-1.8 0 .9.9 0 1 1 1.8 0";

type Tool = Pen | "eraser";
type Part = [d: string, role?: "tip" | "soft"];

// Each tool is drawn standing upright with its tip down, then turned as a
// whole, so the set shares one angle. "tip" takes the tool's own ink colour.
const TOOLS: Record<Tool, Part[]> = {
  pen: [
    ["M9.4 12.6V2.2a2.6 2.6 0 0 1 5.2 0v10.4"],
    ["M12 24.6C10.2 21 8 18 8 14.4c0-1 .7-1.8 1.6-1.8h4.8c.9 0 1.6.8 1.6 1.8 0 3.6-2.2 6.6-4 10.2ZM12 19.6v-3.4"],
    ["M9.33 19.6h5.34c-.87 1.7-1.87 3.4-2.67 5-.8-1.6-1.8-3.3-2.67-5Z", "tip"],
  ],
  ball: [
    ["M9 16.6V2.4a3 3 0 0 1 6 0v14.2ZM15 3.8h1.7a1 1 0 0 1 1 1v5.6"],
    ["M9 16.6h6l-2.4 6.8a.65.65 0 0 1-1.2 0Z", "tip"],
  ],
  brush: [
    ["M10.9 10.2V1a1.1 1.1 0 0 1 2.2 0v9.2M9.6 10.2h4.8v3.6H9.6Z"],
    ["M9.6 13.8c-1.6 3.4-.6 7 2.4 10.8 3-3.8 4-7.4 2.4-10.8Z", "tip"],
  ],
  pencil: [
    ["M9 17V2.2A1.8 1.8 0 0 1 10.8.4h2.4A1.8 1.8 0 0 1 15 2.2V17l-3 7.4ZM9 4.8h6M9 17h6"],
    ["M10.3 20.2h3.4L12 24.4Z", "tip"],
  ],
  marker: [
    ["M8.2 12.4v-10a2 2 0 0 1 2-2h3.6a2 2 0 0 1 2 2v10L14.4 16H9.6Z"],
    ["M9.6 16h4.8v3.8l-4.8 2.8Z", "tip"],
  ],
  eraser: [
    ["M8 12.4V4.2A2.2 2.2 0 0 1 10.2 2h3.6A2.2 2.2 0 0 1 16 4.2v8.2Z"],
    ["M8 12.4h8v6.4a2.2 2.2 0 0 1-2.2 2.2h-3.6A2.2 2.2 0 0 1 8 18.8Z", "soft"],
  ],
};

// The trace each tool leaves beside it: path, stroke width, opacity.
const MARKS: Record<Tool, [string, number, number]> = {
  pen: ["M2.4 19.6c1.5-2.6 3.6-3 3.8-1.5s-1.5 3.2-.2 3.5c1 .2 1.9-.5 2.6-1.4", 1.5, 1],
  ball: ["M2.6 20.8h7.6", 1.5, 1],
  brush: ["M2.8 19.6c2 1.6 4.6 1.6 7-.2", 3.1, 1],
  pencil: ["m2.4 21 1.8-3 1.3 3 1.8-3 1.3 3", 1.4, 0.75],
  marker: ["M2.6 20.2h8.6", 4.2, 0.7],
  eraser: ["M15.2 18.4v.01M18.4 16.6v.01M19.6 19.4v.01", 1.9, 0.7],
};
const LASSO_LOOP = "M12 3.2c5 0 9 2.7 9 6.2s-4 6.2-9 6.2-9-2.7-9-6.2 4-6.2 9-6.2Z";

const glyphs = {
  paper: "M7 2.75h10A2.75 2.75 0 0 1 19.75 5.5v13A2.75 2.75 0 0 1 17 21.25H7a2.75 2.75 0 0 1-2.75-2.75v-13A2.75 2.75 0 0 1 7 2.75ZM8.5 8h7m-7 4h7m-7 4h4",
  undo: "M9 4.5 3.5 10 9 15.5 M4 10h10.5a6 6 0 0 1 6 6c0 1.3-.3 2.4-1 3.5",
  redo: "M15 4.5 20.5 10 15 15.5 M20 10H9.5a6 6 0 0 0-6 6c0 1.3.3 2.4 1 3.5",
  swap: "M3 9c.8-2.9 3.3-4 6.3-4H18m-3.5-3L18 5l-3.5 3.5 M21 15c-.8 2.9-3.3 4-6.3 4H6m3.5 3L6 19l3.5-3.5",
  lasso: "M7.4 15c-1.6 1.5-1.2 3.4.7 3.7 1.8.3 3.3-.9 3.7.5.3 1-.2 1.8-.9 2.5",
  page: "M6 2.75h12a1.5 1.5 0 0 1 1.5 1.5v15.5a1.5 1.5 0 0 1-1.5 1.5H6a1.5 1.5 0 0 1-1.5-1.5V4.25A1.5 1.5 0 0 1 6 2.75ZM9 17.5h6",
  infinite: "M12 12C9 8.2 8 7 6 7a5 5 0 0 0 0 10c4.1 0 8-10 12-10a5 5 0 1 1 0 10c-2 0-3-1.2-6-5Z",
  duplicate: "M7.75 10A2.25 2.25 0 0 1 10 7.75h9A2.25 2.25 0 0 1 21.25 10v9A2.25 2.25 0 0 1 19 21.25h-9A2.25 2.25 0 0 1 7.75 19ZM3 15V5.25A2.25 2.25 0 0 1 5.25 3H15",
  delete: "M3 6h18M9 5.5v-2c0-.6.4-1 1-1h4c.6 0 1 .4 1 1v2M5.5 6l1 13.5a2 2 0 0 0 2 2h7a2 2 0 0 0 2-2L18.5 6M10 10.5l.3 6.5m3.7-6.5-.3 6.5",
  check: "m4 12.5 5 5L20 6.75",
  open: "M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4M11 13l9-9m-7 0h7v7",
  chevron: "m5 9 7 7 7-7",
  minus: "M5 12h14",
  plus: "M5 12h14M12 5v14",
  dock: "M4.5 3.5h15a1.5 1.5 0 0 1 1.5 1.5v14a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 19V5a1.5 1.5 0 0 1 1.5-1.5ZM7.5 16.5h9",
};

export type IconName = keyof typeof glyphs | Tool;

/** `mark` adds the tool's trace; rows that already show an ink sample leave it out. */
export function icon(parent: HTMLElement, name: IconName, mark = true): SVGSVGElement {
  const doc = parent.ownerDocument;
  const svg = drawing(parent, "0 0 24 24", "handwrite-icon handwrite-icon-" + name);
  const path = (to: SVGElement, attrs: Record<string, string>): void => {
    to.appendChild(svgNode(doc, "path", { stroke: "currentColor", "stroke-width": "1.75", ...attrs }));
  };
  if (name in glyphs) {
    if (name === "lasso") path(svg, { d: LASSO_LOOP, "stroke-dasharray": "2.4 2.7" });
    path(svg, { d: glyphs[name as keyof typeof glyphs], "stroke-width": name === "check" || name === "chevron" ? "2.3" : "1.75" });
    return svg;
  }
  const tool = name as Tool;
  svg.classList.add("handwrite-icon-tool");
  const turn = mark ? "translate(3.6 -3.6) rotate(45 12 12) translate(12 12) scale(.74) translate(-12 -12)"
    : "rotate(45 12 12) translate(12 12) scale(.94) translate(-12 -12)";
  const g = svg.appendChild(svgNode(doc, "g", { transform: turn }));
  for (const [d, role] of TOOLS[tool]) {
    const attrs: Record<string, string> = { d, "vector-effect": "non-scaling-stroke" };
    if (role === "tip") attrs.class = "handwrite-tip";
    if (role === "soft") { attrs.fill = "currentColor"; attrs["fill-opacity"] = "0.22"; }
    path(g, attrs);
  }
  if (mark) {
    const [d, width, opacity] = MARKS[tool];
    const attrs: Record<string, string> = { d, "stroke-width": String(width), opacity: String(opacity) };
    if (tool !== "eraser") attrs.class = "handwrite-mark";
    if (tool === "marker") attrs["stroke-linecap"] = "butt";
    path(svg, attrs);
  }
  return svg;
}

// Obsidian's ribbon and tabs use a 100-unit SVG fragment.
export const NOTE_ICON = `<path transform="scale(4.1667)" d="${NIB}" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linejoin="round" stroke-linecap="round"/>`;

/** Pen samples mirror the tool's saved colour and weight in the chooser. */
export function sample(parent: HTMLElement, pen: Pen, size: number): void {
  const svg = drawing(parent, "0 0 84 28", "handwrite-sample");
  const marker = pen === "marker";
  const path = marker ? "M5 17Q45 9 79 13" : "M3 20C17 16 28 3 34 6S22 25 36 21 53 6 56 12 55 21 80 10";
  const stroke = (d: string, width: number): void => {
    svg.appendChild(svgNode(parent.ownerDocument, "path", { d, stroke: "currentColor", "stroke-width": String(width) }));
  };
  if (marker) {
    svg.setAttribute("stroke-linecap", "butt");
    svg.setAttribute("opacity", "0.55");
  }
  if (pen === "pencil") svg.setAttribute("opacity", "0.7");
  stroke(path, size * (marker ? 4 : pen === "brush" ? 0.6 : 0.85));
  if (pen === "brush" || pen === "pen") {
    stroke("M33.5 6C39.5 9 24 23.5 34 21.5M55.8 12q1.4 5 5 4.6", size * (pen === "brush" ? 1.95 : 1.2));
  }
}
