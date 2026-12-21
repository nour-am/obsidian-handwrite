# Handwrite

Handwrite is an open-source plugin for handwritten notes in Obsidian, built for
iPad and Apple Pencil.

The focus is the handwriting experience: smooth ink at up to 120 fps on
supported iPads, with minimal pen lag. The aim is for writing to feel as
immediate as Apple Notes, with your notes kept in Obsidian.

Notes are saved as `.handwrite` files in your vault. You can organise them in
folders, open them in tabs, embed them in Markdown notes with
`![[Lecture.handwrite]]` and write in them right there. They sync using whatever
you already use for your vault.

The plugin works offline and doesn't use an account or collect telemetry. Its
only network use is asking GitHub, once a day at most, whether a newer version
has been released, and showing that release's notes and pictures if so. You
can turn that off in the settings.

<p align="center">
  <img src="./docs/images/obsidian-edit.gif" width="100%" alt="Obsidian on iPad: a Markdown lecture note with a handwritten page embedded in it. Tapping the page turns it into a drawing pad right inside the note, with Open and Done buttons above it. Apple Pencil adds a force diagram, and tapping Done shows the updated page in the note" />
</p>

## What it does

- Write with Apple Pencil and scroll with a finger, with palm rejection.
- Preview the pen or eraser by hovering on supported iPads. Switch back to
  the previous tool by tapping the toolbar or double-tapping with one finger.
- Adjust pressure sensitivity and smoothing to suit your handwriting.
- Write with a fountain pen, ballpoint, brush, pencil or highlighter, in six
  colours and three widths. Each tool remembers its own colour and width.
- Erase whole strokes in three eraser sizes, or only highlighter. Undo and redo.
- Select strokes with the lasso to move, recolour, duplicate or delete them.
- Zoom from 50% to 400% with a two-finger pinch.
- Choose plain, ruled, narrow ruled, ruled with margin, grid or dotted paper,
  and a page that grows downward or an infinite canvas that grows in every direction.
- Follow Obsidian's light or dark theme, including the default ink colour.
- Embed a handwritten note in a Markdown note and write in it in place.
- Export a note to Markdown as images. The handwriting is not converted to text.
- Tell you when a new version is out, with what changed and a button to update.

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
    <td width="50%"><img src="./docs/images/themes.gif" alt="A note switching between light and dark mode and between ruled, narrow ruled, ruled with margin, grid, dotted and plain paper" /><p align="center"><b>Light and dark, six paper styles</b></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/pens.gif" alt="A line written with each drawing tool in turn, picked from the pen button's menu: pen, ballpoint, brush and pencil, then a yellow highlighter stroke over the word bold" /><p align="center"><b>Four pens and a highlighter</b></p></td>
    <td width="50%"><img src="./docs/images/lasso.gif" alt="A sketch of a boat is circled with the lasso, dragged to the right, then turned blue and then red by tapping colours" /><p align="center"><b>Lasso to move and recolour</b></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/canvas.gif" alt="A grid page is switched to an infinite canvas from the paper menu. After writing Project ideas, the view zooms out to 50% and arrows with words are drawn out in every direction, including above and left of the first page. Tapping the zoom percentage goes back to 100%" /><p align="center"><b>Infinite canvas and zoom</b></p></td>
    <td width="50%"><img src="./docs/images/toolbar.gif" alt="The toolbar re-arranges itself as the note's pane narrows: the pens share one button, widths and colours move into an Ink and width menu, undo and redo move above, and finally only the current pen shows. Back at full width it docks at the top, then at the bottom again" /><p align="center"><b>A toolbar that fits the pane</b></p></td>
  </tr>
  <tr>
    <td width="50%"><img src="./docs/images/hover.gif" alt="A hovering Apple Pencil shows a red dot the size of the pen's line before it writes, a translucent yellow disc for the highlighter and a ring for the eraser's reach. The previous-tool button switches between highlighter and eraser" /><p align="center"><b>Hover preview and previous tool</b></p></td>
    <td width="50%"></td>
  </tr>
</table>

## Install

**From Obsidian** (once listed in the community directory)

1. Open **Settings → Community plugins** and turn off Restricted mode.
2. Select **Browse**, search for **Handwrite**, then select **Install** and **Enable**.

**With BRAT** (beta builds)

