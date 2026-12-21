import { App, Component, MarkdownView, Menu, Notice, Plugin, PluginSettingTab, Setting, SettingDefinitionControl, TFile, TextFileView, WorkspaceLeaf, addIcon, normalizePath, removeIcon } from "obsidian";
import { PAGE_W, Stroke, deserialize, drawStroke } from "./model";
import { renderImages } from "./export";
import { BACKGROUNDS, Background, Pad, PadOptions } from "./pad";
import { NOTE_ICON, icon } from "./icons";
import { UpdateModal, latestRelease, newer } from "./updates";

const NOTE_ICON_ID = "handwrite-nib";

/** Compiled source of src/worker.ts, embedded at build time (see esbuild.config.mjs). */
declare const __WORKER_SOURCE__: string;

const VIEW_TYPE = "handwrite-note";
const EXT = "handwrite";

interface Settings {
  fingerDraws: boolean;
  fingerDoubleTap: NonNullable<PadOptions["fingerDoubleTap"]>;
  prediction: boolean;
  background: Background;
  /** Canvas for notes that have not chosen their own. */
  canvas: "page" | "infinite";
  /** 0..1, see EngineOptions. */
  smoothing: number;
  pressure: number;
  /** Draw in a worker, which is not held to the page's ~60 fps limit on iPad. */
  worker: boolean;
  /** What tapping an embedded note's preview does. */
  embedTap: "edit" | "open";
  /** Look for a newer release at start-up and say so. */
  updates: boolean;
  /** When GitHub was last asked (ms since 1970), so it is asked once a day at most. */
  updateChecked: number;
  /** The newest version already announced, so each release is announced once. */
  updateSeen: string;
}
const DEFAULTS: Settings = {
  fingerDraws: false, fingerDoubleTap: "previous", prediction: true, background: "ruled", canvas: "page",
  smoothing: 0.65, pressure: 0.5, worker: true, embedTap: "edit",
  updates: true, updateChecked: 0, updateSeen: "",
};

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
  pad: Pad | null = null;
  /** Set when the file could not be parsed, so we never overwrite it. */
  private unreadable: string | null = null;

  constructor(leaf: WorkspaceLeaf, private plugin: HandwritePlugin) { super(leaf); }

  getViewType(): string { return VIEW_TYPE; }
  getDisplayText(): string { return this.file?.basename ?? "Handwritten note"; }
  getIcon(): string { return NOTE_ICON_ID; }

  async onOpen(): Promise<void> {
    this.contentEl.empty();
    this.contentEl.addClass("handwrite-view-content");
    this.pad = new Pad(this.contentEl.createDiv(), this.plugin.padOptions(() => { if (this.unreadable === null) this.requestSave(); }));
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

/** Where a markdown note embeds ![[something.handwrite]]: a static preview, or a live pad while editing. */
class HandwriteEmbed extends Component {
  private pad: Pad | null = null;
  private saveTimer = 0;
  /** Ink changed since the last write. */
  private dirty = false;
  /** What we last wrote, so our own saves are not mistaken for outside changes. */
  private written: string | null = null;

  constructor(private plugin: HandwritePlugin, private el: HTMLElement, private file: TFile) { super(); }

  /** Ink written here that has not reached the file yet, if this embed is editing `file`. */
  unsaved(file: TFile): string | null { return this.pad && this.dirty && file === this.file ? this.pad.data() : null; }

  private get app(): App { return this.plugin.app; }

  onload(): void {
    this.el.addClass("handwrite-embed");
    this.registerDomEvent(this.el, "click", (e) => {
      if (this.pad) return;
      e.preventDefault();
      e.stopPropagation();
      if (this.plugin.settings.embedTap === "open") void this.open();
      else void this.edit();
    });
    this.registerEvent(this.app.vault.on("modify", (f) => { if (f === this.file) void this.onModify(); }));
    this.plugin.embeds.add(this);
  }

  onunload(): void {
    this.plugin.embeds.delete(this);
    this.close();
  }

  private async onModify(): Promise<void> {
    if (!this.pad) { void this.loadFile(); return; }
    const text = await this.app.vault.read(this.file);
    // Our own save, or someone else's change made while we have unsaved ink (ours wins).
    if (text === this.written || this.dirty || !this.pad) return;
    try { this.pad.load(text); } catch { /* damaged from elsewhere: keep our copy, it is saved on the next change */ }
  }

  async loadFile(text?: string): Promise<void> {
    let strokes: Stroke[];
    try { strokes = deserialize(text ?? await this.app.vault.cachedRead(this.file)).strokes; } catch { return; }
    if (this.pad) return; // editing started while the file was being read
    this.el.empty();
    this.el.removeClass("is-editing");
    let minY = Infinity, maxY = -Infinity, minX = 0, maxX = PAGE_W;
    for (const s of strokes) {
      minY = Math.min(minY, s.minY); maxY = Math.max(maxY, s.maxY);
      minX = Math.min(minX, s.minX); maxX = Math.max(maxX, s.maxX);
    }
    if (!strokes.length) { minY = 0; maxY = 60; }
    // At least the page width; wider for an infinite note's ink beyond it.
    const pad = 12, w = maxX - minX, h = maxY - minY + pad * 2;
    const width = this.el.clientWidth || 600;
    const dpr = window.devicePixelRatio || 1;
    // Stay under canvas size limits for very long or wide notes.
    const k = Math.min((width * dpr) / w, 8192 / h, 8192 / w);
    const canvas = this.el.createEl("canvas");
    canvas.width = Math.round(w * k);
    canvas.height = Math.round(h * k);
    canvas.setCssStyles({ aspectRatio: `${w} / ${h}` });
    const ctx = canvas.getContext("2d")!;
    const ink = getComputedStyle(canvas).color;
    ctx.setTransform(k, 0, 0, k, -minX * k, -(minY - pad) * k);
    ctx.lineCap = ctx.lineJoin = "round";
    for (const s of strokes) drawStroke(ctx, s, ink);
  }

  /** Swap the preview for a live pad, the same one a note's own tab uses. */
  private async edit(): Promise<void> {
    const text = await this.app.vault.read(this.file);
    let doc;
    try { doc = deserialize(text); } catch {
      new Notice("Handwrite: this file is damaged, so it cannot be edited here.");
      return;
    }
    if (this.pad || !this.el.isConnected) return;
    this.el.empty();
    this.el.addClass("is-editing");
    const bar = this.el.createDiv({ cls: "handwrite-embed-bar" });
    const button = (label: string, glyph: "open" | "check", run: () => void): void => {
      const b = bar.createEl("button", { cls: "handwrite-embed-btn", attr: { "aria-label": label } });
      icon(b, glyph);
      b.createSpan({ text: label });
      b.addEventListener("click", (e) => { e.preventDefault(); e.stopPropagation(); run(); });
    };
    button("Open", "open", () => void this.open());
    button("Done", "check", () => void this.done());

    // Room for the ink plus space to keep writing; the pad scrolls inside itself.
    const width = this.el.clientWidth || 600;
    let bottom = 0;
    for (const s of doc.strokes) bottom = Math.max(bottom, s.maxY);
    const height = Math.max(320, Math.min(window.innerHeight * 0.7, ((bottom + 300) * width) / PAGE_W));
    const host = this.el.createDiv({ cls: "handwrite-embed-pad" });
    host.setCssStyles({ height: `${Math.round(height)}px` });
    // Keep the editor from placing its cursor, selecting text or swiping the sidebar.
    // Bubble phase on the pad's box: the pad's own handlers deeper down run first.
    for (const t of ["pointerdown", "pointermove", "pointerup", "mousedown", "mouseup", "click", "dblclick", "touchstart", "touchmove", "touchend"]) {
      host.addEventListener(t, (e) => e.stopPropagation());
    }
    this.pad = new Pad(host, this.plugin.padOptions(() => this.changed()));
    this.pad.load(text);
    // The tray sits at the pad's bottom edge, which can start below the fold.
    this.el.scrollIntoView({ block: "nearest" });
    this.plugin.activeEmbed = this;
    host.addEventListener("pointerdown", () => { this.plugin.activeEmbed = this; }, true);
    this.written = text;
  }

  padIn(view: MarkdownView): Pad | null {
    return view.containerEl.contains(this.el) ? this.pad : null;
  }

  private changed(): void {
    this.dirty = true;
    window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => void this.save(), 800);
  }

  /** Write unsaved ink now. Only ever reached for a file that parsed. */
  private async save(): Promise<void> {
    window.clearTimeout(this.saveTimer);
    if (!this.dirty || !this.pad) return;
    this.dirty = false;
    const data = this.pad.data();
    this.written = data;
    await this.app.vault.modify(this.file, data);
  }

  /** Save and tear the pad down (unload, Done). Returns the ink it held. */
  private close(): string | null {
    if (!this.pad) return null;
    if (this.plugin.activeEmbed === this) this.plugin.activeEmbed = null;
    void this.save();
    const data = this.pad.data();
    this.pad.destroy();
    this.pad = null;
    return data;
  }

  private async done(): Promise<void> {
    await this.save();
    void this.loadFile(this.close() ?? undefined);
  }

  private async open(): Promise<void> {
    await this.save();
    await this.app.workspace.getLeaf(false).openFile(this.file);
  }

  get penBusy(): boolean { return !!this.pad?.engine.penBusy; }

  applySettings(): void { this.pad?.setOptions(this.plugin.settings); }
  refreshTheme(): void { if (this.pad) this.pad.refreshTheme(); else void this.loadFile(); }
}

