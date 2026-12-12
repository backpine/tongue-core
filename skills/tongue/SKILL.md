---
name: tongue
description: Make videos with code using Tongue's `tongue` CLI: start a film project from a template, write scenes in TSX, arrange them on a timeline, look at frames, and render an MP4 with sound. Use when asked to make, edit, preview or render a video, reel, short, promo, social post, title card or animated explainer with Tongue, or when a folder has a tongue.json.
---

# Making a video with the Tongue CLI

Tongue renders videos from code. A **film project** is a folder: `film.tsx` is the timeline,
`scenes/` holds one scene per file, `assets.ts` declares the files it uses. The `tongue` CLI makes
projects, checks them, draws frames to look at, and renders MP4s. Everything is deterministic: a
frame is a pure function of its number.

The loop is always the same: **init → write → check → look → render → verify**. Look at frames
before rendering; it is seconds, a render is longer.

## 0. Make sure it runs

```bash
tongue --version          # tongue v0.1.0-rc.3 or later
```

If it's missing: `bun add -g @tongue-core/cli@next` (needs Bun ≥ 1.3, and `ffmpeg` + `ffprobe` on
the PATH). Nothing else is installed per project: the CLI brings its own `@tongue-core/film`.

**Pass `--json` to every command** and read the one JSON object it prints. Success is on stdout
(`{"ok":true,…}`); a failure is on stderr (`{"ok":false,"error":{"tag","message"}}`) with exit
code 2 (the film or an argument is wrong: fix it), 3 (the machine: ffmpeg, a device, a crash) or 64
(the command line doesn't parse). `tongue check` is the exception: it prints its problems on
stdout and exits 2. Every message says what to change.

## 1. Start a project

```bash
tongue templates --json                                  # blank (16:9), promo (16:9, footage), social-post (9:16)
tongue init my-film --template social-post --json       # a new or empty folder
```

Pick the template closest to the request, then change it. Read the project's `README.md`: it
lists its scenes and their props. The shape:

```
my-film/
  tongue.json      name, the tongue version, the template
  film.tsx         the timeline: <Film> → <Track> → <Clip>, <Transition>
  assets.ts        every file the film uses: font(), image(), video(), audio()
  scenes/<id>.tsx  one scene each; the file name IS the scene's name
  kit/             (some templates) the brand every scene reads: colours, fonts
  assets/          fonts, images, footage
  .tongue/, dist/, out/   generated; never edit
```

## 2. Write scenes and the timeline

A scene is one file whose default export is `scene({...})`, and its `name` must equal the file
name (`scenes/stat.tsx` → `name: "stat"`). It renders JSX with inline styles; time inside it starts
at 0.

```tsx
// scenes/stat.tsx
import { Center, Fill, now, scene, Show, Stage, t } from "@tongue-core/film";
import { inter } from "../assets.ts";

export default scene({
  name: "stat",
  props: { value: t.number(), label: t.string({ maxLength: 40 }) },
  duration: 90,                                   // frames (30 fps → 3 s); or ({ props }) => frames
  keys: ["label"],                                // elements it offers to Transition.Morph
  render: ({ value, label }) => {
    const count = Math.round(value * now().progress(6, 40, "glide"));   // 0 → value over frames 6–40
    return (
      <Stage style={{ fontFamily: inter }}>
        <Fill color="#0f1115" />
        <Center>
          <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 24 }}>
            <div style={{ height: 220, fontSize: 200, fontWeight: 700, color: "#f4739b" }}>{String(count)}</div>
            {/* The label's box is there before it appears, so the number doesn't move. */}
            <div style={{ height: 72 }}>
              <Show from={30} enter="rise">
                <div morph="label" style={{ fontSize: 56, color: "#f5f3ee", whiteSpace: "nowrap" }}>{label}</div>
              </Show>
            </div>
          </div>
        </Center>
      </Stage>
    );
  },
});
```

```tsx
// film.tsx
import { Clip, Film, Track, Transition } from "@tongue-core/film";
import Outro from "./scenes/outro.tsx";
import Stat from "./scenes/stat.tsx";
import Title from "./scenes/title.tsx";

export default (
  <Film width={1920} height={1080} fps={30} background="#0f1115">
    <Track id="main">
      <Clip scene={Title} props={{ headline: "Q3 in numbers" }} />
      <Transition.Fade frames={15} />
      <Clip scene={Stat} props={{ value: 1240, label: "new customers" }} id="customers" />
      <Transition.Push frames={14} direction="left" />
      <Clip scene={Outro} props={{ line: "Made with Tongue" }} />
    </Track>
  </Film>
);
```

Rules that keep frames right:

- **Time only through `now()`** (`now().progress(a, b, ease)`, `now().frame`) and `Show from/until`.
  Never `Date`, `Math.random()`, timers or state: a frame must depend on its number alone.
- **Use `math` from `@tongue-core/film`** (`math.sin`, `math.lerp`, `math.clamp`…), not
  `Math.sin/cos/pow/exp`, so frames are identical everywhere. `Math.round/min/max/abs` are fine.
- **Give appearing things a fixed box.** Wrap a `<Show>` in an element with a set `height` (and
  `width` when in a row) so nothing shifts when it appears. Headlines get `whiteSpace: "nowrap"`
  and a `maxLength` on their prop, so they can't wrap into a mess.
- **Text needs a font.** Set `fontFamily` once on `<Stage style={{ fontFamily: inter }}>` (or on
  any ancestor). Careful with JSX whitespace: spaces between a tag and `{…}` on the same line are
  text too.
- **Declare every asset at module scope in `assets.ts`.** Prefer hosted URLs for application media:
  `video("https://…/screen.mp4", { name: "screen", sha256: "<64 hex digits>" })`; local paths relative
  to the project also work. Import the reference where it's used: `fontFamily: inter`,
  `<img src={photo} />`, `<Clip video={footage} />`. Never construct assets inside `render`.
  Portable remote builds need the host's media store (`TONGUE_MEDIA_DIR` and `TONGUE_MEDIA_URL`) or
  a declaration's hosted `prepared` manifest. `tongue studio` supplies a local store automatically.
- **Props are typed by `t`** and checked when the film is planned: a wrong or missing prop is an
  error naming the clip and field. Media clips (`image`, inline markup) need `duration` (frames).
- **Time is the scene's own** everywhere inside it, nested `<Show>`s included: every `from` counts
  from the scene's first frame.
- **Vertical social video (1080×1920):** keep text out of what the apps draw over it: 230 px at the
  top, 430 px at the bottom, 72 px on the left, 150 px on the right (`social-post`'s `kit/ui.tsx`
  exports this as `SAFE`).

How long it runs: clips on a track play one after another, and a transition overlaps the next
clip's first frames without shortening anything, so a track lasts the sum of its clips (the film
is its longest track). A clip without an `id` takes its scene's (or asset's) name, which is what
points like `hook+45` use; `tongue info` lists them.

