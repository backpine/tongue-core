# The interface

What agents and applications write, and what Tongue does with it. This is the design as built
(v0.1); what is designed but not built yet is listed at the end. Package READMEs have the details:
[film](../packages/film/README.md), [engine](../packages/engine/README.md),
[project](../packages/project/README.md), [templates](../packages/templates/README.md),
[sdk](../packages/sdk/README.md), [cli](../packages/cli/README.md),
[ui](../packages/ui/README.md), [studio](../packages/studio/README.md). Film projects and film.json
have their own document, [film-json.md](film-json.md), and so do the UI and the studio,
[ui.md](ui.md).

Agents write **scenes**; software (or an agent) arranges them as **clips** on the **tracks** of a
**film**; everything renders anywhere (laptop, server, browser, Cloudflare) with byte-identical
frames. Only primitives live in the packages; concepts (app windows, ad formats, playbooks) are
built on top by apps.

## The pieces

| Piece | What it is |
|---|---|
| **Scene** | One file, `export default scene({...})`: props, kit, duration, morph keys, render. Code, written by an agent. |
| **Clip** | A scene, inline markup, a video, an image, an audio file or narration, placed on a track. |
| **Track** | A layer of the film. Visual tracks stack (later on top); audio tracks mix. |
| **Transition** | Placed on a track between two clips; scenes don't know about each other. |
| **Film** | The timeline: size, fps, background, kit, tracks. Pure structure. |
| **Kit** | What every scene in a film shares (colours, fonts, photos). The app defines its shape; the film supplies it once. |
| **Project** | A folder in a fixed shape: `tongue.json`, `film.tsx`, one scene per file in `scenes/`. Built into film.json and a bundle per scene. |
| **film.json** | The timeline as type-safe data: what timeline UIs read. Assembled with the bundles, it is the film again, frame for frame. |
| **Template** | A complete project to start from (`tongue init --template`). |

## Scene

```tsx
import { scene, Show, t } from "@tongue-core/film";
import { siteKit } from "../kit.ts";

export default scene({
  name: "pricing",
  kit: siteKit,                                           // the kit it needs (see Kit)
  props: { headline: t.string(), voice: t.voice() },      // typed, and checked when the film is planned
  duration: ({ voice }) => voice.frames + 15,             // frames: a number, or a function of the props
  keys: ["headline", "hero", "cta"],                      // what it offers to morphs
  render: ({ headline, voice }, kit) => (                 // time starts at 0 inside the scene
    <Show from={voice("pricing")} enter="rise">
      <h1 morph="headline" style={{ fontFamily: kit.fonts.display, color: kit.colors.primary }}>{headline}</h1>
    </Show>
  ),
});
```

- **Local time.** `now()` and every `from`/`until`/`at` inside a scene count from the clip's start.
- **Inputs, not globals.** Copy, narration, assets and the kit come in as props and kit, so a scene
  is reused across films, businesses and sizes.
- **Narration as a prop.** `t.voice()` takes a voiceover or a segment of one
  (`vo.segment("out of the box", "you can even")`). `voice("pricing")` is that word's frame inside
  the scene and `voice.frames` the segment's length, so a scene sizes itself to its words. `<Say
  voice={voice}>` shows words as they are spoken; `<Typing>` can follow them.
- **Props schema.** `t` describes props once: TypeScript infers their type for `<Clip props>`, and
  the same schema checks them at plan time with paths in its errors (`props.lead.name: expected a
  string`). Schemas: `string number boolean oneOf color at markup voice font image video audio list
  optional object kit`.
- **Declared keys.** The keys a scene offers to morphs are part of its interface; planning reports
  a morph whose clips share none.
- **Primitives:** layout (block, flex, grid, stack, absolute), text and fonts (italics, a variable
  font's axes, text shadows), images, SVG with fills and strokes (`trim` draws a line along its
  length), video (`<video src={asset} in out speed reverse loop freeze>`), `Stage`, `Show`
  (enter/exit), `Camera` and `Shot`, `Pointer` (`Move`, `Click`), `Typing`, `Say`, `Fill`, `Center`,
  `Mask` (children seen through a shape), `MotionBlur` (samples of a `render` function, averaged).
- **Compositing:** `blend`, `contrast`, `hueRotate`, inset `boxShadow`, `transformOrigin`,
  `perspective` and `perspectiveOrigin` on any element, `corners` to draw one onto a four-sided shape.

## Kit

The things every scene in a film shares. The film passes it once and every scene reads it; swap the
kit and every scene is rebranded with no scene code touched. The packages define no kit: an app
declares its own shape with `t.kit`, and scenes say which kit they need.

```ts
export const siteKit = t.kit({
  colors: { primary: t.color(), accent: t.color(), deep: t.color() },
  fonts: { display: t.font(), body: t.font() },
  photos: t.list(t.image()),
});
export const oakline = siteKit.of({ colors: { … }, fonts: { … }, photos: [ … ] });   // typed against the shape
```

- In scenes, `render: (props, kit) => …` gets `kit` typed by the scene's `kit:` (`kit.colrs` is a
  compile error).
- `siteKit.of(value)` types a kit value where it is written. When the film is planned, its kit is
  checked against the kit of every scene that declares one; a scene without a kit ignores it.
- The aspect ratio is not in the kit: it comes from the film, and scenes lay out for whatever size
  they get.

The demo shows it: `launchFilm(oakline)` and `launchFilm(trattoria)` are the same film for a tree
service and a restaurant.

## Film, tracks and clips

```tsx
<Film width={1920} height={1080} fps={30} background="#111214" kit={oakline}>
  <Track id="main">
    <Clip video={launch} in={19} out={25} speed={2} id="cold-open" />
    <Transition.Fade frames={18} />
    <Clip scene={Ask} props={{ voice: segments.ask, prompt }} id="ask" />
    <Transition.Morph frames={26} ease="glide" others={{ exit: "fade", enter: "rise", stagger: 2 }} />
    <Clip scene={Site} props={{ voice: segments.site, lead }} id="site" />
  </Track>
  <Track id="overlay">
    <Clip from={90} duration={vo.frames} opacity={0.9}><ProgressLine frames={vo.frames} /></Clip>
  </Track>
  <Track id="voice"><Clip voice={vo} from={90} /></Track>
  <Track id="sfx"><Clip audio={whoosh} from={78} out={0.9} gain={-10} fadeOut={8} /></Track>
