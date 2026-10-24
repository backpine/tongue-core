# @tongue/sdk

Everything you do with a Tongue film, as a library: import its assets, plan and check it, draw
frames, render video, preview it in the browser, and list what the machine can render with. The
`tongue` CLI is a thin shell over this package, so anything the CLI does an application can do
here, with the same results. Built with Effect v4 (orchestration only: the per-frame path is plain
TypeScript); a Promise facade is included for applications that don't use Effect.

## Promise API

```ts
import { createTongue } from "@tongue/sdk";

const tongue = createTongue();
const { text, summary } = await tongue.info("src/film.tsx");          // the timeline, as text and JSON
const report = await tongue.check("src/film.tsx");                    // { ok, problems, warnings }: never rejects for a broken film
await tongue.sheet("src/film.tsx", { frames: [0, 90, 300], outDir: "out/look" });
const video = await tongue.render("src/film.tsx", { out: "out/film.mp4", from: 90, to: 300, scale: 0.5 });
const machine = await tongue.backends();                               // rasters and encoders that work here
```

Failures reject with the SDK's tagged errors (below).

## Effect API

```ts
import { BunServices } from "@effect/platform-bun";
import { openFilm, renderVideo } from "@tongue/sdk";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const film = yield* openFilm("src/film.tsx");          // load, import assets, plan
  return yield* renderVideo(film, { out: "out/film.mp4", encoder: "auto", raster: "auto" });
});
await Effect.runPromise(program.pipe(Effect.provide(BunServices.layer)));
```

| Function | Does |
|---|---|
| `openFilm(path)` | loads the film module, imports its assets (cached by size, mtime and options), plans the timeline |
| `describeFilm(film)` | the plan as text (for agents to read) and as a JSON summary |
| `checkFilm(path)` | problems and warnings as data |
| `renderStills(film, { frames, scale, outDir })` / `renderSheet(…)` | PNGs drawn by the wasm raster (the player's), or tiled into one labelled sheet |
| `renderVideo(film, options)` | an MP4 with sound: the whole film or `[from, to)`, at any scale |
| `listBackends()` | every raster and encoder, each tried for real |
| `devServer(path, { port })` | the browser player on the film, rebuilt and reloaded on every edit |

## A project

A film lives in a project: the nearest folder above it with a `package.json`. Asset paths in the
film are relative to it. Tongue writes `.tongue/` there (imported assets, render work) and renders
to `out/`. The project's `tsconfig.json` must compile JSX for Tongue
(`"jsx": "react-jsx", "jsxImportSource": "@tongue/film"`); `tongue init` writes one.

A film's assets are what its modules declare (`font()`, `image()`, `audio()`, `video()`) while
the SDK loads it, plus the media its clips play; `<Film assets={[…]}>` replaces the declared ones.
Importing turns them into what the engine reads: TrueType fonts, QOI images, WAV audio, video facts
and a poster frame.

## How a video renders

```
coordinator ──segments──▶ worker 1: frames ─▶ raster ─▶ encoder ─▶ seg-0000.mp4
            ◀─progress──  worker 2 …                              seg-0001.mp4
            soundtrack:   sounds + audio clips ─▶ mix ─▶ AAC        audio.m4a
            join:         concat + audio ─(stream copy)─▶ film.mp4, frame count probed
```

- **Workers** are processes (`src/render/worker.ts`), one per physical core by default. Each loads
  the film and its raster once and renders every segment it is sent into that segment's own
  encoder, so the JIT stays warm and glyphs and images stay uploaded.
- **Segments** are one to two seconds of frames, shrinking towards the end so the last ones finish
  together. Each is a closed-GOP encode; the join copies streams without re-encoding.
- **Video clips** are decoded by ffmpeg in order, frame after frame, and restarted on jumps.
- **The soundtrack** is mixed in its own process while the workers draw (`soundtrack-process.ts`).

Rasters (who draws) and encoders (who encodes) are chosen by name, because the choice is made here
but runs inside the workers:

| Raster | |
|---|---|
| `native` | the Rust raster built for x86-64-v3 (`@tongue/raster-linux-x64`); byte-identical to wasm, 2–3× faster |
| `wasm` | the engine's embedded WebAssembly raster, the browser player's; runs anywhere |
| `gpu` | EGL + GLES 3.1; within a few levels of the CPU rasters, never chosen by `auto` |

Encoders: `x264` (veryfast, crf 14), `vaapi-hevc` / `vaapi-h264` (constant QP 18 / 16, with
CPU-conversion variants), and `nvenc-*` / `qsv-*` (written from vendor documentation, untested).
`auto` takes the first that works of nvenc-hevc, vaapi-hevc, vaapi-hevc-cpuconv, qsv-hevc, x264.

On this machine (16 threads, AMD GPU) the 35.5 s demo renders at 1080p with sound in about 12 s
(≈ 87 fps) with `native` + `vaapi-hevc`.

## Errors

Every failure is a `Schema.TaggedError` with a message that says what to change. `exitCodeOf`
gives the CLI's exit code.

| Error | When | Exit |
|---|---|---|
| `FilmFailure` | the module is missing, throws, isn't a `<Film>`, or its timeline doesn't plan | 2 |
| `AssetFailure` | an asset's file is missing or unreadable | 2 |
| `InvalidRequest` | a frame outside the film, a bad range or scale | 2 |
| `ToolFailure` | ffmpeg or ffprobe is missing or failed | 3 |
| `BackendUnavailable` | the raster or encoder asked for doesn't work here | 3 |
| `RenderFailure` | a worker died or a frame failed | 3 |

## Environment

| Variable | |
|---|---|
| `TONGUE_FFMPEG`, `TONGUE_FFPROBE` | the tools' paths (default: `ffmpeg`, `ffprobe` on the PATH) |
| `TONGUE_NATIVE_RASTER`, `TONGUE_GPU_RASTER` | a raster library to use instead of `@tongue/raster-linux-x64`'s |
| `TONGUE_VAAPI_DEVICE` | the render node for VAAPI and Quick Sync (default `/dev/dri/renderD128`) |

## Layout

```
src/
  index.ts, client.ts     the Effect API and the Promise facade
  project.ts              projects and openFilm
  check.ts, backends.ts   checkFilm, listBackends
  import/                 asset import: fonts, images, audio, video (ffprobe, posters)
  render/                 stills, the video pipeline, its worker and soundtrack processes, video decoding
  encode/encoders.ts      the ffmpeg encoders and how each is tried
  raster/                 the native and GPU raster bindings (index.ts) and the registry (rasters.ts)
  dev/                    the dev server
test/                     unit tests, and end-to-end ones on fixtures/tiny (a film with text, video and sound)
```