export default class HandwritePlugin extends Plugin {
  settings: Settings = { ...DEFAULTS };
  /** Blob URL of the render worker, or null if workers cannot draw here. */
  workerUrl: string | null = null;
  /** Embeds currently shown, so theme and setting changes reach them. */
  embeds = new Set<HandwriteEmbed>();
  activeEmbed: HandwriteEmbed | null = null;
  /** Waiting for the pencil to lift before announcing an update. */
  private updateTimer = 0;
  /** An update check is waiting for GitHub's answer. */
  private checking = false;

  async onload(): Promise<void> {
    this.settings = { ...DEFAULTS, ...((await this.loadData()) as Partial<Settings> | null) };

    // Checked once, before any note view exists, so every view can rely on it.
    const url = URL.createObjectURL(new Blob([__WORKER_SOURCE__], { type: "text/javascript" }));
    this.register(() => URL.revokeObjectURL(url));
    if (await probeWorker(url)) this.workerUrl = url;

    addIcon(NOTE_ICON_ID, NOTE_ICON);
    this.register(() => removeIcon(NOTE_ICON_ID));
    this.registerView(VIEW_TYPE, (leaf) => new HandwriteView(leaf, this));
    this.registerExtensions([EXT], VIEW_TYPE);

    this.addRibbonIcon(NOTE_ICON_ID, "New handwritten note", () => void this.createNote(true));
    this.addCommand({ id: "new-note", name: "New handwritten note", callback: () => void this.createNote(true) });
    this.addCommand({
      id: "previous-tool",
      name: "Switch to previous tool",
      checkCallback: (checking) => {
        const pad = this.activePad();
        if (!pad) return false;
        if (!checking) pad.switchToPreviousTool();
        return true;
      },
    });
    // A Pencil Pro squeeze can run an iPad shortcut that opens this URL.
    this.registerObsidianProtocolHandler("handwrite-previous-tool", () => this.activePad()?.switchToPreviousTool());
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
      registry.registerExtension(EXT, (ctx: { containerEl: HTMLElement }, file: TFile) => new HandwriteEmbed(this, ctx.containerEl, file));
      this.register(() => registry.unregisterExtension?.(EXT));
    }

