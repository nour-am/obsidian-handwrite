import { App, Component, MarkdownRenderer, Modal, requestUrl } from "obsidian";

// The only network request the plugin makes: GitHub's public "latest release"
// of this repository. Nothing about the user or the vault is sent.
const REPO = "nour-am/obsidian-handwrite";
const PLUGIN_ID = "handwrite";

export interface Release {
  version: string;
  /** The release's own title, or "" if it is only the version number. It may include the version. */
  title: string;
  /** Release notes, Markdown. */
  notes: string;
  url: string;
}

/** True if version `a` is later than `b`, compared number by number ("0.10.0" is later than "0.9.2"). */
export function newer(a: string, b: string): boolean {
  const pa = a.split("."), pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (parseInt(pa[i], 10) || 0) - (parseInt(pb[i], 10) || 0);
    if (d) return d > 0;
  }
  return false;
}

/** The latest published release (drafts and pre-releases are not "latest"), or null if it cannot be read. */
export async function latestRelease(): Promise<Release | null> {
  try {
    const res = await requestUrl({
      url: `https://api.github.com/repos/${REPO}/releases/latest`,
      headers: { Accept: "application/vnd.github+json" },
      throw: false,
    });
    if (res.status !== 200) return null;
    const r = res.json as { tag_name?: unknown; name?: unknown; body?: unknown; html_url?: unknown };
    if (typeof r.tag_name !== "string") return null;
    const version = r.tag_name.replace(/^v/, "");
    const name = typeof r.name === "string" ? r.name.trim() : "";
    return {
      version,
      title: name === version || name === r.tag_name ? "" : name,
      notes: typeof r.body === "string" ? r.body.trim() : "",
      url: typeof r.html_url === "string" ? r.html_url : `https://github.com/${REPO}/releases`,
    };
  } catch {
    return null; // offline, or the answer was not JSON
  }
}

/** "Update available": what changed in the release, a link to it, and a button to Obsidian's own updater. */
export class UpdateModal extends Modal {
  private notes = new Component();

  constructor(app: App, private release: Release, private installed: string) { super(app); }

  onOpen(): void {
    const { release: r } = this;
    this.modalEl.addClass("handwrite-update");
    this.titleEl.setText("Handwrite update available");
    // The community directory wants the version in a release's name, so most titles carry it already.
    const heading = !r.title ? `Handwrite ${r.version}` : r.title.includes(r.version) ? r.title : `${r.version} - ${r.title}`;
    this.contentEl.createEl("h2", { cls: "handwrite-update-title", text: heading });
    this.contentEl.createDiv({ cls: "handwrite-update-from", text: `You have ${this.installed}.` });

    const body = this.contentEl.createDiv({ cls: "handwrite-update-notes markdown-rendered" });
    this.notes.load();
    if (r.notes) void MarkdownRenderer.render(this.app, r.notes, body, "", this.notes);
    else body.setText("See the release page for what changed.");

    // Links, not click handlers: an obsidian:// address opens the plugin's page
    // in Community plugins, where the Update button is, on desktop and iPad.
    const bar = this.contentEl.createDiv({ cls: "handwrite-update-bar" });
    bar.createEl("a", { cls: "handwrite-update-link", text: "View on GitHub", href: r.url, attr: { target: "_blank", rel: "noopener" } });
    const update = bar.createEl("a", { cls: "handwrite-update-cta", text: "Update in Obsidian", href: `obsidian://show-plugin?id=${PLUGIN_ID}` });
    // After the click has been followed: a link taken out of the page is not followed.
    update.addEventListener("click", () => window.setTimeout(() => this.close(), 0));
  }

  onClose(): void {
    this.notes.unload();
    this.contentEl.empty();
  }
}
