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
film            what agents write: scenes, clips, tracks, transitions, primitives
├─ engine       frame → pixels: evaluate, layout, paint, raster (deterministic, runs anywhere)
├─ project      film projects: film.json (the timeline as data) and scene bundles, and back to the film
│  └─ templates the projects `tongue init` starts from
├─ ui           a film's interface: the player, the timeline as Effect Atoms, unstyled React primitives
│  └─ studio    our app, built only from ui: player, timeline, inspector
└─ sdk          init, build, render, check, import, the render pipeline, the studio's server
   └─ cli       the `tongue` command: the SDK behind arguments, with JSON output for agents
```

| Layer | Responsibility |
|---|---|
| `packages/film` | The authoring interface agents write against. Pure TypeScript, no dependencies; the most carefully versioned API. |
| `packages/engine` | Turns a film (or one scene) at a frame into pixels. Plain TypeScript in the per-frame path, so it stays fast and identical everywhere. |
| `packages/project` | Film projects: their shape, building one into film.json (the timeline as type-safe data, for timeline UIs) and a bundle per scene, and turning that back into the film with byte-identical frames. No Bun or Node: runs in Bun, browsers and Workers. |
| `packages/templates` | The projects `tongue init` starts from: blank, a vertical social post, a promo with footage. |
| `packages/ui` | What a film's interface is built from: a player (workers, readiness, video, sound), the timeline's state as Effect Atoms, and unstyled React primitives. Build your own studio from it. |
| `packages/studio` | Our studio, built only from `ui` and styled in Tongue's brand; `tongue studio` serves it. |
| `packages/sdk` | Everything you do with a film: import its assets, plan and check it, draw frames, render the film, a range or one clip to video with sound, open it in the studio. Built with Effect v4 (orchestration only); a Promise facade for apps that don't use Effect. Applications build on this. |
| `packages/cli` | A thin shell over the SDK. Agents, scripts and other tools drive Tongue through it. |
| `packages/raster-<platform>` | Prebuilt native and GPU rasterizers, installed per platform as optional dependencies. |
| `crates/` | The rasterizers in Rust: `raster` (WebAssembly + native, byte-identical) and `gpu-raster` (EGL + GLES). |
| `server/` | The render server's container: Bun, ffmpeg with hardware encoders, GPU drivers. |
| `tools/` | End-to-end checks: raster parity on the demo, film projects from every template through the CLI, and the UI's player, timeline and studio in Chrome (`tools/ui-bench`). |
| `apps/` | Showcases: `demo` (the film every layer is tested against) and `frames-worker` (frames on Cloudflare). |

The rule between layers: dependencies only point one way (`film ← engine ← sdk ← cli`, `film ←
project ← templates ← sdk`, `engine, project ← ui ← studio ← sdk`), and logic
lives in the lowest layer that can own it. The CLI holds no logic of its own, so anything the CLI
can do, an application can do through the SDK with the same results.

**Apps are showcases, not products.** `apps/demo` (example films) and `apps/frames-worker`
(frames on Cloudflare) exist to demonstrate what Tongue can do and to test it end to end. The real
products are what clients build on the SDK, the CLI and `@tongue-core/ui`: agent workflows, ad
generators, editors.

## Principles

- **Primitives, not concepts.** The package provides structure, motion, camera, pointer, typing, text,
  media, masks, blending, depth, motion blur and transitions. App windows, ad formats and playbooks belong to the apps built on top.
- **Scenes are the unit.** A scene is one file with typed props, a kit and a duration; it renders,
  previews and caches on its own. Films arrange scenes as clips on tracks.
- **Storage is the client's.** Tongue takes code and returns frames, info and video. Where
  scenes and films live is up to the application.
- **No type casts.** No `as`, `!` or `any`; untyped input is parsed at the boundary.
- **One version.** All packages release together under one version number, so a version identifies
  exactly what rendered a frame.

Hosted media is a first-class source: declare `video("https://…", { name: "screen", sha256: "…" })`
or `audio("https://…")` in `assets.ts`. The build records identities and hosted preview locations;
Git-backed studios can read code and manifests without carrying footage. The SDK prepares and
caches media outside the project, and the player fetches a bounded window of previews. Hosts supply
their storage through the [SDK's media options](packages/sdk/README.md#footage). Local files remain
supported, including the offline examples in the templates.

## Install

Tongue runs on [Bun](https://bun.sh) 1.3 or later and needs `ffmpeg` and `ffprobe` (with libx264)
on the PATH.

```bash
bun add -g @tongue-core/cli@next             # the `tongue` command (0.1 is in release candidates: @next)
```

It renders anywhere Bun runs, with the WebAssembly raster. On Linux x64 it also installs
`@tongue-core/raster-linux-x64`, the native and GPU rasters (2–3× faster, and hardware encoders).
The libraries (`@tongue-core/film`, `project`, `engine`, `ui`) are compiled ES modules with types:
they work in Bun, Node, browsers and any bundler.

## Quick start

A new film project, from a template (nothing to install in it: the CLI brings `@tongue-core/film`):

```bash
tongue init my-film --template social-post   # tongue.json, film.tsx, scenes/, kit/, assets/
tongue stills my-film --sheet                # look at it
tongue build my-film                         # my-film/dist: film.json, build.json, a bundle per scene
tongue studio my-film                        # the studio: the film's player, timeline and inspector, live
tongue render my-film                        # out/my-film.mp4, rendered from film.json
tongue stills my-film --scene hook           # one scene on its own
```

Agents add `--json` to any command. **[skills/tongue](skills/tongue/SKILL.md)** is an Agent Skill
that teaches an agent the whole loop (write scenes, check, look at frames, render, verify), with
the authoring API and the CLI as references; copy the folder into an agent's skills (for Claude
Code, `~/.claude/skills/tongue`). Film projects and film.json are described in
[docs/film-json.md](docs/film-json.md); the UI and the studio in [docs/ui.md](docs/ui.md).

In this repo, the demo film (a single film module) runs through the workspace's CLI:

```bash
bun install
cd apps/demo
bunx tongue check src/film.tsx             # loads, imports assets, plans: ✓ 1065 frames, 35.50 s
bunx tongue stills src/film.tsx            # a contact sheet of 8 frames → out/stills/sheet.png
bunx tongue render src/film.tsx            # out/film.mp4: 1080p with sound
bunx tongue render src/trattoria.tsx       # the same film for a restaurant: only the kit changes
```

The demo renders at 1080p with sound in about 12 s (≈ 87 fps) on a 16-thread machine with an AMD
GPU (native raster + VAAPI HEVC), the same in the `server/` container. The native raster, the wasm
raster (browser, Cloudflare) and the frames service give byte-identical frames.

## Status

v0.1 (release candidates): every layer is built and verified end to end (`bun run verify:full`):
film, engine, the native and GPU rasters, the SDK's render pipeline, the CLI, the UI and the
studio, the render server's image and the Cloudflare frames service (local). The interface as
built, and what isn't built yet, is in [docs/interface.md](docs/interface.md). The packages are
published to npm under `@tongue-core` with `bun run release` ([RELEASING.md](RELEASING.md)).

## Licence

MIT ([LICENSE](LICENSE)). The fonts the templates and the studio ship are SIL Open Font License
1.1, each with its licence text beside it.
