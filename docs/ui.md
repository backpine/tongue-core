# Tongue UI and the studio

`@tongue-core/ui` is what anyone builds a film's interface from: a player, a timeline's state and
geometry, and unstyled React primitives. `@tongue-core/studio` combines them with local annotations and a resizable layout from [UI SDK](https://ui-sdk.dev/). The CLI serves it (`tongue studio`). A client can build their own studio
with the same pieces and get the same performance, because the performance lives below the UI.

## Goals, in order

1. **Snappy at any length.** Jumping anywhere, scrubbing and playing stay instant for a 60-minute
   film with a thousand clips and ten minutes of footage. Measured, with budgets that fail the build.
2. **Exact or honest.** A frame is drawn exactly or not drawn: never with an asset missing. What
   is loaded, loading and missing is always visible (readiness).
3. **Local and remote alike.** A build's manifests locate its assets, packaged or hosted separately.
   Served by the CLI, a static host, or read from Git, it loads through the same code.
4. **Build your own.** Small, separate concepts (transport, document, view, readiness, previews,
   player) with React as one binding over them, never the only way in.

## Packages

```
@tongue-core/ui/player     the player: workers, assets, readiness, frames, video, sound. No React; its
                      page code has no engine (the raster runs in the workers).
@tongue-core/ui/timeline   the core: a timeline as Effect Atoms, connectPlayer, and pure models of the
                      film, the view, the ruler, rows, selection and previews. No engine, no React.
@tongue-core/ui/react      unstyled primitives and hooks over the two. React 19 (peer) + @effect/atom-react.
@tongue-core/studio        the app with playback, timeline and local annotations. Bundled and served by `tongue studio`.
```

Dependencies point one way: `film ← engine ← ui/player`, `project/doc ← ui/timeline`,
`ui/* ← ui/react ← studio ← sdk ← cli`. The entry points are boundaries, checked by bundling each on
its own (`packages/ui/test/entries.test.ts`). `/player` checks film.json and build.json with
`@tongue-core/project`'s schemas, so Effect is inside it; none of it is in its API.

## What a build looks like when it's served

The same shape on disk (the CLI serves it at `/build/`) and on any static host:

```
build.json          format, version, project, film: "film.json", assets: { dir, files: [{ path, bytes, hash }] }
film.json           the timeline (docs/film-json.md)
scenes/*.js         scene bundles
assets/             imported assets: fonts/*.ttf, images/*.qoi, audio/*.wav,
                    video/<name>/{info.json, poster.qoi, proxy/00000.mp4, 00001.mp4, …}
```

`tongue build` writes it (assets copied in); `tongue studio` serves a project's latest build (assets
linked). A player is pointed at a build's URL and nothing else. Static hosts need CORS when the
studio is on another origin; Range requests aren't needed (proxies come in segments).

A transparent VP9 WebM uses the usual `video()` declaration and `<Clip video={...} />`.
Place it on a track above the footage or text it should reveal. Tracks later in the film
draw over it. Import keeps the source alpha in the poster and records it in the video's
facts. The Studio proxy stores color above a grayscale matte in one H.264 frame, so a
seek always decodes the matching color and opacity. The full render reads both from the
original footage. Reimport an older transparent source to regenerate its proxy.