The full authoring API (primitives, enter/exit presets, eases, styles, masks, blending, depth, motion
blur, media, kits, transitions, narration): [reference/authoring.md](reference/authoring.md).

## 3. Check it

```bash
tongue check my-film --json     # builds, imports assets, plans; no pixels. exit 2 = problems
tongue info my-film --json      # the timeline: every clip's start/end, transitions, assets
cd my-film && bunx -p typescript tsc -p .     # the types: styles, props, imports (exit 1 = errors)
```

`check` doesn't type-check (rendering needs no TypeScript), and a style property Tongue doesn't
support is ignored when drawing, so run `tsc` too: the project's `tsconfig.json` already points it
at Tongue's types. Fix every problem before looking. `info` is the cheapest way to confirm timing: it is exact text,
where an image is not.

## 4. Look at frames

```bash
tongue stills my-film --sheet --json                     # 8 frames across the film → out/stills/sheet.png
tongue stills my-film 0 45 customers customers+30 end --json   # chosen frames, one PNG each
tongue stills my-film --scene stat --props '{"value":98,"label":"uptime"}' --json   # one scene alone
```

**Open the PNGs and look at them** (read the image files). Check: text inside the frame and not
clipped, nothing overlapping, readable contrast, the right thing on screen at each moment,
transitions mid-way look intentional. Frames are written as `fNNNNN.png` in the `--out` folder
(default `out/stills/`; `--scene` uses `out/stills-<id>/`).

