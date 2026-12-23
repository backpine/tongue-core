<div align="center">

# Tongue

### Speak the native tongue of the internet.

**Video is how the internet talks. Tongue lets your code, and your agents, speak it.**

Write films as small blocks of TSX. Look at any frame, on any track, at any moment.<br>
Render the same pixels on a laptop, in a browser, on Cloudflare or on a GPU server.

<a href="https://media.tongue.dev/vg0aa1q76z20"><img src="docs/readme/hero-reel.webp" width="100%" alt="A wall of videos, every one written in code: a loop from the Tongue film. Click to watch the whole film (1:04, with sound)."></a>

```bash
bun add -g @tongue-core/cli@next
```

[**Watch the film**](https://media.tongue.dev/vg0aa1q76z20) · [Quick start](#quick-start) · [Agent Skill](skills/tongue/SKILL.md) · [Gallery](#gallery) · [SDK](packages/sdk/README.md) · [Docs](docs/interface.md)

<sub>Every video on this page was rendered by Tongue.</sub>

</div>

---

## A film is a few blocks of code

A frame is a pure function of time. A **scene** is a TSX file that says what the picture looks like
at frame *n*. A **film** arranges scenes, footage and sound as clips on **tracks**, and the tracks
stack like layers. That is the whole model.

```tsx
import { Clip, Film, Track } from "@tongue-core/film";
import { adobe, cabinet, kyoto, paris } from "./assets.ts";
import Place from "./scenes/place.tsx";
import Edition from "./scenes/edition.tsx";

export default <Film width={1080} height={1350} fps={30} background="#302822">
  <Track id="house-plates">                                {/* three rooms, cut on one camera move */}
    <Clip id="townhouse" video={paris} duration={120} />
    <Clip id="courtyard" video={adobe} duration={120} />
    <Clip id="machiya" video={kyoto} duration={120} />
  </Track>
  <Track id="type-behind">                                 {/* giant place names, behind the cabinet */}
    <Clip scene={Place} props={{ city: "PARIS", size: 298 }} />
    <Clip scene={Place} props={{ city: "SANTA FE", size: 199 }} />
    <Clip scene={Place} props={{ city: "KYOTO", size: 262 }} />
  </Track>
  <Track id="cabinet">                                     {/* a transparent WebM: the rooms show through */}
    <Clip video={cabinet} duration={360} />
  </Track>
  <Track id="type-in-front">
    <Clip id="paris-edition" scene={Edition} props={{ setting: "PARIS  /  TOWNHOUSE", line: "Grace in the grain.", detail: "White oak pantry with slim Shaker fronts." }} />
    <Clip id="adobe-edition" scene={Edition} props={{ setting: "SANTA FE  /  ADOBE", line: "Open to possibility.", detail: "Full-height doors reveal three oak shelves." }} />
    <Clip id="kyoto-edition" scene={Edition} props={{ setting: "KYOTO  /  MACHIYA", line: "Everything in place.", detail: "Deep dovetail drawers. Concealed runners." }} />
  </Track>
</Film>;
```

<div align="center">
<a href="https://media.tongue.dev/jw3jrd612syk"><img src="docs/readme/white-oak.webp" width="420" alt="A white oak cabinet opens as the room behind it changes from Paris to Santa Fe to Kyoto."></a><br>
<sub><a href="https://media.tongue.dev/jw3jrd612syk"><b>Watch White Oak Pantry</b></a> · 12 s · 1080×1350 · <a href="experiments/white-oak-film">source</a> (the full film adds flicker cuts between the rooms)</sub>
</div>

And a scene is one function of its props and the clock:

```tsx
import { now, scene, Stage, t } from "@tongue-core/film";
import { type } from "../assets.ts";

export default scene({
  name: "edition",
  props: { setting: t.string(), line: t.string(), detail: t.string() },   // typed, checked before a frame is drawn
  duration: 120,
  render: ({ setting, line, detail }) => {
    const rise = 14 * (1 - now().progress(0, 14, "settle"));                // eased, frame-exact, no state
    return <Stage>
      <div style={{ position: "absolute", left: 52, top: 1090 + rise, color: "#fff9ed", fontFamily: type }}>
        <div style={{ fontSize: 23, fontWeight: 700, letterSpacing: 3.8 }}>{setting}</div>
        <div style={{ fontSize: 83, fontWeight: 850, letterSpacing: -2.4 }}>{line}</div>
        <div style={{ fontSize: 28, fontWeight: 500 }}>{detail}</div>
      </div>
    </Stage>;
  },
});
```

No CSS files, no DOM, no browser: Tongue lays out (flex, grid, stack) and draws everything itself.
You get **primitives, not templates**: `Show`, `Camera` and `Shot`, `Pointer`, `Typing`, `Say`,
`Mask`, `MotionBlur`, morphs and transitions, blend modes, depth, footage and sound. What you build
from them is yours.

---

## Built for your agents

An agent can't watch a video, but it can read one. Tongue gives it the film as text, any moment as
a picture, and errors that say what to change. Every command takes `--json`, and exit codes split
"fix your film" (`2`) from "fix the machine" (`3`).

```bash
tongue check white-oak --json                              # load, import assets, plan: problems as data
tongue info white-oak                                      # the timeline as text: tracks, clips, frames
tongue stills white-oak kyoto-edition+30 6s 80% --sheet    # any moment: a frame, a time, a share, a clip
tongue stills white-oak 300 --tracks house-plates,cabinet  # any track, or any combination of tracks
tongue render white-oak --clip machiya                     # one clip, a range, or the whole film
```
<!-- TODO: `stills --tracks` (solo or combine tracks) is the target, not built yet. Today stills takes points and --scene. -->

<div align="center">
<a href="https://media.tongue.dev/2vrcqjk43x3s"><img src="docs/readme/agent-session.webp" width="100%" alt="An agent fixes a quoted record speed, inspects three frames of a record sleeve, and renders the film. Click to watch with sound."></a>
</div>

### Look inside any frame

Tracks are layers an agent can address. Pull a frame apart to see what draws where, solo the
footage to check a cut, or look at the type without the plates behind it, at any frame of the film.

<div align="center">
<a href="https://media.tongue.dev/s1pnm8gawdv7"><img src="docs/readme/exploded-frame.webp" width="100%" alt="Frame 300 of White Oak Pantry separates into the Kyoto room, the lettering behind the cabinet, the cabinet cutout, and the front caption, then snaps back together."></a><br>
<sub><a href="experiments/white-oak-film/film.tsx">White Oak Pantry source timeline</a> · frame 300 at 10 s</sub>
</div>

### Errors that say what to fix

```json
{ "ok": false, "problems": [{ "kind": "timeline", "file": "film.tsx",
  "message": "Clip \"courtyard\" starts at frame 108.0, before \"townhouse\" ends (120.0); clips on one track can't overlap. Use another track, or a transition." }] }
```

Props errors name the path (`props.plans.1: expected a string`); styles name the property
(`fontFamily: expected a font asset from font().`). An agent reads the message and fixes the film.

### Teach your agent the whole loop

```bash
cp -r skills/tongue ~/.claude/skills/tongue
```

The [Tongue Agent Skill](skills/tongue/SKILL.md) teaches the loop (write scenes, check, look at
frames, render, verify), with the [authoring API](skills/tongue/reference/authoring.md) and the
[CLI](skills/tongue/reference/cli.md) as references.

---

## Runs where your code runs

Most code-to-video tools render a web page and screenshot a headless browser for every frame. Tongue
keeps the good idea (a frame is markup, a pure function of time) and drops the browser.

- **Its own engine.** Layout, text and paint in plain TypeScript; a rasterizer written in Rust and
  compiled to WebAssembly and to native code. The per-frame path has no DOM, no Node APIs and no
  headless Chrome.
- **Deterministic.** Same frame, same bytes, everywhere. The native raster is byte-identical to the
  WebAssembly one, and film math (`math.sin`, `math.pow`, …) gives the same results in every
  runtime, so a preview in a Worker matches the final render on a server. Custom shaders are left
  out on purpose: they would break that promise.
- **Embarrassingly parallel.** Frames don't depend on each other, so they render in any order on any
  number of workers: warm worker processes, closed-GOP segments, a soundtrack mixed alongside, a
  stream-copy join.
- **Isolate-ready.** The engine and its WebAssembly raster load into a V8 isolate. On Cloudflare a
  film runs in a Dynamic Worker with no network access, sharded across isolates per request.

| Runtime | What runs there | Good for |
|---|---|---|
| **Cloudflare Workers** (V8 isolates) | the engine and the WebAssembly raster → PNG frames (video clips show their poster frame) | previews, thumbnails, agent feedback at the edge |
| **Browsers** (Web Workers) | the player: the engine and the WebAssembly raster, video through WebCodecs, sound through Web Audio | editors, studios, live preview inside your app |
| **Bun** | the SDK and the CLI; the libraries also run in Node and any bundler | agents, scripts, CI |
| **Linux servers and containers** | native and GPU rasters, ffmpeg with VAAPI hardware encoders ([`server/`](server)) | final MP4s at scale |

<div align="center">
<a href="https://media.tongue.dev/r3y0h5kbygtj"><img src="docs/readme/same-frame.webp" width="100%" alt="Frame 48 rendered in Chrome, local Cloudflare workerd, and the native Linux CPU raster, with matching SHA-256 hashes of their pixels."></a><br>
<sub><a href="docs/readme/same-frame.gif">Small GIF</a> · <a href="docs/readme/720p/same-frame.gif">720p GIF (3.7 MiB)</a></sub>
</div>

**35.5 s of 1080p with sound, rendered in about 12 s (≈ 87 fps)**: the [demo film](apps/demo) on one
16-thread machine with an AMD GPU (native raster + VAAPI HEVC), and the same in the `server/`
container.

<div align="center">
<a href="https://media.tongue.dev/m21zsg4a8cjf"><img src="docs/readme/parallel-render.webp" width="100%" alt="Four render workers finish in the order 3, 4, 1, 2. Their segments join in timeline order and play as one MP4."></a><br>
<sub><a href="docs/readme/parallel-render.gif">Small GIF</a> · <a href="docs/readme/720p/parallel-render.gif">720p GIF (5.0 MiB)</a></sub>
</div>

---

## Built for your workflows, your platform, your software

The `tongue` CLI holds no logic of its own: everything it does is a function in the SDK, and
everything our studio does is built from the UI package. Take the layer you need and build the
product you want.

### Your pipeline: `@tongue-core/sdk`

```ts
import { createTongue } from "@tongue-core/sdk";

const tongue = createTongue();

const report = await tongue.check("my-film");                     // { ok, problems, warnings }: never throws for a broken film
if (!report.ok) throw new Error(report.problems.map((p) => p.message).join("\n"));

await tongue.stills("my-film", { frames: [0, 90], outDir: "out/look" });
const video = await tongue.render("my-film", { out: "out/film.mp4", from: 90, to: 300 });
```

Build your own CLI with the same point parser (`parsePoint`, `parseRange`: `90`, `3s`, `50%`,
`site+30`), stream a render's progress with `renderVideoEvents`, bring your own media storage, and
plug sound processors into the render. It's Effect v4 underneath with Promises on top.
[SDK reference →](packages/sdk/README.md)

### Your data: `film.json`

Write films in TSX; a build extracts the timeline as typed data that renders exactly the same
frames. Store it, diff it, and drive your own timeline from it.

```json
{ "kind": "scene", "id": "hook", "scene": "hook", "props": { "headline": "Fixed fast." },
  "start": 0, "duration": 90, "end": 90, "opacity": 1, "origin": { "file": "film.tsx", "line": 12 } }
```

[film.json →](docs/film-json.md)

### Your editor: `@tongue-core/ui`

A player, the timeline's state as Effect Atoms, and unstyled React primitives. The performance lives
below the UI, so your editor is as fast as ours.

```tsx
import { createPlayer } from "@tongue-core/ui/player";
import { Timeline, TimelineProvider } from "@tongue-core/ui/react";

const player = createPlayer({ canvas, workerUrl: new URL("./worker.js", import.meta.url) });
await player.load({ build: "https://cdn.example/films/promo/" });   // any folder with build.json
// timeline and registry: makeTimeline() and AtomRegistry.make(), connected with connectPlayer (docs/ui.md)

<TimelineProvider timeline={timeline} registry={registry} previews={player}>
  <Timeline.Root>
    <Timeline.Scroller>
      <Timeline.Ruler />
      <Timeline.Rows>{(row) => <Timeline.Row key={row.id} row={row} />}</Timeline.Rows>
      <Timeline.Playhead />
    </Timeline.Scroller>
  </Timeline.Root>
</TimelineProvider>
```

<div align="center">
<img src="docs/readme/studio-local.png" width="100%" alt="Tongue Studio showing a film with timeline and track annotations.">
</div>

[Tongue Studio](packages/studio) uses the same player and timeline. Click a clip to seek,
press Space to play, or press N to leave a local annotation. An agent can read and resolve
notes with `tongue --json annotations list`, `read`, `address` and `close`.
[UI and studio →](docs/ui.md)

### Your edge: frames on Cloudflare

```bash
curl -H "authorization: Bearer $TOKEN" --data-binary @film.tsx "$WORKER/render?at=0,45,intro+30"
```

[`apps/frames-worker`](apps/frames-worker) compiles a film's TSX inside a Worker, runs it in a
Dynamic Worker and returns PNGs that are byte-identical to `tongue stills`. Errors come back as JSON
naming the phase that failed, so an agent can fix its film from the reply.

For an on-demand thumbnail, request a single frame with `?at=45` and use the returned PNG.
The [thumbnail editor](apps/prototypes/thumbnails) also lets you arrange photos, type and overlays
and export the composition as a PNG.

---

## What you can build

### Social engines that never run dry

A **kit** is a film's typed brand: colours, fonts, photos, copy. Swap the kit and keep the film.

```tsx
// apps/demo/src/trattoria.tsx: the same launch film, made for a restaurant
import { launchFilm } from "./film.tsx";
import { trattoria } from "./kit.ts";

export default launchFilm(trattoria);
```

<div align="center">
<a href="https://media.tongue.dev/gajc0h0xr2hn"><img src="docs/readme/kit-grid.webp" width="100%" alt="Nine branded homepages built from the same launch film fill a three-by-three grid, then run the same form sequence together."></a><br>
<sub><a href="apps/demo/src/film.tsx">Launch film source</a> · <a href="apps/demo/src/kit.ts">Kit schema</a> · <a href="docs/readme/kit-grid.gif">Small GIF</a> · <a href="docs/readme/720p/kit-grid.gif">720p GIF (26.1 MiB)</a></sub>
</div>

To personalize a render for each post, pass its headline and body to the same scene:

```ts
for (const post of queue) {
  await tongue.render("my-posts", {
    scene: { id: "post", props: { headline: post.headline, body: post.body } },
    out: `out/${post.slug}.mp4`,
    encoder: "x264",                                                  // H.264 plays everywhere
  });
}
```

### Short-form that stops the scroll

Three 1080×1920 shorts show a photo reveal, a five-step recipe, and captions synced to a voice with
`<Say>`. Start a vertical film with `tongue init --template social-post`. [Browse the template](packages/templates/templates/social-post).

<table>
<tr>
<td align="center" width="33%">
<a href="https://media.tongue.dev/3pq7pdzrtkcc"><img src="docs/readme/short-hook.webp" width="100%" alt="A wide snowy ridge cuts to a close view of the white arctic fox hiding on it."></a><br>
<b>Photo hook</b><br><sub>Spot the fox</sub><br>
<sub><a href="https://media.tongue.dev/3pq7pdzrtkcc">Watch with sound</a> · <a href="docs/readme/720p/short-hook.gif">720p GIF (25.2 MiB)</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/bn6fqb9jmj7z"><img src="docs/readme/short-list.webp" width="100%" alt="The kettle rinses the filter, grounds bloom, and coffee fills a glass carafe in one continuous illustrated pour-over."></a><br>
<b>Listicle</b><br><sub>Five pour-over moves</sub><br>
<sub><a href="https://media.tongue.dev/bn6fqb9jmj7z">Watch with sound</a> · <a href="docs/readme/720p/short-list.gif">720p GIF (4.6 MiB)</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/3r5zr48gs5w7"><img src="docs/readme/short-captions.webp" width="100%" alt="Words appear as Neil Armstrong reports the Apollo 11 landing over the original radio transmission."></a><br>
<b>Spoken captions</b><br><sub>The Eagle has landed</sub><br>
<sub><a href="https://media.tongue.dev/3r5zr48gs5w7">Watch with sound</a> · <a href="docs/readme/720p/short-captions.gif">720p GIF (44.4 MiB)</a></sub>
</td>
</tr>
</table>

### A launch film timed to its voiceover

The film follows a website brief through to a finished homepage for Oakline Tree Co. On “send leads,” a visitor submits the
estimate form. On “inbox,” the request appears in the owner’s inbox. Those phrases in the
transcript set the timing in the scene code.

<div align="center">
<a href="https://media.tongue.dev/b0emmz83as16"><img src="docs/readme/narrated-launch.webp" width="100%" alt="Excerpts from the Oakline launch film showing the brief, the tree service homepage, and the lead inbox."></a><br>
<sub><a href="https://media.tongue.dev/b0emmz83as16">Watch with narration (35.5 s)</a> · <a href="apps/demo/src/film.tsx">Film source</a> · <a href="apps/demo/src/narration.ts">Voiceover timing</a></sub>
</div>

---

## Gallery

Twelve motion studies, each 3.6 seconds. Select a preview to play the film with sound.

#### Kinetic type

<table>
<tr>
<td align="center" width="33%">
<a href="https://media.tongue.dev/p88jpmpj5684"><img src="docs/readme/g-masked-type.webp" width="100%" alt="A moving black-sand coast fills the letters of TIDE as the word opens toward the water."></a><br>
<b>Footage-filled type</b><br>
<sub><a href="experiments/gallery/g-masked-type">Source</a> · <a href="docs/readme/720p/g-masked-type.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/yx1j0q36wd6z"><img src="docs/readme/g-path-lettering.webp" width="100%" alt="One peach stroke writes the word loop, then retracts from its starting end."></a><br>
<b>Path lettering</b><br>
<sub><a href="experiments/gallery/g-path-lettering">Source</a> · <a href="docs/readme/720p/g-path-lettering.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/48hqhc7bw7pe"><img src="docs/readme/g-variable-font.webp" width="100%" alt="The word PUSH grows heavier and narrower between two moving stops."></a><br>
<b>Variable font axes</b><br>
<sub><a href="experiments/gallery/g-variable-font">Source</a> · <a href="docs/readme/720p/g-variable-font.gif">720p GIF</a></sub>
</td>
</tr>
</table>

#### Compositing

<table>
<tr>
<td align="center" width="33%">
<a href="https://media.tongue.dev/ff3r2r4x4rs6"><img src="docs/readme/g-before-after.webp" width="100%" alt="A diagonal edge sweeps from an architectural elevation into the matching photograph."></a><br>
<b>Masked reveal</b><br>
<sub><a href="experiments/gallery/g-before-after">Source</a> · <a href="docs/readme/720p/g-before-after.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/ayqn4htv6js3"><img src="docs/readme/g-alpha.webp" width="100%" alt="An oak cabinet opens while three colors sweep behind its silhouette."></a><br>
<b>Alpha video</b><br>
<sub><a href="experiments/gallery/g-alpha">Source</a> · <a href="docs/readme/720p/g-alpha.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/3p48q77h3c1y"><img src="docs/readme/g-blend.webp" width="100%" alt="Three offset ink plates slide into register and become one flower."></a><br>
<b>Multiply blending</b><br>
<sub><a href="experiments/gallery/g-blend">Source</a> · <a href="docs/readme/720p/g-blend.gif">720p GIF</a></sub>
</td>
</tr>
</table>

#### Camera and motion

<table>
<tr>
<td align="center" width="33%">
<a href="https://media.tongue.dev/k58s0xdy59dv"><img src="docs/readme/g-camera.webp" width="100%" alt="The camera follows the red trail around a pass, closes in on the summit, and pulls back."></a><br>
<b>Camera tracking</b><br>
<sub><a href="experiments/gallery/g-camera">Source</a> · <a href="docs/readme/720p/g-camera.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/083r7sxc9ss7"><img src="docs/readme/g-3d-cards.webp" width="100%" alt="Three playing cards fan open, turn in perspective, and reveal three aces."></a><br>
<b>Cards in perspective</b><br>
<sub><a href="experiments/gallery/g-3d-cards">Source</a> · <a href="docs/readme/720p/g-3d-cards.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/p7c2vhq86ccq"><img src="docs/readme/g-motion-blur.webp" width="100%" alt="Eight crisp vanes spin into a soft disc, then slow until each vane is visible again."></a><br>
<b>Shutter motion blur</b><br>
<sub><a href="experiments/gallery/g-motion-blur">Source</a> · <a href="docs/readme/720p/g-motion-blur.gif">720p GIF</a></sub>
</td>
</tr>
</table>

#### Transitions and data

<table>
<tr>
<td align="center" width="33%">
<a href="https://media.tongue.dev/76vhzgs9b1pj"><img src="docs/readme/g-morph.webp" width="100%" alt="A wall clock shrinks onto a leather watch strap and expands back onto the wall."></a><br>
<b>Shared-element morph</b><br>
<sub><a href="experiments/gallery/g-morph">Source</a> · <a href="docs/readme/720p/g-morph.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/qa5w4ve82he1"><img src="docs/readme/g-dissolve.webp" width="100%" alt="Dusk breaks across a lighthouse, its lamp comes on, and the night sky dissolves into daylight."></a><br>
<b>Noise dissolve</b><br>
<sub><a href="experiments/gallery/g-dissolve">Source</a> · <a href="docs/readme/720p/g-dissolve.gif">720p GIF</a></sub>
</td>
<td align="center" width="33%">
<a href="https://media.tongue.dev/f2h8dydtz1a8"><img src="docs/readme/g-chart.webp" width="100%" alt="A point traces an elevation profile while the height in metres follows the same samples."></a><br>
<b>Data-driven chart</b><br>
<sub><a href="experiments/gallery/g-chart">Source</a> · <a href="docs/readme/720p/g-chart.gif">720p GIF</a></sub>
</td>
</tr>
</table>

---

## Quick start

Tongue runs on [Bun](https://bun.sh) 1.3 or later and needs `ffmpeg` and `ffprobe` (with libx264)
on the PATH.

```bash
bun add -g @tongue-core/cli@next             # the `tongue` command (0.1 is in release candidates: @next)

tongue init my-film --template social-post   # tongue.json, film.tsx, scenes/, kit/, assets/
tongue stills my-film --sheet                # look at it
tongue studio my-film                        # live preview, timeline and local annotations
tongue render my-film                        # out/my-film.mp4
```

On [Apple silicon](docs/apple-renderer.md), the CLI qualifies Metal and VideoToolbox
automatically for SDR video. It renders anywhere Bun runs with the WebAssembly raster. On Linux x64 it also installs
`@tongue-core/raster-linux-x64`: the native and GPU rasters (2–3× faster) and hardware encoders.
On [NVIDIA Linux x64](packages/renderer/README.md#nvidia-on-linux-x64), the native renderer uses NVDEC, GPU composition and NVENC automatically when no AMD GPU qualifies. Check it with `tongue doctor`, or pin it with `--renderer nvidia`.
The libraries (`@tongue-core/film`, `project`, `engine`, `ui`) are compiled ES modules with types,
for Bun, Node, browsers and any bundler. Templates: `blank`, `promo` and `social-post`
(`tongue templates`).

In this repo, the demo film runs through the workspace's CLI:

```bash
bun install
cd apps/demo
bunx tongue check src/film.tsx               # ✓ 1065 frames, 35.50 s
bunx tongue render src/film.tsx              # out/film.mp4: 1080p with sound
bunx tongue render src/trattoria.tsx         # the same film for a restaurant: only the kit changes
```

---

## Under the hood

```
film            what agents write: scenes, clips, tracks, transitions, primitives
├─ engine       frame → pixels: evaluate, layout, paint, raster (deterministic, runs anywhere)
├─ project      film projects: film.json (the timeline as data) and scene bundles, and back to the film
│  └─ templates the projects `tongue init` starts from
├─ ui           a film's interface: the player, the timeline as Effect Atoms, unstyled React primitives
│  └─ studio    local preview, timeline and annotations
└─ sdk          init, build, render, check, import, the render pipeline, the studio's server
   └─ cli       the `tongue` command: the SDK behind arguments, with JSON output for agents
```

Dependencies only point one way (`film ← engine ← sdk ← cli`, `film ← project ← templates ← sdk`,
`engine, project ← ui ← studio ← sdk`), and logic lives in the lowest layer that can own it.

<details>
<summary><b>Every package, and the principles behind them</b></summary>

| Layer | Responsibility |
|---|---|
| `packages/film` | The authoring interface agents write against. Pure TypeScript, no dependencies; the most carefully versioned API. |
| `packages/engine` | Turns a film (or one scene) at a frame into pixels. Plain TypeScript in the per-frame path, so it stays fast and identical everywhere. |
| `packages/project` | Film projects: their shape, building one into film.json (the timeline as type-safe data, for timeline UIs) and a bundle per scene, and turning that back into the film with byte-identical frames. No Bun or Node: runs in Bun, browsers and Workers. |
| `packages/templates` | The projects `tongue init` starts from: blank, a vertical social post, a promo with footage. |
| `packages/ui` | What a film's interface is built from: a player (workers, readiness, video, sound), the timeline's state as Effect Atoms, and unstyled React primitives. Build your own studio from it. |
| `packages/studio` | Review films and annotate frames locally with `tongue studio`. |
| `packages/sdk` | Everything you do with a film: import its assets, plan and check it, draw frames, render the film, a range or one clip to video with sound, open it in the studio. Built with Effect v4 (orchestration only); a Promise facade for apps that don't use Effect. Applications build on this. |
| `packages/cli` | A thin shell over the SDK. Agents, scripts and other tools drive Tongue through it. |
| `packages/raster-<platform>` | Prebuilt native and GPU rasterizers, installed per platform as optional dependencies. |
| `crates/` | The rasterizers in Rust: `raster` (WebAssembly + native, byte-identical) and `gpu-raster` (EGL + GLES). |
| `server/` | The render server's container: Bun, ffmpeg with hardware encoders, GPU drivers. |
| `tools/` | End-to-end checks: raster parity on the demo, film projects from every template through the CLI, and the UI's player, timeline and studio in Chrome (`tools/ui-bench`). |
| `apps/` | Showcases, not products: `demo` (the film every layer is tested against) and `frames-worker` (frames on Cloudflare). |

**Principles**

- **Primitives, not concepts.** The package provides structure, motion, camera, pointer, typing,
  text, media, masks, blending, depth, motion blur and transitions. App windows, ad formats and
  playbooks belong to the apps built on top.
- **Scenes are the unit.** A scene is one file with typed props, a kit and a duration; it renders,
  previews and caches on its own. Films arrange scenes as clips on tracks.
- **Storage is the client's.** Tongue takes code and returns frames, info and video. Where scenes
  and films live is up to the application.
- **No type casts.** No `as`, `!` or `any`; untyped input is parsed at the boundary.
- **Independent packages.** [Changesets](RELEASING.md) tracks each package version. Native
  render reports identify the selected backend and its exact artifact digest.

**Hosted media** is a first-class source: declare `video("https://…", { name: "screen", sha256: "…" })`
or `audio("https://…")` in `assets.ts`. The build records identities and hosted preview locations, so
Git-backed studios can read code and manifests without carrying footage. The SDK prepares and caches
media outside the project, and the player fetches a bounded window of previews. Hosts supply their
storage through the [SDK's media options](packages/sdk/README.md#footage).

</details>

**Docs:** [the interface](docs/interface.md) · [authoring](skills/tongue/reference/authoring.md) ·
[CLI](skills/tongue/reference/cli.md) · [SDK](packages/sdk/README.md) · [film.json](docs/film-json.md) ·
[UI and studio](docs/ui.md) · [display list](docs/display-list.md) ·
[render performance](docs/render-performance.md)

## Status

v0.1 is in release candidates. Every layer is built and verified end to end (`bun run verify:full`):
film, engine, the native and GPU rasters, the SDK's render pipeline, the CLI, the UI and the studio,
the render server's image and the Cloudflare frames service (local). What is built, and what isn't yet, is
in [docs/interface.md](docs/interface.md). Packages are published to npm under `@tongue-core`
([RELEASING.md](RELEASING.md)); contributions follow [CONTRIBUTING.md](CONTRIBUTING.md).

## License

MIT ([LICENSE](LICENSE)). The fonts the templates and the studio ship are SIL Open Font License 1.1,
each with its licence text beside it.
