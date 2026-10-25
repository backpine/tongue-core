# Contributing

## Setup

```bash
bun install             # Bun ≥ 1.3; workspaces link the packages to each other
bun run verify          # types, no casts, determinism, unit tests, cargo tests
bun run verify:full     # also end to end: the demo through the CLI (check, stills, a full render),
                        # raster parity on the demo, the player in headless Chrome
bun run build:rasters   # rebuild the wasm, native and GPU rasters from crates/
bun run release         # pack every package at one version into dist/packages (never publishes)
```

Needed: ffmpeg (importing media, encoding), and for `verify:full` Google Chrome at
`/usr/bin/google-chrome`. Rust (with the `wasm32-unknown-unknown` target) only to rebuild the
rasterizers. A GPU is optional: the GPU raster and hardware encoders are skipped where they don't
work.

## Rules the code follows

- **No type casts.** No `as` (not even `as const`), no `<T>x`, no non-null `x!`, no `any`.
  Untyped input (JSX props, JSON, worker messages, FFI) is `unknown` and is parsed or narrowed with
  type guards once, at the boundary. `scripts/no-casts.ts` fails the build on any cast.
- **Deterministic frames.** Code that runs while a frame is drawn uses `math` from
  `@tongue/film` (never `Math.sin/exp/pow…`: JavaScript engines differ in the last bit), so a frame
  is byte-identical in Bun, browsers and Workers. The verify script checks it.
- **Pure frames.** A frame depends only on the film, the frame number and the scale. Nothing
  carries over between frames except caches.
- **Dependencies point one way:** `film ← engine ← sdk ← cli`, `engine ← player`, and
  `film ← project ← templates ← sdk`. Logic lives in
  the lowest layer that can own it; the CLI holds none of its own.
- **Effect is for orchestration** (the SDK, the CLI and the project package: services, errors,
  schemas, resources, concurrency). The per-frame path (film, engine, player) is plain TypeScript.
  See `docs/effect-guide.md`.
- **`@tongue/project` runs anywhere:** no Bun, Node or ffmpeg in it (its tsconfig leaves out their
  types). What is platform-specific (files, loading modules) comes from the host.
- **No new third-party dependencies** without a reason written down. The engine and rasterizers
  have none.

## Conventions

- Files are named for what they hold (`voiceover.ts`, `timeline.ts`), lowercase with dashes;
  types and components are PascalCase, functions and values camelCase.
- One concept per module; a module's top comment says what it is and what it is not.
- Errors are classes named `…Error` with messages that say what to change, because agents read them.
- Tests sit in each workspace's `test/`. Type tests (`test/types/*.ts`) are checked by `tsc`: a line
  that must not compile carries `// @ts-expect-error` and a note why.
- All packages share one version (the root `package.json`) and are released together:
  `bun run release --version 0.2.0` sets it everywhere, verifies, and packs.
- Showcase apps (`apps/`) are not published. The frames worker has its own steps
  (`apps/frames-worker/README.md`).