    this.addCommand({
      id: "export-markdown",
      name: "Export to Markdown",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveViewOfType(HandwriteView)?.file;
        if (!file) return false;
        if (!checking) void this.exportMarkdown(file);
        return true;
      },
    });
    this.registerEvent(this.app.workspace.on("file-menu", (menu: Menu, file) => {
      if (!(file instanceof TFile) || file.extension !== EXT) return;
      menu.addItem((item) => item.setTitle("Export to Markdown").setIcon("file-output").onClick(() => void this.exportMarkdown(file)));
    }));

    this.registerEvent(this.app.workspace.on("css-change", () => {
      this.eachView((v) => v.refreshTheme());
      for (const e of this.embeds) e.refreshTheme();
    }));
    this.addSettingTab(new HandwriteSettings(this.app, this));

    this.addCommand({ id: "check-updates", name: "Check for updates", callback: () => void this.checkForUpdate(true) });
    this.app.workspace.onLayoutReady(() => void this.checkForUpdate(false));
    // An iPad keeps Obsidian in memory for days, so also look when it comes back to the front.
    const doc = activeDocument;
    this.registerDomEvent(doc, "visibilitychange", () => { if (!doc.hidden) void this.checkForUpdate(false); });
    this.register(() => window.clearTimeout(this.updateTimer));
  }

  /**
   * Ask GitHub for the latest release and show what changed if it is newer
   * than this copy. On its own (`asked` false) it runs once a day at most and
   * announces each release once; from the command it always answers.
   */
  private async checkForUpdate(asked: boolean): Promise<void> {
    const s = this.settings, now = Date.now();
    if (!asked && (this.checking || !s.updates || Math.abs(now - s.updateChecked) < 24 * 60 * 60 * 1000)) return;
    this.checking = true;
    const release = await latestRelease();
    this.checking = false;
    if (!release) { if (asked) new Notice("Handwrite: could not check for updates."); return; }
    const isNew = newer(release.version, this.manifest.version);
    const announce = asked ? isNew : isNew && newer(release.version, s.updateSeen);
    s.updateChecked = now;
    if (announce) s.updateSeen = release.version;
    // Not saveSettings: nothing here concerns the open notes.
    await this.saveData(s);
    if (!announce) { if (asked) new Notice(`Handwrite ${this.manifest.version} is the latest version.`); return; }
    const show = (): void => {
      // Never put a dialog under a pencil that is writing.
      if (this.busy()) this.updateTimer = window.setTimeout(show, 2000);
      else new UpdateModal(this.app, release, this.manifest.version).open();
    };
    show();
  }

  /** True while a pencil is writing in any open pad. */
  private busy(): boolean {
    let busy = false;
    this.eachView((v) => { busy ||= !!v.pad?.engine.penBusy; });
    for (const e of this.embeds) busy ||= e.penBusy;
    return busy;
  }

  private activePad(): Pad | null {
    const ws = this.app.workspace;
    const view = ws.getActiveViewOfType(HandwriteView);
    if (view) return view.pad;
    const md = ws.getActiveViewOfType(MarkdownView);
    return md && this.activeEmbed ? this.activeEmbed.padIn(md) : null;
  }

  eachView(fn: (v: HandwriteView) => void): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof HandwriteView) fn(leaf.view);
    }
  }

  async createNote(open: boolean): Promise<TFile> {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView)?.file?.path ?? "";
    const folder = this.app.fileManager.getNewFileParent(active).path;
    const d = new Date(), two = (n: number): string => String(n).padStart(2, "0");
    const stamp = `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}.${two(d.getMinutes())}.${two(d.getSeconds())}`;
    const path = normalizePath(`${folder}/Handwritten ${stamp}.${EXT}`);
    const file = await this.app.vault.create(path, "");
    if (open) await this.app.workspace.getLeaf(false).openFile(file);
    return file;
  }

  async saveSettings(): Promise<void> {
    await this.saveData(this.settings);
    this.eachView((v) => v.applySettings());
    for (const e of this.embeds) e.applySettings();
  }

  /**
   * What is on screen for `file`, if it is open. Saves are delayed (about two
   * seconds in a tab, under one in an embed), so the file itself can be missing
   * the last few strokes.
   */
  private liveText(file: TFile): string | null {
    for (const e of this.embeds) {
      const text = e.unsaved(file);
      if (text !== null) return text;
    }
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
      if (leaf.view instanceof HandwriteView && leaf.view.file === file) return leaf.view.getViewData();
    }
    return null;
  }

  /**
   * Make a handwritten note readable anywhere Markdown is: its ink as PNG
   * images (no handwriting recognition) in a Markdown file beside the note.
   */
  async exportMarkdown(file: TFile): Promise<void> {
    let strokes: Stroke[];
    try { strokes = deserialize(this.liveText(file) ?? await this.app.vault.read(file)).strokes; } catch {
      new Notice("Handwrite: this file is damaged and cannot be exported.");
      return;
    }
    if (!strokes.length) { new Notice("Handwrite: this note is empty, nothing to export."); return; }

    // The current theme's colours, so the images match what the note looks like.
    const probe = activeDocument.body.createDiv({ cls: "handwrite-theme-probe" });
    const { color: ink, backgroundColor: paper } = getComputedStyle(probe);
    probe.remove();

    const parent = file.parent?.path ?? "/";
    const folder = parent === "/" ? "" : parent + "/";
    let mdPath = normalizePath(`${folder}${file.basename}.md`);
    for (let i = 1; this.app.vault.getAbstractFileByPath(mdPath); i++) mdPath = normalizePath(`${folder}${file.basename} ${i}.md`);

    const lines: string[] = [];
    const images = renderImages(strokes, ink, paper);
    for (let i = 0; i < images.length; i++) {
      const blob = await new Promise<Blob | null>((res) => images[i].toBlob(res, "image/png"));
      if (!blob) { new Notice("Handwrite: could not create an image."); return; }
      const name = images.length > 1 ? `${file.basename} ${i + 1}.png` : `${file.basename}.png`;
      const path = await this.app.fileManager.getAvailablePathForAttachment(name, mdPath);
      const img = await this.app.vault.createBinary(path, await blob.arrayBuffer());
      lines.push("!" + this.app.fileManager.generateMarkdownLink(img, mdPath));
    }
    lines.push("", "Exported from " + this.app.fileManager.generateMarkdownLink(file, mdPath) + ".", "");
    const md = await this.app.vault.create(mdPath, lines.join("\n"));
    await this.app.workspace.getLeaf(false).openFile(md);
  }

  /** Options for every pad, in a note's tab or inline in an embed. */
  padOptions(onChange: () => void): PadOptions {
    return {
      ...this.settings,
      workerUrl: this.settings.worker ? this.workerUrl : null,
      onChange,
    };
  }

}

