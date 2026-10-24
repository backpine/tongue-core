# @tongue/player

The embeddable browser player. Frames are rendered ahead of the playhead by a pool of Web Workers
running the same engine as the CLI (byte-identical frames), the soundtrack is mixed by one of the
workers and played with Web Audio as the clock, and the **host owns the playhead**: it loads a film,
seeks, plays, pauses and sets ranges, and hears back through events. The host's editor UI is its
own; `@tongue/player/page` is a ready-made full-window page (what `tongue dev` serves).

## API

```ts
import { createPlayer } from "@tongue/player";

const player = createPlayer({ canvas, workerUrl: "/worker.js", workers: 4, scale: 1 });
const info = await player.load({ film: "/film.js", assets: "/assets/" });   // PlanSummary
player.seek(120);                // or seekSeconds(4)
player.play();                   // pause()
player.setRange(90, 300);        // playback stays in [90, 300]; clearRange()
player.setScale(0.5);            // render scale while playing (paused frames are always full size)
const off = player.on("frame", ({ frame }) => …);   // "frame" | "load" | "error" | "ended"
await player.reload();           // live edits: new module, same playhead (or load() a new URL)
const { width, height, rgba } = await player.pixels(42);   // one frame's pixels
player.dispose();
// player.frame, player.playing, player.scale, player.info, player.range
```

- `film`: URL of an ES module whose default export is `<Film>`.
- `assets`: base URL of the film's imported assets (what the SDK's import writes: `fonts/*.ttf`,
  `images/*.qoi`, `audio/*.wav`, `video/<name>/info.json` + `poster.qoi`).
- `workerUrl`: the worker script (`@tongue/player/worker`), built together with the film (below).

## What a host builds and serves

The film module and the worker must share one copy of `@tongue/film` and `@tongue/engine` (the
node and asset registries and the frame clock live in them). Build them **in one `Bun.build` with
`splitting: true`**, so both import the same chunks, and serve with `cache-control: no-store`:

```ts
const at = (spec: string) => Bun.resolveSync(spec, import.meta.dir);
await Bun.build({
  entrypoints: [at("@tongue/player/page") /* or your own host page */, at("@tongue/player/worker"), "src/film.tsx"],
  outdir: "dist", target: "browser", format: "esm", splitting: true,
  naming: { entry: "[name].[ext]", chunk: "chunks/[name]-[hash].[ext]" },
  jsx: { runtime: "automatic", importSource: "@tongue/film" },
});
```

`load()` (and `reload()`) starts fresh workers, so after a rebuild they pick up the new chunks.

## The page

`page.ts` mounts into `#tongue` (or `<body>`) and reads `window.TONGUE_PLAYER = { film, assets,
worker, title, video, events, workers, scale }`, overridden by the query string. Defaults:
`./film.js`, `./assets/`, `./worker.js`. `video` adds a Download button when that MP4 exists
(`?download=1` is appended); `events` is a server-sent-events URL: every message reloads the film.
For automation it sets `window.tonguePlayer` and `window.tongueReady`.

## Checks

`bun test` (protocol parsing, scheduling, the frame cache, WAV lengths, page config) and
`bun tools/player-check.ts` (from the repo root): bundles the page, the worker and a test film,
serves them, and checks in headless Chrome that frames are byte-identical to Bun's, that it plays
and seeks, and that the page logs no errors.

## Next

Video clips show their poster in the player for now; decoding real frames with WebCodecs in the
workers is the next step.
