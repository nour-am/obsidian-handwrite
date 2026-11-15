<p align="center">
  <img src="./docs/images/icon.svg" width="80" height="80" alt="Handwrite logo" />
</p>

<h1 align="center">Handwrite</h1>

<p align="center">Apple Pencil handwriting for Obsidian that feels native on iPad.</p>

<p align="center">
  <a href="#install"><strong>Install</strong></a> ·
  <a href="#features">Features</a> ·
  <a href="https://github.com/NoureldinAmer/obsidian-handwrite/issues?q=is%3Aissue+is%3Aopen+label%3Aroadmap">Roadmap</a> ·
  <a href="https://github.com/NoureldinAmer/obsidian-handwrite/issues/new/choose">Report a bug</a> ·
  <a href="./CONTRIBUTING.md">Contribute</a>
</p>

<p align="center">
  <a href="https://github.com/NoureldinAmer/obsidian-handwrite/releases/latest"><img src="https://img.shields.io/github/v/release/NoureldinAmer/obsidian-handwrite?style=flat-square&label=release" alt="Latest release" /></a>
  <a href="https://github.com/NoureldinAmer/obsidian-handwrite/releases"><img src="https://img.shields.io/github/downloads/NoureldinAmer/obsidian-handwrite/total?style=flat-square&label=downloads" alt="Downloads" /></a>
  <a href="./LICENSE"><img src="https://img.shields.io/github/license/NoureldinAmer/obsidian-handwrite?style=flat-square" alt="MIT license" /></a>
</p>

<p align="center">
  <img src="./docs/images/obsidian-edit.gif" width="100%" alt="Obsidian on iPad: a Markdown lecture note with a handwritten page embedded in it. Tapping the page opens it, Apple Pencil adds a force diagram, and going back shows the note updated" />
</p>

Handwrite turns your iPad and Apple Pencil into a notebook inside your Obsidian
vault. Handwritten pages are notes like any other: they sit in your folders, open
in tabs, and embed in your Markdown notes. It has one goal: ink that keeps up
with the pencil, the way it does in Apple Notes or GoodNotes.

## Features

- **Up to 120 fps ink.** Web pages on iPad are normally held to 60 frames per second. Handwrite draws in a background worker, which isn't held to that limit, so ink can keep up with ProMotion displays.
- **Low latency.** Ink is drawn the moment the pencil moves, and stroke prediction hides the screen's own lag at the tip.
- **Pressure sensitive.** Press harder for a thicker line. You can tune it, or turn it off for an even line.
- **Smooth handwriting.** A stabilizer evens out the jitter in pencil input, so curves and small letters come out clean.
- **Palm rejection.** The pencil writes, your finger scrolls with native momentum, and a resting palm is ignored.
- **Light and dark mode.** Follows your Obsidian theme. The default ink switches between black and white to match.
- **Pens, colours and an eraser.** Five colours, three line widths, a stroke eraser, and undo and redo.
- **Page styles.** Plain, ruled, grid or dotted paper.
- **Part of your vault.** Handwritten notes open in Obsidian tabs, live in your folders and show up in search and links. Each is a small `.handwrite` file, so it syncs with Obsidian Sync, iCloud or Git like any other file.
- **Embed in Markdown.** Put `![[Lecture.handwrite]]` in any note to show the page inline. Tap it to keep writing; the preview updates when you come back.
- **Private and offline.** No account, no network access, no telemetry and no runtime dependencies.

## See it in action

<table>
  <tr>
    <td width="50%"><img src="./docs/images/obsidian-new.gif" alt="Obsidian on iPad in dark mode: the command palette creates a new handwritten note, and Apple Pencil writes a short list and a sketch" /><p align="center"><b>New note from the command palette</b></p></td>
    <td width="50%"><img src="./docs/images/pressure.gif" alt="Lines getting thicker as the pencil presses harder" /><p align="center"><b>Pressure sensitive</b></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/erase.gif" alt="The eraser removing a drawing, then undo bringing it back" /><p align="center"><b>Eraser, undo and redo</b></p></td>
    <td width="50%"><img src="./docs/images/themes.gif" alt="A note switching between light and dark mode and between ruled, grid, dotted and plain paper" /><p align="center"><b>Light and dark, four paper styles</b></p></td>
  </tr>
</table>

## Install

**From Obsidian** (once listed in the community directory)

1. Open **Settings → Community plugins** and turn off Restricted mode.
2. Select **Browse**, search for **Handwrite**, then select **Install** and **Enable**.

**With BRAT** (beta builds)

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Run **BRAT: Add a beta plugin** and enter `NoureldinAmer/obsidian-handwrite`.

**By hand**

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/NoureldinAmer/obsidian-handwrite/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/handwrite/`.
3. Reload Obsidian and enable **Handwrite** under **Settings → Community plugins**.

## Usage

- **New note:** tap the pencil icon in the ribbon, or run **Handwrite: New handwritten note**.
- **Inside a Markdown note:** run **Handwrite: Insert new handwritten note here**.
- **Write** with Apple Pencil. **Scroll** with one finger.
- **Toolbar:** pen, eraser, colours, widths, undo and redo.

| Setting | What it does |
| --- | --- |
| Page background | Plain, ruled, grid or dots |
| Smoothing | Evens out pencil jitter. Higher is smoother, lower keeps sharper corners |
| Pressure sensitivity | How much pressing harder thickens the line. 0 gives an even line |
| Draw in a background worker | Allows ink above 60 fps. Turn it off if ink ever disappears |
| Stroke prediction | Draws slightly ahead of the pencil to hide display lag |
| Draw with finger | Lets a finger draw too. Two fingers scroll |

Handwrite is built for iPad with Apple Pencil. It also loads on desktop and on
phones, where you can view notes and draw with a mouse, or with a finger once
**Draw with finger** is on.

**Something feels slow?** Draw a stroke, then run **Handwrite: Show pencil input
diagnostics** and paste the result into a [bug report](https://github.com/NoureldinAmer/obsidian-handwrite/issues/new/choose).

## Roadmap

Planned work is tracked in [issues labelled `roadmap`](https://github.com/NoureldinAmer/obsidian-handwrite/issues?q=is%3Aissue+label%3Aroadmap):

- Deeper Markdown integration: edit handwriting inside a note, export to Markdown
- Page templates
- More pens, pencils and erasers
- Straightening crooked lines of handwriting
- Pixel eraser

Have an idea? [Request a feature](https://github.com/NoureldinAmer/obsidian-handwrite/issues/new/choose).

## Contributing

Bug reports, ideas and pull requests are welcome. [CONTRIBUTING.md](./CONTRIBUTING.md)
covers the setup, how the code is organised, and how to test drawing changes
without Obsidian.

If Handwrite is useful to you, a star on GitHub helps other people find it.

## License

[MIT](./LICENSE)
