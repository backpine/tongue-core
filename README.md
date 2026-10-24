# Tongue

**Software for speaking the native tongue of the internet: video.**

Tongue is an agent-first, lightweight way to make animated and edited videos. An agent writes
scenes in TSX, arranges them on a timeline, looks at any frame of its work, and renders the
result, on a laptop, on a render server or on Cloudflare. Everything around that (previewing,
rendering, encoding, serving frames) is part of the same system.

## Why

Video is how the internet talks, and agents are becoming the ones doing the making. The tools
built for that so far (Remotion and friends) treat a video as a web page and screenshot a headless
browser for every frame: heavy, slow to start, and hard to run anywhere but a big server. Tongue
keeps the good idea (a frame is a pure function of time, written as markup) and drops the browser:
it has its own layout, text and rasterizer. That makes it:

- **Agent-first.** A small set of primitives, plain-text errors that say what to fix, and frames
  and structure an agent can inspect at any point. Agents compose; Tongue renders.
- **Light.** No headless Chrome. The engine is plain TypeScript plus a small WebAssembly raster,
  so it runs in Bun, in a browser and inside a Cloudflare Worker.
- **Deterministic.** The same frame comes out byte-identical everywhere it renders: a preview in
  a Worker matches the final render on a server.
- **Fast.** Frames render in any order on any number of workers; renders run on the CPU, the
  GPU's video encoder, or both.

## The layers

```
                film          what agents write: scenes, clips, tracks, transitions, primitives
                  ▲
                engine        frame → pixels: evaluate, layout, paint, raster (deterministic, runs anywhere)
                ▲    ▲
              sdk    player   sdk: render / info / check / import, the render pipeline and its backends
               ▲              player: the embeddable browser viewport; the host app owns the playhead
              cli             the `tongue` command: the SDK behind arguments, with JSON output for agents
```

| Layer | Responsibility |
|---|---|
| `packages/film` | The authoring interface agents write against. Pure TypeScript, no dependencies; the most carefully versioned API. |
| `packages/engine` | Turns a film (or one scene) at a frame into pixels. Plain TypeScript in the per-frame path, so it stays fast and identical everywhere. |
| `packages/sdk` | Everything you do with a film: import its assets, plan and check it, draw frames, render the film, a range or one clip to video with sound, preview it live. Built with Effect v4 (orchestration only); a Promise facade for apps that don't use Effect. Applications build on this. |
| `packages/cli` | A thin shell over the SDK. Agents, scripts and other tools drive Tongue through it. |
| `packages/player` | The browser viewport for editors that clients build: real-time playback, live timeline updates, playhead controlled by the host. |
| `packages/raster-<platform>` | Prebuilt native and GPU rasterizers, installed per platform as optional dependencies. |
| `crates/` | The rasterizers in Rust: `raster` (WebAssembly + native, byte-identical) and `gpu-raster` (EGL + GLES). |
| `server/` | The render server's container: Bun, ffmpeg with hardware encoders, GPU drivers. |
| `tools/` | End-to-end checks: the player in Chrome, raster parity on the demo. |
| `apps/` | Showcases: `demo` (the film every layer is tested against) and `frames-worker` (frames on Cloudflare). |

The rule between layers: dependencies only point one way (`film ← engine ← sdk ← cli`), and logic
lives in the lowest layer that can own it. The CLI holds no logic of its own, so anything the CLI
can do, an application can do through the SDK with the same results.

**Apps are showcases, not products.** `apps/demo` (example films) and `apps/frames-worker`
(frames on Cloudflare) exist to demonstrate what Tongue can do and to test it end to end. The real
products are what clients build on the SDK, the CLI and the player: agent workflows, ad
generators, editors.

## Principles

- **Primitives, not concepts.** The package provides structure, motion, camera, pointer, typing, text,
  media and transitions. App windows, ad formats and playbooks belong to the apps built on top.
- **Scenes are the unit.** A scene is one file with typed props, a kit and a duration; it renders,
  previews and caches on its own. Films arrange scenes as clips on tracks.
- **Storage is the client's.** Tongue takes code and returns frames, info and video. Where
  scenes and films live is up to the application.
- **No type casts.** No `as`, `!` or `any`; untyped input is parsed at the boundary.
- **One version.** All packages release together under one version number, so a version identifies
  exactly what rendered a frame.

## Quick start

```bash
bun install
cd apps/demo
bunx tongue check src/film.tsx             # loads, imports assets, plans: ✓ 1065 frames, 35.50 s
bunx tongue stills src/film.tsx            # a contact sheet of 8 frames → out/stills/sheet.png
bunx tongue dev src/film.tsx               # the browser player at :4410, reloading on every edit
bunx tongue render src/film.tsx            # out/film.mp4: 1080p with sound
bunx tongue render src/trattoria.tsx       # the same film for a restaurant: only the kit changes
```

A new project (once the packages are published): `bunx tongue init my-film`. Agents add `--json` to
any command.

The demo renders at 1080p with sound in about 12 s (≈ 87 fps) on a 16-thread machine with an AMD
GPU (native raster + VAAPI HEVC), the same in the `server/` container. The native raster, the wasm
raster (browser, Cloudflare) and the frames service give byte-identical frames.

## Status

v0.1: every layer is built and verified end to end (`bun run verify:full`): film, engine, the
native and GPU rasters, the SDK's render pipeline, the CLI, the browser player, the render
server's image and the Cloudflare frames service (local). The interface as built, and what isn't
built yet, is in [docs/interface.md](docs/interface.md). Packages are packed for release with
`bun run release` (it never publishes).
