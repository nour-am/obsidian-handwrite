import { App, Component, MarkdownView, Notice, Plugin, PluginSettingTab, Setting, TFile, TextFileView, WorkspaceLeaf, moment, normalizePath, setIcon } from "obsidian";
import { PAGE_W, deserialize, drawSegments } from "./model";
import { Background, IconName, Pad } from "./pad";

const OBSIDIAN_ICONS: Record<IconName, string> = { pen: "pen-line", eraser: "eraser", undo: "undo-2", redo: "redo-2" };

/** Compiled source of src/worker.ts, embedded at build time (see esbuild.config.mjs). */
declare const __WORKER_SOURCE__: string;

const VIEW_TYPE = "handwrite-note";
const EXT = "handwrite";

interface Settings {
  fingerDraws: boolean;
  prediction: boolean;
  background: Background;
  /** 0..1, see EngineOptions. */
  smoothing: number;
  pressure: number;
  /** Draw in a worker, which is not held to the page's ~60 fps limit on iPad. */
  worker: boolean;
}
const DEFAULTS: Settings = { fingerDraws: false, prediction: true, background: "ruled", smoothing: 0.65, pressure: 0.5, worker: true };

/** Resolves true if a worker started from `url` can draw on a canvas. Never rejects. */
function probeWorker(url: string): Promise<boolean> {
  return new Promise((resolve) => {
    let w: Worker | undefined;
    const done = (ok: boolean): void => {
      window.clearTimeout(timer);
      w?.terminate();
      resolve(ok);
    };
    const timer = window.setTimeout(() => done(false), 2000);
    try {
      w = new Worker(url);
      w.onmessage = (e) => done(e.data === true);
      w.onerror = () => done(false);
      w.postMessage({ m: "ping", a: [] });
    } catch {
      done(false);
    }
  });
}

class HandwriteView extends TextFileView {
  private pad: Pad | null = null;
  /** Set when the file could not be parsed, so we never overwrite it. */
  private unreadable: string | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: HandwritePlugin) { super(leaf); }

  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return this.file?.basename ?? "Handwritten note"; }
  getIcon(): string { return "pencil"; }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("handwrite-view-content");
    this.pad = new Pad(this.contentEl.createDiv(), {
      ...this.plugin.settings,
      workerUrl: this.plugin.settings.worker ? this.plugin.workerUrl : null,
      setIcon: (el, name) => setIcon(el, OBSIDIAN_ICONS[name]),
      onChange: () => { if (this.unreadable === null) this.requestSave(); },
    });
  }

  async onClose(): Promise<void> {
    // Keep the latest ink available to any save that runs after teardown.
    if (this.pad && this.unreadable === null && this.file) this.data = this.pad.data();
    this.pad?.destroy();
    this.pad = null;
  }

  getViewData(): string { return this.unreadable ?? this.pad?.data() ?? this.data; }

  setViewData(data: string, _clear: boolean): void {
    this.unreadable = null;
    try {
      this.pad?.load(data);
    } catch {
      this.unreadable = data;
      this.pad?.load("");
      new Notice("Handwrite: this file is damaged and was opened read-only.");
    }
  }

  clear(): void { this.unreadable = null; this.pad?.load(""); }

  diagnostics(): string {
    const st = this.pad?.engine.stats;
    if (!st || !st.events) return "Draw a stroke first, then run this again.";
    const hz = (n: number) => (st.ms > 0 ? Math.round((n * 1000) / st.ms) : 0);
    return [
      `Rendering: ${this.pad?.engine.surface.mode}`,
      `Last stroke: ${st.type}`,
      `${hz(st.samples)} samples/s in ${hz(st.events)} events/s`,
      `Predicted points per event: ${(st.predicted / st.events).toFixed(1)}`,
      `Coalesced API: ${"getCoalescedEvents" in PointerEvent.prototype}`,
      `Predicted API: ${"getPredictedEvents" in PointerEvent.prototype}`,
      `Secure context: ${window.isSecureContext}, pixel ratio: ${window.devicePixelRatio}`,
    ].join("\n");
  }

  applySettings(): void { this.pad?.setOptions(this.plugin.settings); }
  refreshTheme(): void { this.pad?.refreshTheme(); }
}

/** Private Obsidian API used for embeds; may change or be missing. */
interface EmbedRegistry {
  registerExtension?(ext: string, make: (ctx: { containerEl: HTMLElement }, file: TFile) => Component): void;
  unregisterExtension?(ext: string): void;
}

/** Static preview shown where a markdown note embeds ![[something.handwrite]]. Tap to open. */
class HandwriteEmbed extends Component {
  constructor(private app: App, private el: HTMLElement, private file: TFile) { super(); }

  onload(): void {
    this.el.addClass("handwrite-embed");
    this.registerDomEvent(this.el, "click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      void this.app.workspace.getLeaf(false).openFile(this.file);
    });
    this.registerEvent(this.app.vault.on("modify", (f) => { if (f === this.file) void this.loadFile(); }));
  }

  async loadFile(): Promise<void> {
    let strokes;
    try { strokes = deserialize(await this.app.vault.cachedRead(this.file)); } catch { return; }
    this.el.empty();
    let minY = Infinity, maxY = -Infinity;
    for (const s of strokes) { minY = Math.min(minY, s.minY); maxY = Math.max(maxY, s.maxY); }
    if (!strokes.length) { minY = 0; maxY = 60; }
    const pad = 12;
    const width = this.el.clientWidth || 600;
    const dpr = window.devicePixelRatio || 1;
    const height = ((maxY - minY + pad * 2) * width) / PAGE_W;
    // Stay under canvas size limits for very long notes.
    const k = Math.min((width * dpr) / PAGE_W, 8192 / (maxY - minY + pad * 2));
    const canvas = this.el.createEl("canvas");
    canvas.width = Math.round(PAGE_W * k);
    canvas.height = Math.round((maxY - minY + pad * 2) * k);
    canvas.setCssStyles({ aspectRatio: `${width} / ${height}` });
    const ctx = canvas.getContext("2d")!;
    const ink = getComputedStyle(canvas).color;
    ctx.setTransform(k, 0, 0, k, 0, -(minY - pad) * k);
    ctx.lineCap = ctx.lineJoin = "round";
    for (const s of strokes) {
      ctx.strokeStyle = ctx.fillStyle = s.color || ink;
      drawSegments(ctx, s, 1, s.pts.length / 3 + 1);
    }
  }
}