Build format 2 also supports media outside that folder: each asset entry can give an absolute
URL and hash. With a Git-style reader, manifests and bundles pass through `read`; media goes
directly to its host. URL-based builds fetch a bounded window of video proxies and sample-indexed
audio segments, with stale transfers cancelled and old data evicted from the loader and workers.
A request the window leaves behind is withdrawn whether its transfer started or not, and whoever
waits on it hears so at once (a video's decoder never sits waiting for a segment nobody will fetch).
Scenes request their actual video segments when drawing. A video's decodes run one at a time, but
each waits for its segment before it takes its turn, so playback is never held up behind a
thumbnail waiting on the network; and a jump (a seek, not a drag) supersedes playback's decodes
still queued for where the playhead was, which are skipped rather than run. Packaged local builds retain background
preloading. `mediaAhead` and `mediaCacheBytes` configure remote playback, and `readiness.mediaBytes`
reports retained compressed data. Active requests pin their dependencies until completion.

## Units and budgets

Time on the timeline is integer frames at the film's fps; seconds only inside media. Pixels are
fractional; only authored frames round. The budgets are constants (`BUDGETS`, `src/budgets.ts`,
exported by `/player` and `/timeline`), checked in headless Chrome by `tools/ui-bench/*-check.ts`
against generated films (`tools/ui-bench/films.ts`): an hour with 1,110 clips, ten minutes of
footage, a short film with sound, and the promo template.

| Budget | Value | Measured (headless Chrome, this machine) |
|---|---|---|
| First frame after load (local) | < 1000 ms | 200 ms (promo), 270 ms (the hour), 220 ms (10 min of footage); 440–530 ms from another origin with 80 ms latency |
| A jump anywhere, paused, to the frame on screen | p95 < 120 ms | 66 ms (promo), 83 ms (the hour), 83 ms (footage) |
| Scrubbing: frames shown per second while dragging | ≥ 20 | 56–59 |
| Playback: frames dropped per minute | < 30 | 0 (no skips, no stalls; with sound, across proxy segments) |
| Timeline: work per zoom or pan step, 1,110 clips | p95 < 16.7 ms | zoom 12.3 ms, pan 0.6 ms (frames 16.8 ms apart) |
| Timeline: React commits per playback frame | 0 | 0 (4 commits in 400 frames with the view paging along) |
| Memory for cached frames | ≤ 256 MB | by bytes: paused, furthest from the playhead first; playing, what is behind it first |

Playback keeps a second of frames drawn ahead and waits for one before it starts, but never more
than the frame cache holds at the playback scale (`playbackBuffer`): at 1920×1080 that is 32
frames, at 0.75 of it 57. Asking to start with more than fits would evict the last of them as it is
drawn, and playback would wait forever. The soundtrack puts sound on the audio clock no more than a
chunk and a half ahead of it (`dueChunks`), and mixes only a few chunks past that.

Pixels and samples are checked too: frames (scenes, images, video from proxies) byte-identical to
Bun's from the same build, locally and cross-origin; the soundtrack sample-identical to Bun's mix.

## How each layer stays fast

- **Document.** film.json is immutable per build; its model (rows, clip index, edges) is built once.
  Derived atoms dedupe by reference, so playback never rebuilds them.
- **Assets.** One loader for the page: each file has a state (waiting, loading, ready, failed),
  its size and hash from build.json. Fetched most urgent first (what the playhead's frame needs, then
  the next seconds, then the rest of the film in the order it is needed), checked against its hash,
  revalidated (a rebuild refetches only what changed), and sent to the workers that use it. A frame
  is asked for only once every file it needs is there (`FilmNeeds`, per clip and per proxy segment).
- **Frames.** A pool of frame workers renders with the engine; each does one thing at a time, so
  stale requests are dropped before they start. A request goes to the idle worker that last drew
  nearest it (its raster already holds that scene's glyphs and pictures), and images are put in each
  raster as they arrive. Paused: a draft (a quarter of the size) first, then the sharp frame and its
  neighbours. Dragging: drafts only, the nearest drawn frame shown meanwhile (marked not exact).
  Playing: the next second at the playback scale. Cached as ImageBitmaps under a byte budget.
- **Video.** Import makes a proxy: H.264 no bigger than 1280, BT.709, a keyframe every half second,
  no B-frames, in four-second MP4 segments. One video worker demuxes (the engine's small MP4 reader)
  and decodes with WebCodecs, from the nearer of the keyframe before the frame or the last frame
  decoded; frame workers ask it over ports of their own. Decoded planes go to the raster as YUV
  images and it converts them (integer BT.709, the same arithmetic in Rust and TypeScript).
- **Sound.** Mixed in five-second chunks on one worker (`mixWindow`), a few ahead, scheduled on
  the Web Audio clock. A window of the mix is exactly that part of the whole.
- **Transport.** One clock per stretch of playback (the soundtrack's when it runs). Reports (the
  playhead moved) and commands (seek here, numbered) travel separately, so playback never echoes
  into a seek.
- **Timeline.** Zoom and scroll are CSS variables and one native scroll container: React renders
  only when a row's items change (when the view crosses a power-of-two step of frames or of zoom).
  Clips narrower than 4 px join runs, so an hour zoomed out is a few hundred elements. The playhead
  and the timecode subscribe and write to their own elements.

## What was learned

- **A JIT can be wrong.** JavaScriptCore's baseline wasm JIT (BBQ; Bun and Safari) miscompiled two
  raster functions: shadows drawn too light, and luma dither gathered lane by lane. Default runs hid
  it (most frames land in other tiers). Fixed in the raster's Rust; `bun run verify` now checks raster
  parity with BBQ alone and the interpreter alone.
- **Cold work is per worker.** The first frame of a scene or a picture in each worker pays for
  glyphs, image decoding and mip maps; worker affinity and preloading images cut jumps by half.
- **The browser's own work is the budget.** Zooming 2,000 positioned elements costs 20 ms of style
  recalculation with no React at all; drawing slivers as runs is what made it 12 ms.

## Phases

1. **Plan, budgets, benchmark films.** Done.
2. **Builds you can serve.** build.json lists the imported files with sizes and hashes; `tongue
   build` copies them into `dist/assets`. Done.
3. **The player.** Done: sources, the loader and readiness, the frame scheduler, cache and pool,
   progressive scrubbing, transport, windowed sound.
4. **Video in the player.** Done: proxies at import, the MP4 reader, WebCodecs in a worker, YUV in
   the raster.
5. **The timeline core.** Done, tested in a bare registry.
6. **React primitives**, each exercised in `packages/ui/lab` in headless Chrome. Done.
7. **The studio.** The [local workspace](../packages/studio) has a resizable stage, playback controls, filmstrips and frame annotations.
8. **`tongue studio`**: build, serve, watch, reload in place. Done.
9. **Remote:** `tools/ui-bench/serve.ts` serves any build with CORS, latency and a bandwidth limit
   (`bun tools/ui-bench/serve.ts my-film/dist --latency 80`, then
   `tongue studio --remote http://127.0.0.1:4700/`). Done; checked against both.
10. **Benchmarks in verify, docs.** Done: `bun run verify:full` runs the three Chrome checks.

## Not built yet

- Editing from the timeline (moving, trimming, splitting clips); annotations on clips and tracks.
- The studio opens projects and builds, not single film modules (`tongue check`, `stills` and
  `render` still take those).
- Packaged local audio is decoded whole in the soundtrack worker. Remote audio uses segmented,
  windowed loading; final rendering continues to use full-quality decoded audio.
- Hardware video decoding is not used (software decoding is bit-exact and what the checks compare).
- Packaged local builds retain their images. Remote builds evict image data with their fetch window.
