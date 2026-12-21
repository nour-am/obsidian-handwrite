# Handwrite

Apple Pencil handwriting for Obsidian on iPad.

Write at up to 120 fps in plain `.handwrite` files inside your vault. Open notes in their own tab, or embed them in Markdown with `![[Lecture.handwrite]]` and sketch right inside the page.

[Install from Obsidian Community Plugins](https://community.obsidian.md/plugins/handwrite) · [Latest release](https://github.com/nour-am/obsidian-handwrite/releases/latest) · [Report an issue](https://github.com/nour-am/obsidian-handwrite/issues)

<p align="center">
  <img src="./docs/images/obsidian-edit.gif" width="100%" alt="Tapping an embedded handwritten note inside an Obsidian Markdown file to highlight an equation and sketch a force diagram in place" />
</p>

## Highlights

- **Built for Apple Pencil:** up to 120 fps ink, low lag, pressure sensitivity, hover preview, and palm rejection.
- **Inline in Markdown:** embed `![[Lecture.handwrite]]` and tap to write without leaving your note.
- **Plain vault files:** saved locally as `.handwrite` files, offline with no runtime dependencies, synced however your vault syncs.
- **Five tools, eraser & lasso:** fountain pen, ballpoint, brush, pencil, and highlighter (each remembers its own colour and width), whole-stroke eraser, and lasso to move, recolour, or duplicate.
- **Page or infinite canvas:** six paper styles (plain, ruled, narrow, margin, grid, dots), 50–400% pinch zoom, and automatic light/dark theme matching.
- **Fits narrow panes:** floating toolbar collapses for Split View and embeds, docks top or bottom, and exports to PNG-backed Markdown.

<table>
  <tr>
    <td width="50%"><img src="./docs/images/ink.gif" alt="Fountain pen, ballpoint, brush, pencil and highlighter strokes with pressure sensitivity and hover preview" /><p align="center"><b>Five tools, pressure & hover</b></p></td>
    <td width="50%"><img src="./docs/images/lasso.gif" alt="Lasso-selecting a diagram to move and recolour it, then erasing a stroke and undoing" /><p align="center"><b>Lasso, stroke eraser & undo</b></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/canvas.gif" alt="Zooming out to 50% on an infinite grid canvas, adding new branches in open space, and resetting zoom" /><p align="center"><b>Infinite canvas & pinch zoom</b></p></td>
    <td width="50%"><img src="./docs/images/obsidian-split.png" alt="Obsidian on iPad in dark mode with a Markdown note on the left and a dotted dark-mode Handwrite note with its compact toolbar on the right" /><p align="center"><b>Dark mode, paper styles & Split View</b></p></td>
  </tr>
</table>

## Install

1. In Obsidian, open **Settings → Community plugins → Browse**.
2. Search for **Handwrite**, then select **Install** and **Enable**.

Or open [Handwrite in the Obsidian plugin directory](https://community.obsidian.md/plugins/handwrite).

<details>
<summary>Other install options (BRAT or manual)</summary>

**BRAT (beta builds)**
1. Install [BRAT](https://github.com/TfTHacker/obsidian42-brat).
2. Run **BRAT: Add a beta plugin** and enter `nour-am/obsidian-handwrite`.

**Manual**
1. Download `main.js`, `manifest.json`, and `styles.css` from the [latest release](https://github.com/nour-am/obsidian-handwrite/releases/latest).
2. Copy them into `<your vault>/.obsidian/plugins/handwrite/`.
3. Reload Obsidian and enable **Handwrite** under **Settings → Community plugins**.

</details>

## Usage

- **New or embedded note:** tap the pen icon in the ribbon, run **Handwrite: New handwritten note**, or run **Handwrite: Insert new handwritten note here** inside a Markdown file.
- **Gestures:** write with Apple Pencil, scroll with one finger, pinch with two fingers to zoom (tap the zoom percentage to return to 100%).
- **Tool menus:** tap an already selected tool for pen styles, eraser sizes ("Erase highlighter only"), or lasso actions (Duplicate / Delete).
- **Previous tool:** tap the swap arrows beside the lasso, or double-tap the paper with one finger (when **Draw with finger** is off).
- **Apple Pencil Pro squeeze:** create an Apple Shortcut with **Open URLs** set to `obsidian://handwrite-previous-tool`, then pick it in iPad **Settings → Apple Pencil → Squeeze → Shortcut** ([Obsidian doesn't expose Pencil squeeze directly to plugins](https://forum.obsidian.md/t/expose-apple-pencil-double-tap-native-pencil-interactions-to-mobile-plugins/118705)).
- **Export:** run **Handwrite: Export to Markdown** (or choose it from the file menu) to save cropped PNGs alongside a Markdown file. Handwriting is not converted to text.

<details>
<summary>Settings</summary>

| Setting | What it does |
| --- | --- |
| Default paper | Paper template for new notes (can be changed per note from the toolbar) |
| Default canvas | Downward page or infinite canvas (can be changed per note from the toolbar) |
| Smoothing | Evens out pencil jitter; lower keeps sharper corners |
| Pressure sensitivity | How much pressure thickens the line (`0` = even width) |
| Draw in a background worker | Keeps drawing responsive on iPad; turn off if ink disappears |
| Stroke prediction | Draws ahead of the tip to reduce visible lag |
| Draw with finger | Lets one finger draw (two fingers scroll) |
| Finger double-tap | Switch to previous tool (default), toggle pen and eraser, or turn off |
| Tap an embedded note to | Edit in place (default) or open in a new tab |
| Tell me about updates | Optional daily check against GitHub Releases (**Handwrite: Check for updates** runs anytime) |

</details>

<details>
<summary>Privacy, devices & troubleshooting</summary>

- **Privacy:** works offline with no account or telemetry. The only network call is an optional daily check against GitHub Releases for update notices (turn off **Tell me about updates** in settings).
- **Devices:** built for iPad and Apple Pencil. Also opens on desktop and phones (mouse, or finger with **Draw with finger** on).
- **Diagnostics:** if drawing feels slow or off, draw a stroke and run **Handwrite: Show pencil input diagnostics**, then paste the output into a [bug report](https://github.com/nour-am/obsidian-handwrite/issues/new/choose).

</details>

---

**Roadmap:** line straightening and a pixel eraser are tracked in [`roadmap` issues](https://github.com/nour-am/obsidian-handwrite/issues?q=is%3Aissue+label%3Aroadmap).
**Contributing & license:** [CONTRIBUTING.md](./CONTRIBUTING.md) · [MIT](./LICENSE).
