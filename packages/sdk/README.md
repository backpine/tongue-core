# @tongue-core/sdk

Everything you do with a Tongue film, as a library: import its assets, plan and check it, draw
frames, render video, open it in the studio, and list what the machine can render with. The
`tongue` CLI is a thin shell over this package, so anything the CLI does an application can do
here, with the same results. Built with Effect v4 (orchestration only: the per-frame path is plain
TypeScript); a Promise facade is included for applications that don't use Effect.

```bash
bun add @tongue-core/sdk@next      # Bun ≥ 1.3; ffmpeg and ffprobe on the PATH
```

## Promise API

```ts
import { createTongue } from "@tongue-core/sdk";

const tongue = createTongue();
await tongue.init("my-film", { template: "social-post" });            // a film project from a template
const { build } = await tongue.build("my-film");                       // my-film/dist: film.json, build.json, bundles
await tongue.stills("my-film", { frames: [0, 30], outDir: "out/hook", scene: { id: "hook" } });   // one scene alone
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
import { openFilm, renderVideo } from "@tongue-core/sdk";
import { Effect } from "effect";

const program = Effect.gen(function* () {
  const film = yield* openFilm("src/film.tsx");          // load, import assets, plan
  return yield* renderVideo(film, { out: "out/film.mp4", encoder: "auto", raster: "auto" });
});
await Effect.runPromise(program.pipe(Effect.provide(BunServices.layer)));
```

| Function | Does |
|---|---|
| `initProject(dir, { template, name })` | a film project in a new or empty folder, from a built-in template or a template folder |
| `listTemplates()` / `readTemplate(nameOrPath)` | the built-in templates, or one by name or path |
| `buildFilm(project, { out })` | builds a film project into `out` (default `dist/`): build.json, film.json, a bundle per scene |
| `openFilm(path, { scene })` | a film ready to render: a project is built (into `.tongue/builds/<id>`, named by its content) and planned from film.json, a film module is imported and planned; assets imported (cached by size, mtime and options) either way. `scene: { id, props }` opens one scene of a project on its own |
| `describeFilm(film)` | the plan as text (for agents to read) and as a JSON summary |
| `checkFilm(path)` | problems and warnings as data |
| `renderStills(film, { frames, scale, outDir })` / `renderSheet(…)` | PNGs drawn by the wasm raster (the player's), or tiled into one labelled sheet |
| `renderVideo(film, options)` | an MP4 with sound: the whole film or `[from, to)`, at any scale; `onStart` once the request is checked and the raster and encoder are chosen, `onProgress` while it draws. A frame that throws fails the render with `Frame <n>: <message>` |
| `listBackends()` | every raster and encoder, each tried for real |
| `studioServer(path, { port, remote })` | the studio on a project (rebuilt and reloaded on every edit) or on a build served anywhere |

## Films and projects

A **film project** is a folder with a `tongue.json` ([docs/film-json.md](../../docs/film-json.md)):
`film.tsx`, `scenes/`, `kit/`, `lib/`, `assets.ts`, `assets/`. It needs nothing installed: the SDK
reads its files, compiles and bundles it with `@tongue-core/project`, loads the bundles with its own
`@tongue-core/film`, imports the assets they declare (ffprobe gives media lengths), extracts film.json
and writes the build. Everything renders from the build: in this process, in the render workers
(they open build.json and the bundles), and in the studio (`tongue studio` serves the build; the
browser fetches it). `.tongue/types/film` links to the SDK's `@tongue-core/film`, which the
project's `tsconfig.json` points editors at.

A **film module** (the way films were written before projects) is a `film.tsx` in a folder with a
`package.json`. The SDK bundles it with Bun (into `.tongue/modules/`, JSX compiled for Tongue) against
its own `@tongue-core/film`, the copy the engine reads, as it links a project's bundles, then plans
it. The folder may install `@tongue-core/film` too, for its editor's types
(`"jsx": "react-jsx", "jsxImportSource": "@tongue-core/film"` in its tsconfig); that copy isn't the one
that runs.

Either way, asset paths are relative to the root, Tongue writes `.tongue/` there (imported assets,
builds, render work) and renders to `out/`.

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
| `native` | the Rust raster built for x86-64-v3 (`@tongue-core/raster-linux-x64`); byte-identical to wasm, 2–3× faster |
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
| `LayoutError`, `CompileError`, `LoadError`, `TimelineError`, `DocError`, `TemplateError` | a film project doesn't build (from `@tongue-core/project`: each names its file, line or path) | 2 |

## Environment

| Variable | |
|---|---|
| `TONGUE_FFMPEG`, `TONGUE_FFPROBE` | the tools' paths (default: `ffmpeg`, `ffprobe` on the PATH) |
| `TONGUE_NATIVE_RASTER`, `TONGUE_GPU_RASTER` | a raster library to use instead of `@tongue-core/raster-linux-x64`'s |
| `TONGUE_VAAPI_DEVICE` | the render node for VAAPI and Quick Sync (default `/dev/dri/renderD128`) |

## Layout

```
src/
  index.ts, client.ts     the Effect API and the Promise facade
  project.ts              projects, openFilm and buildFilm
  build/build.ts          building a film project on this machine: its files, a module host, the build folder, editor types
  init.ts                 init from templates
  check.ts, backends.ts   checkFilm, listBackends
  import/                 asset import: fonts, images, audio, video (ffprobe, posters)
  render/                 stills, the video pipeline, its worker and soundtrack processes, video decoding
  encode/encoders.ts      the ffmpeg encoders and how each is tried
  raster/                 the native and GPU raster bindings (index.ts) and the registry (rasters.ts)
  studio/server.ts        the studio's server: the app bundled, a project's build served and rebuilt
test/                     unit tests, end-to-end ones on fixtures/tiny (a film with text, video and sound), and
                          projects from every template (project.test.ts: film.json draws the same frames as film.tsx)
```
