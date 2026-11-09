# @tongue-core/film

What films are written with. Pure TypeScript, no dependencies: it describes a film and plans its
timeline; it never draws (that's `@tongue-core/engine`).

```bash
bun add @tongue-core/film@next     # a film project needs nothing installed: the CLI brings its own
```

## The shape

```tsx
// scenes/pricing.tsx: one scene per file
import { scene, t, Show } from "@tongue-core/film";
import { brand } from "../kit.ts";

export default scene({
  name: "pricing",
  kit: brand,                                    // what it needs from the film's kit
  props: { headline: t.string(), voice: t.voice() },
  duration: ({ voice }) => voice.frames,         // frames
  keys: ["headline"],                            // what it offers to morphs
  render: ({ headline, voice }, kit) => (        // time starts at 0 in here
    <Show from={voice("pricing")} enter="rise">
      <h1 morph="headline" style={{ color: kit.colors.ink }}>{headline}</h1>
    </Show>
  ),
});
```

```tsx
// film.tsx: the timeline
<Film width={1920} height={1080} fps={30} kit={brandValue}>
  <Track id="main">
    <Clip scene={Intro} props={{ voice: segments.intro }} />
    <Transition.Morph frames={24} />
    <Clip scene={Pricing} props={{ headline: "Plans", voice: segments.pricing }} />
  </Track>
  <Track id="broll"><Clip video={footage} in={2} out={6} speed={1.5} from={90} /></Track>
  <Track id="voice"><Clip voice={vo} /></Track>
</Film>
```

Declare hosted media at module scope, usually in `assets.ts`: `video("https://cdn.example/screen.mp4", { name: "screen", sha256: "<64 lowercase hex digits>" })`,
`audio("https://cdn.example/voice.flac", { name: "voice" })`, `image(…)` and `font(…)`.
Local paths relative to the project work too. `sha256` pins immutable content; without it the SDK
revalidates the URL when building. `prepared` can name an application's hosted `tongue.media`
manifest, allowing builds to reuse metadata and previews without downloading originals.
An asset constructor called while drawing throws: every dependency must be declared beforehand.
A film loads what its modules declared plus the
media its clips play; `<Film assets={[…]}>` replaces the declared list. Hosts collect the
declarations with `collectAssets(() => import(film))`, so several films can share a process.

`planFilm(film)` checks it all and works out the timeline (where every clip is, which transitions
join which clips, which morph keys they share); `describePlan(plan)` prints it for an agent.

## As data

What film.json ([docs/film-json.md](../../docs/film-json.md)) is made from lives here:

- **Stable ids.** `planFilm(film, { stableIds: true })`: every track has an `id`; a clip without
  one takes its scene's or asset's name when no other clip would; ids are lowercase words. Never a
  position, so moving a clip keeps its id.
- **Where things were written.** Development JSX (`jsxDEV`, which Bun, sucrase and esbuild call
  with the element's file and line) records an origin on each node; the plan keeps it on every clip
  and transition (`clip.origin`).
- **Props kept.** `instance.props` is what a scene clip was given, checked.
- **Schemas as JSON.** `toJson(schema, value)` and `fromJson(schema, json, assets)` write and read
  props and kits (assets by name), and `schema.jsonSchema` describes the JSON form for forms and
  agents. Markup and narration have no JSON form.

## Modules

| Path | Holds |
|---|---|
| `timeline/` | `Film`, `Track`, `Clip`, `Transition`; planning (`planFilm`), the plan's types, what plays at a frame, text and JSON summaries |
| `scene/` | `scene()` and the primitives scenes are made of: `Stage`, `Show`, `Camera`/`Shot`, `Pointer`, `Typing`, `Say`, `Fill`, `Center`, `Mask`, `MotionBlur` |
| `schema/` | `t`: schemas for props and kits that check, report paths, and narrow without casts |
| `time/` | moments and cues, `now()`, `voiceover()` and its segments |
| `motion/` | eases, springs, enter/exit poses, deterministic math (`math`) |
| `markup/` | the JSX node tree |
| `assets.ts`, `color.ts`, `style.ts` | asset references, the one color reader, the typed style subset |

`@tongue-core/film` is the authoring API; `@tongue-core/film/model` adds what renderers need (node types, time
as the renderer sets it, pose math, frame state).

## Rules for scene code

- Read time only through `now()` and the scene's cues; a frame must depend on nothing else.
- Use `math` from this package, not `Math.sin/exp/pow`, so frames are identical in every runtime.
- Durations, props and kits are checked when the film is planned; errors name the clip and field.