Points name frames: `90` (a frame), `3s`, `50%`, `end` (the last frame), a clip id (`customers`, its
first frame) or a point inside one (`customers+30`, `customers+1.5s`, `customers+50%`). `--scale`
(default 0.5) sizes stills; `--every 15` draws every 15th frame.

Iterate on one scene alone with `--scene <id>` (and `--props` to try other content) until it
looks right, then look at the whole film again.

## 5. Render

```bash
tongue render my-film --scale 0.5 --json        # a fast draft: out/my-film.mp4 at half size
tongue render my-film --encoder x264 --json     # the deliverable: full size, H.264, with sound
tongue render my-film --from customers --to end --out out/part.mp4 --json   # a range [from, to)
tongue render my-film --clip customers --json   # one clip's frames
```

`raster` and `encoder` default to `auto`: the fastest that works on this machine, which can be a
GPU's HEVC encoder. That's right for drafts. **For a video someone will upload or share, add
`--encoder x264`:** H.264 plays everywhere (Instagram, TikTok, browsers); HEVC doesn't. The result
says what it used: `{"ok":true,"out":…,"width":…,"height":…,"frames":…,"duration":…,"raster":…,"encoder":…,"fps":…}`.

## 6. Verify the video

The render already checks its frame count and size. Confirm what you deliver:

```bash
ffprobe -v error -show_entries stream=codec_type,width,height:format=duration -of compact out/my-film.mp4
```

Expect a video stream at the film's size and the film's duration, and an audio stream. The audio
is silent unless the film has sound: music or narration on an audio track
(`<Track id="music"><Clip audio={music} gain={-8} fadeOut={30} /></Track>`) or the typing and
click sounds scenes make. Then tell the user where the file is, its length and size, and what is
in it.

## When something fails

| The message says | Do |
|---|---|
| `scenes/x.tsx doesn't compile: … (line:col)` | fix the syntax at that line |
| `Scene "x" doesn't take these props: props.a: is not one of the fields (…)` | use the fields it lists, with the types its schema wants |
| `Clip "x" … has no length of its own: give it duration (frames) or until` | add `duration={45}` to that clip |
| `<div> has text but no fontFamily` | set `fontFamily` on the `Stage`; look for stray spaces next to `{…}` on one line |
| `asset: font "inter": no file at assets/…` | put the file there or fix the path in `assets.ts` |
| `Frame 60: <message>` (render or stills) | the scene threw at that frame; draw it with `stills <frame>` and fix the scene |
| `There is no clip "x"` / `There is no scene "x"` | use one of the ids it lists (`tongue info`) |
| `<div> is italic, but font "x" has no italic file` | declare it: `font("x.ttf", { italic: "x-italic.ttf" })` |
| `fontAxes: font "x" has no axis "Y"; it has …` | use one of the axes it lists |
| `<video> can't go inside <MotionBlur>` (or `<Camera>`, `<Pointer>`) | put it beside the MotionBlur |
| `The range … is empty` / `isn't inside the film` | `--to` comes after `--from`, both within the film |

All commands, flags and JSON shapes: [reference/cli.md](reference/cli.md).

## Showing a person

`tongue studio my-film` serves a player, timeline and local annotations at `http://127.0.0.1:4420` (`--port` to change) and
reloads on every save. It runs until stopped, so start it in the background and give the user the
URL; agents don't need it to check their own work.

For project feedback, run `tongue --json annotations list --project my-film`. Read each relevant
note with `annotations read <id>`. After making and verifying the requested change, record the
result with `annotations address <id> "What changed"` and finish with `annotations close <id>`.
Use the same project flag for each command.