</Film>
```

- **Clip sources**, one per clip, and only that source's fields type-check:

  | Source | Props |
  |---|---|
  | `scene={S} props={…}` | `props` checked against `S`'s schema (compile time, and at plan time) |
  | children (inline markup) | needs `duration` or `until` |
  | `video={asset}` | `in`, `out` (seconds in the file), `speed`, `reverse`, `freeze`, `fit` |
  | `image={asset}` | `fit`; needs `duration` or `until` |
  | `audio={asset}` | `in`, `out`, `speed` (keeps pitch), `gain` (dB), `fadeIn`, `fadeOut` (frames) |
  | `voice={vo}` | narration: `gain`, `fadeIn`, `fadeOut` |

- **Placement:** in sequence on a track (each after the previous) or at `from`. A clip's length is
  `duration`, `until`, the scene's duration, or its source's `out - in` over `speed`. Every clip
  can have an `id` (for errors, the CLI and the player) and an `opacity`.
- **Rules planning enforces:** clips on one track don't overlap; a track holds visual or audio
  clips, not both; a transition sits between two clips that meet. Errors name the clip and say
  what to change.
- **TSX first, data after.** The timeline is typed TSX. A project's build turns it into film.json
  (ids, times, props by their scenes' schemas, assets by name, the line each clip is on), which
  UIs read and which renders exactly as the TSX does ([film-json.md](film-json.md)).

## Transitions

- On a track, between two clips. The incoming clip starts where the outgoing one ends; the
  transition covers the incoming clip's first frames while the outgoing clip is held past its end
  (its scene keeps evaluating, so finished animations hold).
- `Transition.Dissolve`: the incoming clip appears through noise that eats the outgoing one away, with
  a fixed pattern (`cloud`, `ridged`), a size, and optionally a colored edge. Drawn by the raster, so
  it stays byte-identical everywhere.
- `Transition.Morph`: elements with the same key travel between the two clips (position, size,
  colour, radius, shadow); text travels by glyph when the words match and crossfades when not;
  images fly; unmatched elements leave and arrive with `others`. Falls back to a crossfade when
  nothing is keyed. `Transition.Fade`, `Transition.Wipe` and `Transition.Push` (with `direction`)
  need nothing from the scenes. All take `frames` and `ease`.

## Media

- **Clip timing** is one function for every clip: film frame → source time, covering `in`/`out`,
  `speed`, `reverse` and `freeze`.
- **Video frames, by environment:** a render decodes each video with ffmpeg in order (restarting
  on jumps); the UI's player decodes the H.264 proxy segments import makes, with WebCodecs, to the
  same pixels; the Cloudflare frames service shows the poster made at import.
- **Audio:** clips are mixed with trims, gains, fades and pitch-keeping time-stretch, together with
  the typing and click sounds scenes make.
- **Import** prepares everything once, cached by file size, time and options: fonts → TrueType,
  images → QOI, audio → WAV, video → facts + a poster.

## What an agent can do

| | CLI | SDK |
|---|---|---|
| Start a project from a template | `tongue init my-film --template social-post` (`tongue templates` lists them) | `initProject`, `listTemplates` |
| Build a project: film.json, build.json, a bundle per scene | `tongue build my-film` | `buildFilm` |
| One scene of a project on its own | `tongue stills my-film --scene hook --props '{…}'`, `tongue render --scene` | `openFilm(path, { scene })` |
| Read the timeline: clips, times, transitions, shared keys, warnings | `tongue info` | `openFilm` + `describeFilm` |
| Check a film without rendering | `tongue check` (exit 2 on problems) | `checkFilm` |
| Look at frames | `tongue stills film.tsx 90 3s site+30 --sheet` | `renderStills`, `renderSheet` |
| Render the film, a range or one clip | `tongue render [--from] [--to] [--clip]` | `renderVideo` |
| Open a project in Studio with live rebuilds | `tongue studio my-film` | `studioServer`, or `@tongue-core/ui` |
| List project annotations | `tongue --json annotations list --project my-film` | `listAnnotations` |
| Review one annotation | `tongue annotations read 1`, `address 1 "Response"`, `close 1` | `reviewAnnotation` |
| Open a build served anywhere | `tongue studio --remote <url>` | `createPlayer` + `load({ build: url })` |
| Know the machine: which rasters and encoders work | (render's `auto` picks; naming one that can't run says why) | `listBackends` |

`--json` gives every result and error as one JSON object. Text first: the timeline as text is
cheaper and more exact for an agent than an image; images confirm the look.

## Player

`@tongue-core/ui/player` is the viewport for editors that clients build ([docs/ui.md](ui.md)).
**The host owns the playhead**: `load` (a build's URL), `seek`, `play`, `pause`, `setRange`, and
events for frames, loads, readiness, errors and the end. Frames render in Web Workers with the same
engine (byte-identical to the CLI's), only once every file they need has loaded; the soundtrack is
mixed a few seconds at a time and Web Audio is the clock. `reload()` swaps in a rebuilt film and
keeps the playhead.

## Storing and rendering

- **Storage is the client's.** Tongue takes code and returns frames, info and video; where scenes
  and films are kept is up to the application.
- **Anywhere, identically.** The same engine runs in Bun (CLI, SDK, the render server's container),
  browsers and Cloudflare Workers. The native raster is byte-identical to the wasm one; the GPU
  raster is within a few levels.
- **Fast renders.** Warm worker processes, closed-GOP segments, a parallel soundtrack, a
  stream-copy join; hardware encoders when the machine has them.

## Decisions

| Question | Decision |
|---|---|
| Track or layer? | **Track** (editing vocabulary; "layer" stays a raster term). |
| A scene whose length depends on its narration | The narration segment is a `t.voice()` prop; `duration` can be a function of props; cues are local. |
| Kit: fixed shape or free-form? | **Typed, app-defined** with `t.kit`; the packages define none; scenes declare the kit they need. |
| Blend modes | A short list (`multiply screen overlay soft-light color-dodge`), on elements and clips, drawn where layers composite. An element with its own opacity, blur or blend isolates what is inside it, as in CSS. |
| Masks | One element, `<Mask by={markup}>`, whose shape is ordinary markup, instead of a mask language in styles. Only alpha counts. |
| Motion blur | `render` is a function, not children: children are worked out once, so they'd silently not blur. The compiler rules that out. |
| Custom shaders | No: they would give up byte-identical frames. A fixed set of transitions lives in the raster (Dissolve), and a shader effect rendered elsewhere can come in as a video clip. |
| 3D | No engine. `turn`, `tilt`, `perspective` and `corners` over the raster's projective map: an app projects its own faces. |
| Where scenes and films are stored | **The client's concern.** |
| Timeline as code or data | TSX first; film.json is extracted from it at build time, written and read by the same `t` schemas, and proven to reproduce the film. |
| A scene on its own, or the film? | The film is what renders; one scene alone is a one-clip film of it (`sceneFilmDoc`). |
| Where projects keep their dependencies | Nowhere: the CLI compiles projects with its own `@tongue-core/film`; `.tongue/types` points editors at it. |
| Transitions | On the timeline between clips; library primitives (morph, fade, wipe, push, dissolve). |
| A film's assets | What its modules declare, collected per film by the host; `<Film assets>` overrides. |
| Video in previews | Proxy segments decoded with WebCodecs in the UI's player; the poster on Cloudflare; the source in renders. |

## Not built yet

- **Real video frames on Cloudflare** (the frames service shows the poster).
- **Live timeline edits without a rebuild:** today an edit rebuilds the project and the studio
  reloads it, keeping the playhead.
- **More of the film as data:** narration (voiceovers and cues), inline clips and markup props
  build from film.tsx only; film.json refuses them, naming the clip.
- **Editing film.json** in a UI (the timeline components) and building from it, instead of from
  film.tsx.
- **Remote templates** (a TemplateSource over a URL).
- **Content hashes for caching** frames and segments, and **incremental renders** that redo only
  the clips that changed.
- **The element tree in `info`** (ids, boxes, timing, keys at a frame), beyond the timeline.
- **`above` for track order**.
- **Shapes other than straight lines in `corners`**, and mipmaps for layers warped far below their
  size: a mapped element is sampled bilinearly, so keep its box about the size it appears.
