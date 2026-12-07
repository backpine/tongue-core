# WebGL video experiment

[Watch the films and shot studies in Tongue](https://tongue.dev/workspaces/qmrj86gzp5f6/folders/4savqjtgmepr).

[Matrix Support optical turntable](bottle/README.md) documents the photo-matched bottle rebuild and ray-traced 10-second shot.

[White Oak Pantry](pantry/README.md) documents a dimensioned cabinet, working doors and drawers, and the concept-to-film process.

The authoring files describe a film in shots. TypeScript prepares the source assets separately, then Chromium evaluates each shot at a specified frame and Bun writes the result. The experiment has seven scored films and forty standalone studies. The Matrix Support bottle appears in both widescreen and portrait edits.

## Author a shot

This is the same vocabulary used in the [Matrix Support film](examples/matrix.tsx), [watch, chair and coupe films](examples/objects.tsx), [glass films](examples/light.tsx), and [portrait film](examples/vertical.tsx).

```tsx
import { Camera, Model, Part, Shot, Text } from "../src/markup.ts";
import { orbit, path, reveal } from "../src/motion.ts";
import { shot } from "../src/plan.ts";
import { bottle, Pearl } from "./rigs.tsx";

export const uncapping = shot(
  <Shot id="uncapping" seconds={2.4} dissolve={0.2}>
    <Pearl />
    <Camera
      at={orbit({ from: 28, to: 5, radius: [3.8, 3.2], height: [1.7, 2.1] })}
      target={[0, 1.4, 0]}
      aperture={0.026}
      shutter={0.55}
    />
    <Model asset={bottle} size={1.86}>
      <Part
        names={["Ribbed collar", "Rubber bulb"]}
        pivot={[0, 1.43, 0]}
        position={path([0, [0, 0, 0]], [1.8, [0.14, 0.65, 0]])}
        rotation={path([0, [0, 0, 0]], [1.8, [0, -210, -12]])}
      />
    </Model>
    <Text title="Amber glass" x={0.08} y={0.74} size={0.09} color="#392515" opacity={reveal()} />
  </Shot>,
);
```

Add the shot to a program in [the catalogue](examples/catalogue.tsx). A program defines its output dimensions and score, then the planner checks shot IDs, durations, the single camera and look, and any overlap. The catalogue turns each shot into an individual study as well.

- `keys` animates a scalar, `path` animates a three-vector, and `orbit` and `pan` describe camera moves. Key times are in seconds from the start of the shot. Procedural callbacks receive that same clock and normalized progress.
- `Model` fits the prepared scene to a size in scene units. `Part` attaches named glTF nodes to a joint so they can move together, and `omit` removes named nodes before the model is fitted. Read the model’s preparation report for names and embedded animation clips.
- Reuse ordinary TSX components for lighting rigs, prop assemblies, and typography. The examples use these for the dropper, the candle flame, the runway lights, and the chair’s wooden backdrop. A renderer primitive belongs in `src/markup.ts` and its implementation belongs in `src/stage.ts`.
- The lens shifts the viewpoint across a finite aperture and samples the shutter interval. Use multiple samples to see depth of field and motion blur. The renderer accumulates those samples in linear light and draws titles at output resolution.

## Prepare assets and render

Run these commands from `experiments/webgl-video` with Bun and Chrome or Chromium installed.

```sh
bun install --frozen-lockfile
bun run assets
bun run assets import ./path/to/scene.gltf my-scene
bun run check
bun test
bun run video list
bun run video frame matrix-thread-and-glass 44 --max-edge 1280 --samples 16
bun run video render matrix-film --max-edge 1920 --samples 6 --gl vulkan
bun run video batch studies --max-edge 720 --samples 1 --missing
bun run verify:media
```

The import command accepts local GLB or glTF and its relative buffers and textures. Use `model("my-scene")` in TSX after importing it. The bundled assets are fetched from pinned sources, with a known digest for the original bottle. Preparation writes a compressed GLB and a report with source and output digests, node names, materials, animation clips, and extensions under `assets/cache/`. It preserves the name and transform conventions used by the shot code.

The browser renders the stages in WebGL 2, with HDR environment lighting, physically based material extensions, contact shadows, planar reflections, and exposure and bloom in the finishing pass. The ripples are timed geometry. H.264 frames go through WebCodecs and the TypeScript score goes through native AAC or the bundled WASM AAC encoder. The Bun process writes PNG snapshots and seekable MP4s to `out/` along with timings and encoder metadata. There is no native encoder subprocess in the render path.

By default the host uses its available Chromium WebGL backend. The Radeon on this machine uses `--gl vulkan`; `--gl software` selects SwiftShader. Set `TONGUE_EXPERIMENT_CHROME` to use a specific executable. Browser contexts are recycled after feature films and an interrupted context is retried once. The normal review loop is a single frame with extra samples, a short motion study, then a full film with a higher resolution and sample count. The current MP4 muxer buffers one complete export in memory, which suits these short cuts.

```sh
bun run publish --workspace qmrj86gzp5f6 --folder 4savqjtgmepr
```

The publisher verifies frame counts, aspect ratio, frame rate, and audio before uploading. It resumes interrupted asset uploads, skips ready copies with the same filename, and writes a manifest of confirmed Tongue assets. Use a new film ID for a new published revision.

## What the experiment found

- A clocked shot can be evaluated as a still, one video, or a section in a longer edit with the same markup. Baked assets and named parts are the handoff between asset processing and cinematography. The immutable timeline can run in Bun without Chromium. A worker can serve the rendered results or hand off a render request to a browser host.
- Mesh compression reduced the original bottle from 6.37 MB to 3.67 MB and the coupé from 5.42 MB to 2.83 MB. The texture-heavy glass candle holder changed from 2.71 MB to 2.64 MB. The reports make it possible to see where geometry compression helps and where the material textures dominate.
- On this machine, the Radeon finished 720-pixel studies with one sample in roughly one to three seconds each. The two first 1080p films rendered with six samples in 33 and 41 seconds. The same 640-pixel Matrix opening ran in 42 seconds on SwiftShader. The resolution, aperture, reflection, and shutter choices belong in each render’s quality and timing budget.

## Source assets

| Asset | Credit and terms |
| --- | --- |
| [Matrix Support bottle](https://idea.backpine.com/files/6fc2a12e-f806-4c15-869a-01f2c4c97e7d/content) | Backpine project model made from product photography |
| [Chronograph Watch](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ChronographWatch/README.md) | graphiccompressor and Khronos contributors, CC BY 4.0 |
| [Sheen Chair](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/SheenChair/README.md) | Wayfair and Eric Chadwick, CC0 |
| [Toy Car](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/ToyCar/README.md) | Guido Odendahl and Eric Chadwick, CC0 |
| [Iridescence Lamp](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/IridescenceLamp/README.md) | Wayfair and Eric Chadwick, CC BY 4.0 |
| [Glass Hurricane Candle Holder](https://github.com/KhronosGroup/glTF-Sample-Assets/blob/e124e8d8d7330a5372bc2b4d00d39a4a9d7997ea/Models/GlassHurricaneCandleHolder/README.md) | Wayfair and Eric Chadwick, CC BY 4.0 |

The source pages list additional credits and trademark terms. Model changes in this experiment include compression, fit, and shot-specific posing or omission of parts. The lighting environments are [Studio Small 09](https://polyhaven.com/a/studio_small_09), [Kiara 1 Dawn](https://polyhaven.com/a/kiara_1_dawn), and [Artist Workshop](https://polyhaven.com/a/artist_workshop) from Poly Haven under CC0. The three bundled fonts carry their SIL Open Font Licenses in `assets/fonts/`.
