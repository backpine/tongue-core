# @tongue-core/engine

Frame → pixels. Given a planned film (`planFilm` from `@tongue-core/film`) and its loaded assets, it
composes the tracks at a frame, evaluates each clip's scene at its local time, lays it out, paints
a display list and rasterizes it with the embedded WebAssembly raster. Plain TypeScript with no
dependencies besides `@tongue-core/film`, and deterministic: the same frame is byte-identical in Bun,
browsers and Cloudflare Workers.

```ts
import { planFilm } from "@tongue-core/film";
import { FilmRenderer, loadAssets } from "@tongue-core/engine";

const plan = planFilm(film, { media });
const assets = await loadAssets(plan.assets, (path) => fetchBytes(`/assets/${path}`), { audio: false });
const renderer = await FilmRenderer.create(plan, assets);       // the wasm raster, or pass a RasterBackend
renderer.render(120, { scale: 0.5 });
const rgba = renderer.rgba8();                                  // or yuv420(), png()
```

**In a Cloudflare Worker**, which may not compile WebAssembly from bytes, import the raster as a
module (`@tongue-core/engine/raster.wasm`, the same bytes as the embedded copy) and pass it in:

```ts
import { FilmRenderer, Raster } from "@tongue-core/engine";
import raster from "@tongue-core/engine/raster.wasm";              // a WebAssembly.Module in a Worker

const renderer = await FilmRenderer.create(plan, assets, await Raster.create(raster));
```

With little memory (a Worker), hold only what each frame draws: `displayList` throws `ImageNotLoaded`
naming the image a frame needs, and `renderer.keepOnly(list)` frees the rest from the raster before
`renderer.draw(list)`. `apps/frames-worker/src/runner.ts` does this.

TypeScript needs `declare module "*.wasm" { const module: WebAssembly.Module; export default module; }`
somewhere in the Worker's sources.

- **Frames are independent.** Nothing carries over between frames except caches, so frames
  render in any order, on any number of machines.
- **Video frames come from the host** (`FrameOptions.video`, a `VideoFrameSource`): ffmpeg on a
  server, WebCodecs in a browser. Without one, a clip shows its poster. `videoFramesAt(frame)` lists
  what a frame needs so a host can decode ahead.
- **Other rasters plug in** through `RasterBackend` (`src/raster/backend.ts`): the SDK's native
  and GPU rasters draw the same display lists. The format is in `docs/display-list.md`.
- **Sound** is mixed here too: `audioClips(plan, assets)` and `collectSounds(plan)` (typing and
  clicks scenes make) into `mix(…)`, with time-stretch that keeps pitch.
- **Assets** are what the SDK imports: TrueType fonts, QOI images, WAV audio, video facts and
  posters (`loadAssets` with a fetcher). The codecs (PNG, JPEG, QOI, WAV, WOFF2) are ours.

## Layout

```
src/
  render/      FilmRenderer: tracks → one frame (compose.ts), and the sounds a film makes
  evaluate/    a scene at a frame → a tree of boxes (camera, pointer, typing, morph partners)
  layout/      block, flex, grid and stack layout for the style subset
  text/        fonts (TTF, WOFF2, variable), shaping, paragraphs
  style/       style parsing and resolution
  paint/       tree → display list (and morphs between two trees)
  raster/      the embedded wasm raster and the RasterBackend contract
  audio/       the mixer
  assets/      loading imported assets, and the codecs
  media/       video frame lookup
```