export default class HandwritePlugin extends Plugin {
  settings: Settings = { ...DEFAULTS };
  /** Blob URL of the render worker, or null if workers cannot draw here. */
  workerUrl: string | null = null;

  async onload(): Promise<void> {
    this.settings = { ...DEFAULTS, ...((await this.loadData()) as Partial<Settings> | null) };

    // Checked once, before any note view exists, so every view can rely on it.
    const url = URL.createObjectURL(new Blob([__WORKER_SOURCE__], { type: "text/javascript" }));
    this.register(() => URL.revokeObjectURL(url));
    if (await probeWorker(url)) this.workerUrl = url;

    this.registerView(VIEW_TYPE, (leaf) => new HandwriteView(leaf, this));
    this.registerExtensions([EXT], VIEW_TYPE);

    this.addRibbonIcon("pencil", "New handwritten note", () => void this.createNote(true));
    this.addCommand({ id: "new-note", name: "New handwritten note", callback: () => void this.createNote(true) });
    this.addCommand({
      id: "embed-new-note",
      name: "Insert new handwritten note here",
      editorCallback: async (editor) => {
        const file = await this.createNote(false);
        editor.replaceSelection(`![[${file.name}]]\n`);
      },
    });

    this.addCommand({
      id: "diagnostics",
      name: "Show pencil input diagnostics",
      callback: () => {
        const view = this.app.workspace.getActiveViewOfType(HandwriteView);
        new Notice(view ? view.diagnostics() : "Open a handwritten note first.", 15000);
      },
    });

    // Embeds: not part of the public API, so guard it. Without it, links still open the note.
    const registry = (this.app as unknown as { embedRegistry?: EmbedRegistry }).embedRegistry;
    if (registry?.registerExtension) {
      registry.registerExtension(EXT, (ctx: { containerEl: HTMLElement }, file: TFile) => new HandwriteEmbed(this.app, ctx.containerEl, file));
      this.register(() => registry.unregisterExtension?.(EXT));
    }

    this.registerEvent(this.app.workspace.on("css-change", () => this.eachView((v) => v.refreshTheme())));
    this.addSettingTab(new HandwriteSettings(this.app, this));
  }

  eachView(fn: (v: HandwriteView) => void): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof HandwriteView) fn(leaf.view);
    }
  }

  async createNote(open: boolean): Promise<TFile> {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path ?? "";
    const folder = this.app.fileManager.getNewFileParent(active).path;
    const stamp = moment().format("YYYY-MM-DD HH.mm.ss");
    const path = normalizePath(`${folder}/Handwritten ${stamp}.${EXT}`);
    const file = await this.app.vault.create(path, "");
    if (open) await this.app.workspace.getLeaf(false).openFile(file);
    return file;
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.eachView((v) => v.applySettings());
  }
}

class HandwriteSettings extends PluginSettingTab {
  constructor(app: App, private plugin: HandwritePlugin) { super(app, plugin); }

  display(): void {
    const { containerEl } = this;
    const s = this.plugin.settings;
    containerEl.empty();
    new Setting(containerEl)
      .setName("Page background")
      .addDropdown((d) => d
        .addOptions({ plain: "Plain", ruled: "Ruled", grid: "Grid", dots: "Dots" })
        .setValue(s.background)
        .onChange(async (v) => { s.background = v as Background; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Smoothing")
      .setDesc("Evens out the pixel-sized steps in pencil positions. Higher is smoother but rounds sharp corners more.")
      .addSlider((sl) => sl.setLimits(0, 100, 5).setValue(Math.round(s.smoothing * 100)).setDynamicTooltip()
        .onChange(async (v) => { s.smoothing = v / 100; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Pressure sensitivity")
      .setDesc("How much pressing harder thickens the line. 0 gives a uniform line.")
      .addSlider((sl) => sl.setLimits(0, 100, 5).setValue(Math.round(s.pressure * 100)).setDynamicTooltip()
        .onChange(async (v) => { s.pressure = v / 100; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Draw in a background worker")
      .setDesc("Lets ink update faster than the 60 frames per second a page is normally limited to. Turn off if ink disappears. Applies to notes opened afterwards.")
      .addToggle((t) => t.setValue(s.worker).onChange(async (v) => { s.worker = v; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Stroke prediction")
      .setDesc("Draws slightly ahead of the pencil tip to hide display lag. Turn off if stroke ends look wobbly.")
      .addToggle((t) => t.setValue(s.prediction).onChange(async (v) => { s.prediction = v; await this.plugin.saveSettings(); }));
    new Setting(containerEl)
      .setName("Draw with finger")
      .setDesc("Off: only the pencil draws and one finger scrolls. On: a finger draws too, and two fingers scroll.")
      .addToggle((t) => t.setValue(s.fingerDraws).onChange(async (v) => { s.fingerDraws = v; await this.plugin.saveSettings(); }));
  }
}