type SettingKey = Exclude<keyof Settings, "updateChecked" | "updateSeen">;

class HandwriteSettings extends PluginSettingTab {
  constructor(app: App, private plugin: HandwritePlugin) { super(app, plugin); }

  getSettingDefinitions(): SettingDefinitionControl<SettingKey>[] {
    return [
      {
        name: "Default paper",
        desc: "What a new note starts with. Any note can be given its own paper from the toolbar.",
        control: { type: "dropdown", key: "background", options: { ...BACKGROUNDS }, defaultValue: DEFAULTS.background },
      },
      {
        name: "Default canvas",
        desc: "A page grows downward; an infinite canvas grows in every direction as you write. Any note can choose its own from the toolbar.",
        control: { type: "dropdown", key: "canvas", options: { page: "Page", infinite: "Infinite" }, defaultValue: DEFAULTS.canvas },
      },
      {
        name: "Smoothing",
        desc: "Evens out the pixel-sized steps in pencil positions. Higher is smoother but rounds sharp corners more.",
        control: { type: "slider", key: "smoothing", min: 0, max: 100, step: 5, defaultValue: Math.round(DEFAULTS.smoothing * 100) },
      },
      {
        name: "Pressure sensitivity",
        desc: "How much pressing harder thickens the line. 0 gives a uniform line.",
        control: { type: "slider", key: "pressure", min: 0, max: 100, step: 5, defaultValue: Math.round(DEFAULTS.pressure * 100) },
      },
      {
        name: "Draw in a background worker",
        desc: "Lets ink update faster than the 60 frames per second a page is normally limited to. Turn off if ink disappears. Applies to notes opened afterwards.",
        control: { type: "toggle", key: "worker", defaultValue: DEFAULTS.worker },
      },
      {
        name: "Stroke prediction",
        desc: "Draws slightly ahead of the pencil tip to hide display lag. Turn off if stroke ends look wobbly.",
        control: { type: "toggle", key: "prediction", defaultValue: DEFAULTS.prediction },
      },
      {
        name: "Draw with finger",
        desc: "Off: only the pencil draws and one finger scrolls. On: a finger draws too, and two fingers scroll.",
        control: { type: "toggle", key: "fingerDraws", defaultValue: DEFAULTS.fingerDraws },
      },
      {
        name: "Finger double-tap",
        desc: "Double-tap the paper with one finger. Available when Draw with finger is off.",
        control: {
          type: "dropdown",
          key: "fingerDoubleTap",
          options: { previous: "Switch to previous tool", eraser: "Switch between pen and eraser", off: "Off" },
          defaultValue: DEFAULTS.fingerDoubleTap,
        },
      },
      {
        name: "Tap an embedded note to",
        desc: "What tapping a handwritten note shown inside a Markdown note does.",
        control: { type: "dropdown", key: "embedTap", options: { edit: "Edit it in place", open: "Open it" }, defaultValue: DEFAULTS.embedTap },
      },
      {
        name: "Tell me about updates",
        desc: "Once a day at most, asks GitHub whether a newer Handwrite has been released and shows what changed. Nothing about you or your notes is sent.",
        control: { type: "toggle", key: "updates", defaultValue: DEFAULTS.updates },
      },
    ];
  }

