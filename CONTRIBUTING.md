# Contributing to Handwrite

Thanks for taking a look. Questions, bug reports, documentation fixes and code
contributions are all welcome.

The project focuses on handwriting in Obsidian on iPad, with particular care for
drawing responsiveness. Please keep changes small, simple and free of new runtime
dependencies.

## Ways to help

- **Report a bug.** Use the [bug report form](https://github.com/nour-am/obsidian-handwrite/issues/new/choose).
  For anything about lag or feel, include the output of **Handwrite: Show pencil
  input diagnostics** (draw a stroke first), your iPad model and iPadOS version.
- **Suggest a feature.** Use the feature request form. Check the
  [roadmap](https://github.com/nour-am/obsidian-handwrite/issues?q=is%3Aissue+label%3Aroadmap) first.
- **Improve the docs.** Corrections, clearer instructions and notes from testing
  on your device are useful too.
- **Send a pull request.** For anything bigger than a small fix, open an issue
  first so we can agree on the approach.

## Setup

You need Node.js 22 or later.

```bash
npm install
npm run build
```

| Command | What it does |
| --- | --- |
| `npm run build` | Type-check, then build the plugin into `dist/handwrite/` and the test page scripts into `test/` |
| `npm run dev` | Watch build. Rerun `npm run build` after changing `renderer.ts`, `model.ts` or `worker.ts`, because the worker code embedded in `main.js` is not rebuilt in watch mode |
| `npm run deploy -- "/path/to/vault"` | Build, then copy the plugin into a vault (or set `OBSIDIAN_VAULT`) |
| `npm run media` | Rebuild the README GIFs in `docs/images/`. Needs Google Chrome, Obsidian and ffmpeg. The Obsidian GIFs run a separate Obsidian instance with a throwaway vault and settings folder, so your own vaults are not touched |
| `npm run serve` | Build, then serve the test pages over HTTPS on your network and print a link to open on the iPad |

## How the code is organised

```
pointer events ─► engine.ts ──(method calls)──► renderer.ts ─► canvas tiles + overlay
                   │  owns strokes, undo,           runs in a worker (or on the page)
                   │  smoothing, eraser
                   └► surface.ts  DOM, scrolling, which tiles exist
```

| File | Role |
| --- | --- |
| `src/model.ts` | Stroke data, `drawSegments` (the one function that turns points into ink), hit testing, file format |
| `src/stabilizer.ts` | Smoothing filter for raw pencil positions |
| `src/engine.ts` | Pointer and touch input, pressure, tools, eraser, lasso, undo and redo. Owns the strokes |
| `src/lasso.ts` | Lasso geometry: which strokes a loop catches, moved and recoloured copies |
| `src/pinch.ts` | Two-finger pinch to zoom |
| `src/surface.ts` | Scroll container, zoom, page or infinite canvas, canvas tiles. Creates the renderer |
| `src/renderer.ts` | All canvas drawing. No DOM access, so it runs in a worker unchanged |
| `src/worker.ts` | Worker entry: forwards each message to the renderer |
| `src/pad.ts` | Engine plus toolbar, menus and zoom control. No Obsidian imports; the test page uses it directly |
| `src/export.ts` | Renders a note's ink to PNG-ready canvases for "Export to Markdown" |
| `src/main.ts` | The Obsidian plugin: file view, embeds (preview and in-place editing), export, commands, settings |

Keep Obsidian imports out of every file except `main.ts`, so the test page keeps working.

Things that are easy to get wrong:

- **Page units.** Stroke geometry is in page units. The page is always 1000
  units wide and scaled to the view.
- **Two copies of the strokes.** The engine's copy is the real one. The
  renderer keeps a mirror, updated only through `load`, `insert`, `remove`,
  `begin`, `points` and `end`. Anything that changes strokes must update both.
- **Renderer calls are one-way.** In worker mode every renderer call becomes a
  `postMessage`. Renderer methods return nothing and take only
  structured-cloneable arguments.
- **Live ink and repaints must match pixel for pixel.** Both go through
  `drawSegments`. If they differ, the page visibly jumps when a tile repaints.
- **Pencil and highlighter strokes are drawn whole.** They are translucent, so
  drawing them a segment at a time would show dark beads where segments
  overlap. While live, the whole stroke is redrawn as one path (`drawFlat`) on
  the overlay on every event, and goes onto the tiles when the pencil lifts.
- **Zoom and tiles.** Zoom (0.5 to 4) changes the scale only; geometry stays in
  page units. Tiles form a grid of rows and columns, and no column is wider
  than the viewport, so a tile that changes during a stroke stays small at any zoom.
- **The canvas origin.** On an infinite canvas, ink can sit at negative page
  coordinates, so page (0, 0) is not the corner of the scroll area. `surface.ts`
  moves the origin in half-view steps and shifts the tile box and the scroll
  position together, so nothing moves on screen and no tile is repainted.
- **Pinch lives in `pinch.ts`.** While the fingers move, the page is only
  scaled with CSS; the real zoom, which repaints tiles, happens once when they lift.
- **The third number per point is a width factor**, fixed when the stroke is
  drawn, so changing the pressure setting never changes saved notes.
- **No `innerHTML`.** Obsidian's plugin review rejects it. Build elements with DOM calls.
- **A damaged file opens read-only.** `deserialize` throws on purpose, and the
  view refuses to save, so a corrupt note is never overwritten with an empty one.

## Rules for the drawing path

Anything that runs while the pencil is down must follow these, or latency gets worse:

- Hand samples to the renderer inside the pointer event handler. Never defer to
  `requestAnimationFrame` or a timer.
- Use every coalesced sample.
- Draw only the new segments. Never clear or repaint a tile in the middle of a stroke.
- No layout reads (`getBoundingClientRect`, `scrollTop`, `clientWidth`) and no DOM changes.

## Why the code looks the way it does (WebKit on iPad)

These facts come from WebKit's source and from testing on devices. Please don't
"simplify" code that exists because of them without testing on an iPad.

1. **Pages present at about 60 fps, even on a 120 Hz iPad.** A web view can't change that.
2. **A canvas owned by a worker bypasses that limit.** WebKit sends its frames
   straight to the compositor. That's why rendering lives in a worker, and why
   the renderer draws when a message arrives rather than on `requestAnimationFrame`.
3. **Each worker frame copies the whole canvas**, so canvases that change during
   a stroke are kept small (256 px tiles).
4. **Worker canvases can go blank on iOS 18.0** (related to WebKit bug 272322).
   `surface.ts` has two workarounds; `test/wipe.html` reproduces the bug.
5. **Pencil positions arrive snapped to whole pixels.** `stabilizer.ts` and the
   control-point spacing in the engine exist to turn that into smooth curves.
6. **`getCoalescedEvents()` needs a secure context (HTTPS).** Both it and
   `getPredictedEvents()` exist from iPadOS 18.2 and are feature-detected.
7. **Pencil versus finger.** The scroller uses `touch-action: pan-x pan-y` so fingers
   scroll natively in both directions. Pencil and palm touches are cancelled in `touchstart` and `touchmove`.

If you change the smoothing filter, measure it again: more smoothing always
costs accuracy on small letters and sharp corners.

## Testing

There is no automated test suite. Use the pages in `test/`, served by
`npm run serve` (HTTPS, for an iPad) or any static server from the project root.

| Page | Use |
| --- | --- |
| `test/harness.html` | The real engine without Obsidian, with switches and a live readout (page fps, samples/s, position steps). Flags: `?worker=0`, `?predict=0`, `?finger=1`, `?dark=1`, `?bg=grid` (any paper name) |
| `test/wipe.html` | Six worker-painted boxes that must stay coloured |
| `test/plugin-stub.html` | Loads the built `main.js` against a stand-in Obsidian API. Run `await runPluginTest()` in the console |
| `test/demo.html` | Writes the sample notes used for the README GIFs (`test/demo-ink.js` simulates the pencil). `?auto=1&dark=1&bg=grid`, or `?scene=pressure&cursor=1` (scenes: `pressure`, `erase`, `themes`, `pens`, `lasso`, `canvas`). `node scripts/record-gifs.mjs pens lasso` records only the GIFs named |

Tips:

- **Pixel comparisons need page mode** (`?worker=0`), because worker canvases
  can't be read back. Dispatch synthetic `PointerEvent`s with `pointerType: "pen"`
  on `.handwrite-scroller`, then compare canvas pixels before and after
  `pad.load(pad.data())`, undo and redo. They must match exactly.
- **Chrome changes antialiasing** after a few `getImageData` calls. Call it four
  times before taking the first snapshot.
- **Synthetic events share one timestamp**, so the stabilizer assumes 240 Hz.
  Space simulated points accordingly.
- **Only a real iPad with Apple Pencil can judge feel and 120 fps.** Say in your
  pull request what you tested on.

## File format

```json
{ "version": 3, "bg": "grid", "canvas": "infinite",
  "strokes": [ { "c": "#1971c2", "s": 2.6, "p": [x, y, width, ...] },
               { "c": "#ffd43b", "s": 15.6, "t": "marker", "p": [...] } ] }
```

The page is 1000 units wide. `x` and `y` are tenths of a unit (negative on an
infinite canvas left of or above the page). `width` is the line-width factor
times 100 (100 is the stroke's nominal width `s`). An empty `c` means the
theme's text colour.

Optional fields, left out when not needed:

- `bg`: the note's own paper (`plain`, `ruled`, `narrow`, `margin`, `grid`, `dots`).
  Without it the note follows the **Default paper** setting.
- `canvas`: `page` or `infinite`. Without it the note follows **Default canvas**.
- `t`: the stroke's kind, `pencil` or `marker` (highlighter), both translucent
  and even in width. Without it the stroke is ordinary ink (fountain pen,
  ballpoint and brush differ only in their width factors).

Version 1 and 2 files still open; version 1 is converted when opened.

## Pull requests

- Keep each pull request to one change.
- Run `npm run build` and make sure it passes.
- Update `README.md` when behaviour changes.
- Describe how you tested, and on which device.

## Releasing (maintainers)

1. Bump `version` in `manifest.json` and `package.json`, and add it to `versions.json`.
2. Commit, then push a tag with exactly that version, with no `v` prefix (for example `0.2.0`).
3. The release workflow builds the plugin, attests the three files (build
   provenance, which the community directory's review checks) and creates a
   draft release with `main.js`, `manifest.json` and `styles.css`. Add notes
   and publish it.
4. On [community.obsidian.md](https://community.obsidian.md), select the plugin
   and check for new releases so the directory reviews and picks up the version.

By contributing, you agree that your contributions are licensed under the MIT License.
