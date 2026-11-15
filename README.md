# Handwrite

Handwrite is an open-source plugin for handwritten notes in Obsidian, built for
iPad and Apple Pencil.

The focus is the handwriting experience: smooth ink at up to 120 fps on
supported iPads, with minimal pen lag. The aim is for writing to feel as
immediate as Apple Notes, with your notes kept in Obsidian.

Notes are saved as `.handwrite` files in your vault. You can organise them in
folders, open them in tabs, and embed them in Markdown notes with
`![[Lecture.handwrite]]`. They sync using whatever you already use for your vault.

The plugin works offline and doesn't use an account or collect telemetry.

<p align="center">
  <img src="./docs/images/obsidian-edit.gif" width="100%" alt="Obsidian on iPad: a Markdown lecture note with a handwritten page embedded in it. Tapping the page opens it, Apple Pencil adds a force diagram, and going back shows the note updated" />
</p>

## What it does

- Write with Apple Pencil and scroll with a finger, with palm rejection.
- Adjust pressure sensitivity and smoothing to suit your handwriting.
- Choose from five pen colours and three line widths. Erase whole strokes, undo and redo.
- Use plain, ruled, grid or dotted paper.
- Follow Obsidian's light or dark theme, including the default ink colour.
- Embed a handwritten page in a Markdown note. Tap the preview to open it for editing.

The rendering approach and iPad-specific details are documented in
[CONTRIBUTING.md](./CONTRIBUTING.md#why-the-code-looks-the-way-it-does-webkit-on-ipad).

## Examples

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
| Draw in a background worker | Can improve drawing responsiveness on iPad. Turn it off if ink disappears; applies to notes opened afterwards |
| Stroke prediction | Draws slightly ahead of the pencil to reduce visible lag. Turn it off if stroke ends look wobbly |
| Draw with finger | Lets a finger draw too. Two fingers scroll |

Handwrite is built for iPad with Apple Pencil. It also loads on desktop and on
phones, where you can view notes and draw with a mouse, or with a finger once
**Draw with finger** is on.

If drawing feels slow or behaves unexpectedly, draw a stroke, then run
**Handwrite: Show pencil input diagnostics**. Include the result and your device
details in a [bug report](https://github.com/NoureldinAmer/obsidian-handwrite/issues/new/choose).

## Roadmap

Planned work is tracked in [issues labelled `roadmap`](https://github.com/NoureldinAmer/obsidian-handwrite/issues?q=is%3Aissue+label%3Aroadmap):

- Deeper Markdown integration: edit handwriting inside a note, export to Markdown
- Page templates
- More pens, pencils and erasers
- Straightening crooked lines of handwriting
- Pixel eraser

You can suggest other ideas through a [feature request](https://github.com/NoureldinAmer/obsidian-handwrite/issues/new/choose).

## Contributing

Questions, bug reports, ideas, documentation fixes and pull requests are welcome.
You don't need to write code to contribute: describing a problem or sharing how
it behaves on your device is useful too.

[CONTRIBUTING.md](./CONTRIBUTING.md) covers setup, how the code is organised, and
how to test drawing changes without Obsidian.

## License

[MIT](./LICENSE). You're welcome to use, change and share the code under that license.
