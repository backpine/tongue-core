# @tongue-core/ui

What a film's interface is built from: a **player**, a **timeline's state and geometry**, and
**unstyled React primitives** over the two. [@tongue-core/studio](../studio) is our app built from these
alone; a client builds theirs from the same pieces and gets the same speed, because the speed lives
below the UI. [docs/ui.md](../../docs/ui.md) is the design, with the budgets and what was measured.

```bash
bun add @tongue-core/ui@next react react-dom effect @effect/atom-react   # the last four are peers
```

The player's worker (`@tongue-core/ui/player/worker`) is a script of its own: bundle it next to your
app and pass its URL to `createPlayer`.

## Entry points

| Import | Holds | Depends on |
|---|---|---|
| `@tongue-core/ui/player` | `createPlayer`: a build played on a canvas, with workers, readiness, the frame cache, video and sound; and its parts (`FilmNeeds`, `AssetLoader`, `FrameCache`, `Transport`, `wantedFrames`) | the engine (in the workers only), `@tongue-core/project` |
| `@tongue-core/ui/player/worker` | the worker script: bundle it and pass its URL | the engine |
| `@tongue-core/ui/timeline` | `makeTimeline`: a timeline as Effect Atoms; `connectPlayer`; pure models of the film, the view, the ruler, selection, rows and previews | Effect, `@tongue-core/project/doc` |
| `@tongue-core/ui/react` | `TimelineProvider`, the `Timeline.*` primitives, `usePlayer`, `useTransport`, `useTimelineKeys`, `useAtomEffect` | React 19 (peer), `@effect/atom-react` |

The entries are boundaries, checked by bundling each alone: `/timeline` carries no engine and no
React; `/player`'s page code carries no React and no engine (the raster stays in the worker).

## A player

```ts
import { createPlayer } from "@tongue-core/ui/player";

const player = createPlayer({ canvas, workerUrl: new URL("./worker.js", import.meta.url) });
await player.load({ build: "https://cdn.example/films/promo/" });   // or "/build/": any folder with build.json
player.on("frame", ({ frame }) => …);
player.on("readiness", ({ ranges, progress }) => …);               // what can be drawn, what is loaded
player.seek(240); player.play(); player.pause();
player.fit(canvas.clientWidth);                                      // render at the size it is shown
const bitmap = await player.preview(900, 160);                       // a thumbnail, when the workers are free
```

The picture keeps the film's shape in whatever box the page gives the canvas: unless the page
sets its own `object-fit`, the player sets `contain`, so a box of another shape letterboxes the
frame instead of stretching it.

A build is static files: `build.json`, `film.json`, `scenes/*.js`, `assets/…` (`tongue build`
writes one). The player fetches them from the build's folder or, given `read` instead of `build`,
reads them a file at a time from wherever the build is kept (a Git commit, memory, an archive):

```ts
// Each path as the build gives it: "build.json", "scenes/title.5ebf1e9a05d5.js", "assets/fonts/inter.ttf"…
await player.load({ read: (path, signal) => commit.bytes(path, signal) });
```

Either way it reads the manifests and bundles, then the asset files frames need, nearest the
playhead first, each checked against its hash. **A frame is drawn only once every file it needs
is there**; until then the last frame stays up. Video plays from the proxy segments import makes
(H.264, decoded with WebCodecs in a worker), sound from the soundtrack mixed a few seconds at a time.
Frames, video frames and sound are byte-for-byte what Bun makes from the same build.

Version 2 builds can keep their media outside the build. The player reads each remote file from
the URL in its manifest, verifies its hash, and bypasses `read` for that file. A Git-backed studio
therefore needs only code and manifests in Git; originals are never fetched by the browser.
Remote builds fetch a bounded window of proxy video and segmented audio (15 seconds ahead by
default). Scenes request their actual video segments when drawn. Old compressed data and decoded
audio segments are evicted, with stale transfers cancelled after seeks; a queued request the window
leaves behind is cancelled too, so no decoder waits on a segment nobody will fetch. A video's
decodes wait for their segments before taking their turn (playback is never held up behind a
thumbnail on its way), and a jump skips playback's decodes still queued for where it was. `mediaCacheBytes`
(default 64 MiB) and `mediaAhead` configure the window; files required by active requests remain
pinned until those requests finish. Decoded video frames have a separate shared byte budget.

```ts
await player.load({
  read: (path, signal) => commit.bytes(path, signal),
  request: (url, signal, headers) => fetch(url, { signal, headers }),
});
```

The optional `request` hook supplies authentication or URL refresh. Transient downloads retry
through the shared media transport. `readiness.failed` reports permanent failures; `player.retry()`
retries them after the host restores access. `readiness.mediaBytes` reports retained compressed
data. Failure records also expose `reason`, `status` and `retryable` when known. For streaming
builds, progress counts describe the current fetch window. Readiness ranges for dynamic scene
video conservatively report already rendered exact frames, since a scene can choose arbitrary
source times. Local packaged builds preserve their existing background preloading behavior.

## A timeline

```ts
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { connectPlayer, makeTimeline } from "@tongue-core/ui/timeline";

const registry = AtomRegistry.make();
const timeline = makeTimeline();
const part = connectPlayer(registry, timeline, player);   // reports in, commands out

registry.get(timeline.model);                                     // rows, clips, edges: film.json laid out
registry.set(timeline.commands, { type: "nextEdge" });            // intents; the player carries them out
registry.set(timeline.view, { type: "zoom", factor: 2, anchor: 300 });
registry.subscribe(timeline.items("base"), (items) => …);         // what a row draws at this zoom
```

What depends on what decides what it costs: the model is rebuilt only for a new film.json; what a
row draws changes only when the view crosses a power-of-two step of frames or of zoom; the playhead
is a report that nothing heavy reads. Commands are numbered, so a reported playhead never becomes a
seek. Everything under the atoms is pure and tested on its own (`view.ts`, `ticks.ts`, `items.ts`…).

## React

```tsx
import { Timeline, TimelineProvider, usePlayer, useTimelineKeys } from "@tongue-core/ui/react";

<TimelineProvider timeline={timeline} registry={registry} previews={player}>
  <Timeline.Root>
    <Timeline.Scroller>
      <Timeline.Ruler />
      <Timeline.Ready />
      <Timeline.Rows>{(row) => <Timeline.Row key={row.id} row={row} />}</Timeline.Rows>
      <Timeline.Playhead />
    </Timeline.Scroller>
  </Timeline.Root>
  <Timeline.Timecode />
</TimelineProvider>
```

Unstyled: every element has `data-tl-*` attributes to style by (`[data-tl-clip][data-selected]`,
`[data-tl-clip][data-kind="video"]`, `[data-tl-run]`…). Positions are frames in CSS variables times
the zoom (`--tl-ppf`), so zooming and scrolling are the browser's work, not React's; the playhead and
the timecode write to their own elements, so playing commits nothing. Clips narrower than a few
pixels join runs, one element each, so an hour of a thousand clips is a few hundred elements zoomed
out. `useAtomEffect(atom, f)` is the same trick for your own readouts.

## Checks

`bun test` runs the pure parts and the atom graph (in a bare registry). In headless Chrome:
`tools/ui-bench/player-check.ts` (the player on built projects, local and cross-origin, against the
budgets), `tools/ui-bench/react-check.ts` (the primitives on an hour of clips) and
`tools/ui-bench/studio-check.ts` (the studio). The lab pages they drive are in `lab/`.