  getControlValue(key: string): unknown {
    const s = this.plugin.settings;
    if (key === "smoothing" || key === "pressure") return Math.round(s[key] * 100);
    return s[key as SettingKey];
  }

  async setControlValue(key: string, value: unknown): Promise<void> {
    const s = this.plugin.settings;
    switch (key) {
      case "background": s.background = value as Background; break;
      case "canvas": s.canvas = value === "infinite" ? "infinite" : "page"; break;
      case "smoothing": s.smoothing = Number(value) / 100; break;
      case "pressure": s.pressure = Number(value) / 100; break;
      case "worker": s.worker = Boolean(value); break;
      case "prediction": s.prediction = Boolean(value); break;
      case "fingerDraws": s.fingerDraws = Boolean(value); break;
      case "fingerDoubleTap": s.fingerDoubleTap = value === "off" || value === "eraser" ? value : "previous"; break;
      case "embedTap": s.embedTap = value === "open" ? "open" : "edit"; break;
      case "updates": s.updates = Boolean(value); break;
      default: return;
    }
    await this.plugin.saveSettings();
  }

  /** Fallback for Obsidian versions older than 1.13.0, which ignore getSettingDefinitions(). */
  display(): void {
    const { containerEl } = this;
    containerEl.empty();
    for (const item of this.getSettingDefinitions()) {
      const row = new Setting(containerEl).setName(item.name).setDesc(item.desc ?? "");
      const c = item.control;
      const value = this.getControlValue(c.key);
      if (c.type === "dropdown") {
        row.addDropdown((d) => d.addOptions(c.options).setValue(String(value)).onChange((v) => this.setControlValue(c.key, v)));
      } else if (c.type === "slider") {
        row.addSlider((sl) => sl.setLimits(c.min, c.max, c.step).setValue(Number(value)).onChange((v) => this.setControlValue(c.key, v)));
      } else if (c.type === "toggle") {
        row.addToggle((t) => t.setValue(Boolean(value)).onChange((v) => this.setControlValue(c.key, v)));
      }
    }
  }
}