1. Install the [BRAT](https://github.com/TfTHacker/obsidian42-brat) plugin.
2. Run **BRAT: Add a beta plugin** and enter `nour-am/obsidian-handwrite`.

**By hand**

1. Download `main.js`, `manifest.json` and `styles.css` from the [latest release](https://github.com/nour-am/obsidian-handwrite/releases/latest).
2. Put them in `<your vault>/.obsidian/plugins/handwrite/`.
3. Reload Obsidian and enable **Handwrite** under **Settings → Community plugins**.

## Usage

- **New note:** tap the pen-nib icon in the ribbon, or run **Handwrite: New handwritten note**.
- **Inside a Markdown note:** run **Handwrite: Insert new handwritten note here**.
- **Write** with Apple Pencil. **Scroll** with one finger. **Zoom** with two
  fingers, with Ctrl or Cmd and the mouse wheel on desktop, or with the zoom
  control in the corner (tap the percentage to go back to 100%). Zoom is not saved in the note.
- **Switch tools** by tapping the two arrows beside the lasso, or double-tap
  the paper with one finger when **Draw with finger** is off. The first switch
  goes to the eraser. After you select another tool, the switch goes back and
  forth between the two most recent tools. Pencil-tip taps always leave marks
  when a drawing tool is selected.
- **Toolbar:** three floating groups: undo and redo; the five drawing tools,
  eraser, lasso, widths and colours; and paper. Tap a tool that is already
  selected to see its options (a small arrow on the selected tool marks
  this): a pen lists the drawing tools with a sample of
  each one's ink, the eraser its sizes and "Erase highlighter only", and the
  lasso, with strokes selected, Duplicate and Delete. With strokes selected,
  drag them to move them or tap a colour to recolour them.
- **Narrow panes:** in Split View or an embedded note the toolbar keeps to one
  row. Widths and colours move into the **Ink and width** button, and the
  fountain pen, ballpoint and brush share one button.
- **Move the toolbar** to the top or bottom of the note with the last button,
  so it stays clear of where you are writing.
- **Paper menu:** gives the open note its own paper, and switches it between
  **Page** and **Infinite canvas**. Both are saved in the note.
- **Embedded notes:** tap one inside a Markdown note to write in it there.
  **Done** goes back to the preview, **Open** opens the note in its own tab.
- **Export:** run **Handwrite: Export to Markdown**, or choose **Export to
  Markdown** from a note's file menu. This saves the ink as PNG images (in your
  attachment folder) and a Markdown file beside the note that shows them and
  links back to it. Handwriting is not recognised as text.

### Apple Pencil gestures

On iPads with Pencil hover, hold the tip just above the paper to preview the
ink colour and width or the eraser's reach.

Obsidian [doesn't pass barrel double-taps or squeezes to plugins](https://forum.obsidian.md/t/expose-apple-pencil-double-tap-native-pencil-interactions-to-mobile-plugins/118705).
For **Apple Pencil Pro**, you can use [a squeeze shortcut](https://support.apple.com/guide/shortcuts/apdbe445a3a2/ios)
to switch tools in the active note or the last pad you edited in the active Markdown note.

1. In Shortcuts, create a shortcut with an **Open URLs** action that opens
   `obsidian://handwrite-previous-tool`.
2. In iPad **Settings → Apple Pencil → Squeeze → Shortcut**, select it.

This iPad setting applies across apps and can open Obsidian from another app.
You can also assign a hotkey to **Handwrite: Switch to previous tool**.

### Settings

| Setting | What it does |
| --- | --- |
| Default paper | What a new note starts with. Any note can be given its own paper from the toolbar |
| Default canvas | A page grows downward; an infinite canvas grows in every direction. Any note can choose its own from the toolbar |
| Smoothing | Evens out pencil jitter. Higher is smoother, lower keeps sharper corners |
| Pressure sensitivity | How much pressing harder thickens the line. 0 gives an even line |
| Draw in a background worker | Can improve drawing responsiveness on iPad. Turn it off if ink disappears; applies to notes opened afterwards |
| Stroke prediction | Draws slightly ahead of the pencil to reduce visible lag. Turn it off if stroke ends look wobbly |
| Draw with finger | Lets a finger draw too. Two fingers scroll |
| Finger double-tap | Switch to the previous tool (default), toggle pen and eraser, or turn the gesture off. Requires **Draw with finger** to be off |
| Tap an embedded note to | Edit it in place (the default), or open it in its own tab |
| Tell me about updates | On by default. Once a day at most, asks GitHub whether a newer Handwrite has been released and shows what changed. Nothing about you or your notes is sent. **Handwrite: Check for updates** asks at any time |

Handwrite is built for iPad with Apple Pencil. It also loads on desktop and on
phones, where you can view notes and draw with a mouse, or with a finger once
**Draw with finger** is on.

If drawing feels slow or behaves unexpectedly, draw a stroke, then run
**Handwrite: Show pencil input diagnostics**. Include the result and your device
details in a [bug report](https://github.com/nour-am/obsidian-handwrite/issues/new/choose).

## Roadmap

Planned work is tracked in [issues labelled `roadmap`](https://github.com/nour-am/obsidian-handwrite/issues?q=is%3Aissue+label%3Aroadmap):

- Straightening crooked lines of handwriting
- Pixel eraser

You can suggest other ideas through a [feature request](https://github.com/nour-am/obsidian-handwrite/issues/new/choose).

## Contributing

Questions, bug reports, ideas, documentation fixes and pull requests are welcome.
You don't need to write code to contribute: describing a problem or sharing how
it behaves on your device is useful too.

[CONTRIBUTING.md](./CONTRIBUTING.md) covers setup, how the code is organised, and
how to test drawing changes without Obsidian.

## License

[MIT](./LICENSE). You're welcome to use, change and share the code under that license.
