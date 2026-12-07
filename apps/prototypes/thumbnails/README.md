# Thumbnail compositor prototype

A Bun and Effect CLI for compositing still images from ordered layers. This experiment ships 20 designs across 16:9, 1:1, and 9:16. Five scenes also run through all three renderers, so their output and timings can be compared side by side.

[View the published gallery on idea.backpine.com](https://idea.backpine.com/files/323afe48-2447-42bd-96e1-08171ff652a8/content).

[View the 24-design layer revision gallery](https://idea.backpine.com/files/49a7be6f-4a30-4c50-8d1c-cf97ce459fbc/content).

## Open the editor

From the thumbnail prototype, run `bun run editor` and open [localhost:4387](http://127.0.0.1:4387/). Pick a bundled scene, or use **Open scene** to load a JSON file. For a scene with local images or fonts, choose its project folder to make those files available in the browser.

The React editor uses Effect Atom for the working document, selection, and undo/redo. Drag a layer on the canvas, use the arrow keys to nudge it, or edit its properties in the inspector. **Save PNG** downloads the visible composition at the scene’s full dimensions. Reloading returns to the starting example.

## Run it

Run `bun install` at the repository root. Then, from `apps/prototypes/thumbnails`:

```sh
bun run thumb --help
bun run thumb init my-thumbnail.json
bun run thumb check examples/quickstart.json
bun run thumb render examples/quickstart.json --out out/treeline.png
bun run thumb render examples/quickstart.json --engine browser-canvas --out out/treeline-browser.webp
bun run thumb render examples/quickstart.json --engine html --out out/treeline-html.jpg
```

`native-canvas` is the default. The two browser engines use `THUMB_CHROMIUM` if set, then `/usr/bin/google-chrome` if available, then Playwright's installed Chromium. To install the latter, run `bunx playwright-core install chromium`. PNG and WebP preserve alpha. JPEG composites against white.

## Work with layers

```sh
bun run thumb init cover.json --blank --width 1280 --height 720 --background '#eee6d7'
bun run thumb layer add image cover.json photo --src examples/assets/desert.webp
bun run thumb layer add text cover.json headline --text 'The long way' --x 70 --y 170 --size 140
bun run thumb layer add rect cover.json rule --x 76 --y 500 --width 140 --height 5 --fill '#e95746'
bun run thumb layer list cover.json
bun run thumb layer show cover.json headline --json
bun run thumb layer set cover.json headline rule --opacity 0.9
bun run thumb layer move cover.json headline --by 12,-8
bun run thumb layer order cover.json headline --above rule
bun run thumb view cover.json --only photo --only headline --scale 0.25 --out out/critique.webp
bun run thumb render cover.json --out out/cover.webp
```

`layer set` accepts several IDs for an update shared by compatible layers. `layer remove` also accepts several IDs. Use `layer apply cover.json --file edits.json` for different edits in one transaction. Pass `--file -` to read the batch from stdin. This batch changes type and composition together.

```json
[
  { "op": "setText", "id": "headline", "changes": { "size": 124, "text": "Take the long way" } },
  { "op": "move", "id": "photo", "to": { "x": 8, "y": 0 } }
]
```

Add `--dry-run` to a layer mutation to inspect the edits before saving. Layer transactions validate before replacing the scene and reject overlapping writes to that file. Batch asset paths are relative to the scene. The `--src` and `--font-file` flags accept paths relative to the shell and store them relative to the scene.

`view` writes a temporary PNG by default and prints its path. Both `view` and `render` accept repeatable `--only` and `--hide`, plus `--transparent` and `--scale`. These affect the current image only. Selection preserves the scene dimensions and stacking order. Use `--json` for structured results.

## Reproduce the layer revisions

```sh
bun examples/revision/run.ts draft
bun examples/revision/run.ts final
bun examples/revision/publish.ts
```

Open `out/revision/index.html` for the new gallery. Each design has a full-size final render, a draft, an isolated headline, an isolated subject layer, and a critique note. The runner invokes the CLI for every edit and image. The scene documents and edit records are in `out/revision/scenes` and `out/revision/proof`.


## Scene documents

[The quickstart](examples/quickstart.json) is a complete JSON scene with a photograph, an overlay gradient, rectangles, and a local font. Canvas sizes can be 1–4096 pixels on each axis.

| Part | Controls |
| --- | --- |
| Document | Version, width, height, optional background, local font aliases, ordered layers |
| Common layer fields | Stable ID, position in pixels, opacity, rotation in degrees, drop shadow, multiply/screen/overlay blending |
| Rectangle | Dimensions, corner radius, solid fill or a linear gradient with normalized endpoints and stops |
| Image | Local file, dimensions, cover/contain/stretch, normalized focal point, rounded crop, blur, grayscale, saturation |
| Text | Font alias or family, pixel size, explicit line breaks, leading, tracking, alignment, fill, stroke |

Layer order goes back to front. Box positions refer to the top left and rotations pivot around the center. Text positions refer to the top of the first line box and the specified horizontal alignment anchor. Image and font paths resolve relative to the scene file. Add a font file under a distinct alias for each face used in the layout.

## Reproduce the study

```sh
bun run study
bun examples/gallery.ts
```

Open `out/gallery/index.html` for the local gallery. The study writes PNG renders to `out/renders` and `out/compare`, editable JSON copies to `out/scenes`, and raw timings and pixel comparisons to `out/study.json`. The 12 source photographs and cutouts are generated artwork. The five bundled fonts include their SIL Open Font License files under [examples/fonts](examples/fonts).

## Findings

| Renderer | What it tested |
| --- | --- |
| Native Canvas | Bun with `@napi-rs/canvas` and Skia. Direct rendering and encoding without starting Chromium. |
| Browser Canvas | Chromium running the same drawing implementation as native Canvas, with the browser's own decoders, fonts, rasterizer and encoder. |
| HTML/CSS | Independent DOM elements, native CSS transforms, text, clipping and compositing, then a Chromium screenshot. The prototype uses absolute placement for the same scenes. |

Initial measurements on Linux x64, Bun 1.3.14 and Chrome 149. Times are the median of three warmed runs per scene and engine. They include opening a fresh page for browser engines, asset decode, drawing and PNG encoding. Browser startup and filesystem writes are excluded.

| Scene | Native Canvas | Browser Canvas | HTML/CSS |
| --- | ---: | ---: | ---: |
| Above the treeline | 268 ms | 197 ms | 420 ms |
| Stop buying gear | 108 ms | 186 ms | 236 ms |
| Render faster | 43 ms | 100 ms | 143 ms |
| Same shot, new mood | 277 ms | 241 ms | 432 ms |
| Three better cuts | 38 ms | 112 ms | 146 ms |

Native Canvas led on the cutout and graphics scenes. Browser Canvas led on the two photo-heavy scenes in this run. Across the five scenes, native Canvas differed from Browser Canvas on 0.35–0.67% of pixels and HTML/CSS on 0.18–1.14%. A pixel counted as different when any RGB channel differed by more than 16 out of 255. The metric covers the whole image, so small localized changes to text and shadows are easier to see in the paired crops at full size.

The next design pass can keep the layer document independent of any renderer and use Canvas as the baseline. Define acceptable differences for crop, type metrics and effects before promising parity across runtimes. Keep separate compositions for widescreen, square and vertical outputs so crop and line breaks can change with the frame. The HTML/CSS branch provides a comparison point if content-driven wrapping or layout becomes a template requirement.
