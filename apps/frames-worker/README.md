# frames-worker (showcase)

**An agent writes a film, POSTs it, and gets frames back.** A Cloudflare Worker compiles the
film's TSX (or takes a built project: film.json and its scene bundles, as `tongue build` writes
them), loads it into a [Dynamic Worker](https://developers.cloudflare.com/dynamic-workers/)
together with `@tongue-core/film`, `@tongue-core/engine` and the WebAssembly raster, and returns PNGs. It is
the same engine as the CLI and the browser player, so a frame from the Worker is byte-identical to
the same frame drawn by `tongue stills`.

A showcase and a test bed for running Tongue on Workers, not a production service: it runs locally
with `wrangler dev`, and the test copy is deployed as `tongue-frames-lab` on the backpine labs account
(`CLOUDFLARE_ACCOUNT_ID=… wrangler deploy`, then `wrangler secret put TOKEN`).

## Run it

```bash
bun packages/cli/src/bin.ts info apps/demo/src/film.tsx   # (repo root) imports the demo's assets: the library is built from them
cd apps/frames-worker
bun run build      # gen/ (engine, runner, raster) and library/ from ../demo/.tongue/assets
bun run dev        # build + wrangler dev on 127.0.0.1:8787; the token is TOKEN in .dev.vars (dev-token)
bun scripts/build.ts --also <project>  # a project's imported assets join the library too; two files under one name are refused
bun run check      # typecheck the Worker code and the scripts (`bun run types` after changing wrangler.jsonc)
bun scripts/try.ts # (from the repo root: bun apps/frames-worker/scripts/try.ts) the end-to-end check below
```

`.dev.vars` holds `TOKEN=dev-token` (gitignored); `worker-configuration.d.ts` is what `wrangler
types` writes, kept so the code typechecks on a fresh checkout.

## Endpoints

```bash
T=dev-token; U=http://127.0.0.1:8787
curl $U/                                                                             # instructions for agents
curl -H "authorization: Bearer $T" --data-binary @film.tsx "$U/render?at=45&scale=0.5" -o frame.png
curl -H "authorization: Bearer $T" --data-binary @film.tsx "$U/render?at=0,45,intro+30"   # JSON, base64 PNGs
curl -H "authorization: Bearer $T" -H "content-type: application/json" \
     -d '{"files": {"src/film.tsx": "…", "src/scenes/a.tsx": "…"}, "entry": "src/film.tsx", "at": ["site+30"]}' "$U/render"
curl -H "authorization: Bearer $T" -H "content-type: application/json" \
     -d '{"build": {"build.json": "…", "film.json": "…", "scenes/title.3f9a12c4d5e6.js": "…"}, "at": [0, 30]}' "$U/render"   # a built project
curl -H "authorization: Bearer $T" --data-binary @film.tsx "$U/info"                 # the plan: tracks, clips, assets
curl -H "authorization: Bearer $T" "$U/library"                                     # fonts, images, videos, audio
```

`at` is a frame, a time (`"12.5s"`), a clip id (`"site"`) or a clip plus frames (`"site+30"`);
`scale` is 0.05–1 (default 0.5); up to 24 frames per request, spread over 4 isolates. Errors are
JSON `{error: {phase, message, file?, detail?}}` with phase `compile`, `build`, `load`, `film`,
`assets`, `request`, `render` or `memory`, so an agent can fix its film from the reply.

A **built project** is every file of its `dist/` (build.json, film.json, `scenes/<id>.<hash>.js`).
The host checks each bundle against the hash film.json gives it and hands film.json and the bundles
to the Dynamic Worker as modules, with an entry that assembles them (`@tongue-core/project/load`'s
`filmFromModules`, part of the engine module). Bundles import nothing, so nothing is compiled.

Films import `@tongue-core/film` (and relative files: TSX, TS, JS, JSON) and nothing else. Assets come
from the library by name: `font("inter")`, `image("food-pizza")`, `video("launch")`. **Video clips
show their poster** (a Worker can't decode video); a video the library doesn't have draws the
engine's play-mark placeholder and the PNG carries `x-tongue-video-placeholders: <names>`. Audio
is never loaded (frames have no sound), but the library lists its lengths so timelines plan.

## How it works

```
POST /render (TSX or {files})
   │  host Worker (src/host.ts)
   │    compile (src/compile.ts, sucrase): TSX/TS → JS with JSX going to @tongue-core/film; every import
   │    resolved against the uploaded files and rewritten; only @tongue-core/film and relative imports
   ▼
env.LOADER.get(<engine version + hash of the compiled film>#shard, …)    one isolate per film (per shard),
   │  Dynamic Worker:  runner.js   (src/runner.ts)                         reused while warm
   │                   engine.js   (src/engine.ts: @tongue-core/film + JSX runtime + the renderer, one bundle)
   │                   raster.wasm (precompiled; Workers can't compile wasm from bytes)
   │                   film/…      (the agent's modules)
   │    import (collectAssets) → planFilm → loadAssets from the library → FilmRenderer
   │    no network (globalOutbound: null), 30 s CPU budget; assets only through
   │    env.LIBRARY → the host's Library entrypoint → static assets (library/)
   ▼
PNG (or JSON of PNGs for several frames)
```

The engine bundle leaves out the engine's embedded base64 raster (the Worker passes the
precompiled module to `Raster.create`). With the assembly of built projects in it (@tongue-core/project
and Effect) it is 714 KB; the runner is 5 KB, the raster 236 KB. No engine change was needed:
`Raster.create(module)` already takes a precompiled module.

## Validation (2026-10-24, and built projects 2026-10-25; local `wrangler dev`, wrangler 4.105.0)

`bun apps/frames-worker/scripts/try.ts` (all checks pass; run twice, cold and warm):

- **A film written from scratch** (two scenes with a fade, a photo, two fonts, entrances, typing)
  renders four frames at half size, addressed as frames and as `card+60` / `late+45`: 0.2–0.45 s
  cold, then ~50–70 ms for one more frame from the warm isolate.
- **The demo film**, all 20 files plus its transcript, plans in the Worker exactly as the CLI
  plans it (1065 frames, 4 tracks; the cold-open video shows its poster). 8 frames across it
  (`300`, `560`, `site`, `640`, `700`, `message+20`, `800`, `1000` at half size, 0.85–1.5 s for
  all 8) are **byte-identical PNGs** to `tongue stills` of the same frames (same wasm raster).
  A 1080p frame takes ~0.5 s and is a 2.8 MB PNG.
- **A built project** (`tongue init --template blank`, `tongue build`): 5 frames from its
  build.json, film.json and 2 bundles in 0.54 s, byte-identical to `tongue stills` of the project;
  a bundle edited after the build is refused (phase `build`). With the bigger engine module, a cold
  film from scratch now takes about 0.63 s (it was 0.2–0.45 s); a warm frame is still ~70 ms.
- **Broken films** come back as the right phase: syntax error and unknown import (compile), a
  throw at load (load), a default export that isn't `<Film>` and a transition with nothing after
  it (film), a missing font (assets, also on the retry in a warm isolate), a frame outside the
  film (request). A video the library lacks renders as a placeholder. No token gives 401.

Timings are local workerd on this machine, not Cloudflare's network. **Run this against a deployed
Worker too** (`try.ts <url> <token>`): `wrangler dev` doesn't enforce the 128 MB limit.

## Limits

- **Assets come from a fixed library** (the demo's three fonts, ten photos and one video poster).
  Adding assets means importing them into the demo and rebuilding; an upload endpoint could import
  in the Worker (the JPEG/PNG decoders and QOI encoder are Node-free).
- **No video frames, no sound.** Posters stand in for video; WebCodecs isn't available in Workers.
- **PNG only.** Deflate is the slow part of a 1080p frame; a fast level or a JPEG encoder would cut
  latency and size for previews.
- **Memory:** frames take turns in an isolate, and each holds only the images it draws (fetched when
  it asks, let go when a later frame doesn't draw them), so a film's length and photo count don't
  matter; one frame's own cost does. A 1920×1080 photo decodes to about 11 MB with its mips, the frame
  is 32-bit float (about 11 MB at half size, 33 MB at 1080p), and every full-frame layer (a mask, a
  blend, a dissolve) costs the frame's size again. An isolate's memory only grows, so when one is
  killed or its raster runs out, the host tries the frame in a fresh isolate, twice, before answering
  with phase `memory`. Choose `scale` for what you draw:
  a 2-minute film of 15 photos and every drawing feature (182 frames across all its clips and
  transitions, 2026-10-31, deployed) renders all 182 at scale 0.5, 181 at 0.75, and 136 at 1. What
  fails at 1 is frames with several full-frame layers and photos at once: a dissolve between two such
  scenes, a masked scene under motion blur. Every frame that renders is byte-identical to `tongue stills`.
- **The host recompiles the film on every request** (it's stateless). Caching compiled modules by
  hash and PNGs by film hash + frame + scale (frames never go stale) is the obvious next step, as is
  a per-agent token. Bump `ENGINE_VERSION` in `src/host.ts` when the engine changes, so warm
  isolates of the old engine aren't reused.
- **TSX is compiled with [sucrase](https://github.com/alangpierce/sucrase)** 3.35.1: the one
  third-party dependency, in the host only.
