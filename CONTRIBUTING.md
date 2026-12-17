# Contributing

## Setup

```bash
bun install             # Bun ≥ 1.4.5; workspaces link the packages to each other
bun run verify          # repo checks, then types and portable tests of what you changed and its dependents
bun run verify:full     # every workspace, plus end to end: the demo through the CLI, the UI in Chrome,
                        # the packages as installed
bun run build:native    # build this machine's platform packages whose source changed (build.json)
bun run verify:hw       # this machine's hardware tests; a pass is recorded in build.json
bun run verify:native   # local AMD and CPU comparisons, recovery and installed CLI checks
bun run build:rasters   # rebuild the wasm, native and GPU rasters from crates/
bun run status          # what is published, pending, held and why (RELEASING.md)
```

See [RELEASING.md](RELEASING.md) for the whole lifecycle: Changesets, native payloads, where tests
live and how a release runs from either machine. See the [renderer build requirements](packages/renderer/README.md).
The full check uses FFmpeg and Google Chrome at `/usr/bin/google-chrome`. The [local native
regression suite](tools/certify/README.md#local-native-regressions) requires a supported AMD device.

## Rules the code follows

- **No type casts.** No `as` (not even `as const`), no `<T>x`, no non-null `x!`, no `any`.
  Untyped input (JSX props, JSON, worker messages, FFI) is `unknown` and is parsed or narrowed with
  type guards once, at the boundary. `scripts/no-casts.ts` fails the build on any cast.
- **Deterministic frames.** Code that runs while a frame is drawn uses `math` from
  `@tongue-core/film` (never `Math.sin/exp/pow…`: JavaScript engines differ in the last bit), so a frame
  is byte-identical in Bun, browsers and Workers. The verify script checks it.
- **Pure frames.** A frame depends only on the film, the frame number and the scale. Nothing
  carries over between frames except caches.
- **Dependencies point one way:** `film ← engine ← sdk ← cli`, `film ← project ← templates ← sdk`,
  and `engine, project ← ui ← studio ← sdk`. Logic lives in the lowest layer that can own it; the
  CLI holds none of its own.
- **Effect is for orchestration** (the SDK, the CLI and the project package: services, errors,
  schemas, resources, concurrency) and for the UI's timeline state (Effect Atom). The per-frame
  path (film, engine, the player's workers) is plain TypeScript. See `docs/effect-guide.md`.
- **Source in the repo, compiled when published.** Packages run from `src/*.ts` here; a release
  compiles each to `dist/` (JavaScript and declarations). So a path found at run time is relative
  to `import.meta.url` at the same depth (`../package.json`, `../assets`), or handles both
  extensions (the SDK's worker entries).
- **`@tongue-core/project` runs anywhere:** no Bun, Node or ffmpeg in it (its tsconfig leaves out their
  types). What is platform-specific (files, loading modules) comes from the host.
- **No new third-party dependencies** without a reason written down. The engine and rasterizers
  have none.

## Conventions

- Files are named for what they hold (`voiceover.ts`, `timeline.ts`), lowercase with dashes;
  types and components are PascalCase, functions and values camelCase.
- One concept per module; a module's top comment says what it is and what it is not.
- Errors are classes named `…Error` with messages that say what to change, because agents read them.
- Tests sit in each workspace's `test/`. A test that needs particular hardware or a platform binary
  goes in that platform package's `test/`, without skip guards (RELEASING.md, "Tests"). Type tests (`test/types/*.ts`) are checked by `tsc`: a line
  that must not compile carries `// @ts-expect-error` and a note why.
- Packages are independently versioned. Run `bun run change` for changes that should ship
  and include the generated file in your commit. See [RELEASING.md](RELEASING.md).
- Showcase apps (`apps/`) are not published. The frames worker has its own steps
  (`apps/frames-worker/README.md`).
