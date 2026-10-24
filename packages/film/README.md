# @tongue/film

What films are written with. Pure TypeScript, no dependencies: it describes a film and plans its
timeline; it never draws (that's `@tongue/engine`).

## The shape

```tsx
// scenes/pricing.tsx: one scene per file
import { scene, t, Show } from "@tongue/film";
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

Assets are declared where they're used (`font("fonts/Inter.ttf")`, `image(…)`, `audio(…)`,
`video(…)`), with paths relative to the project. A film loads what its modules declared plus the
media its clips play; `<Film assets={[…]}>` replaces the declared list. Hosts collect the
declarations with `collectAssets(() => import(film))`, so several films can share a process.

`planFilm(film)` checks it all and works out the timeline (where every clip is, which transitions
join which clips, which morph keys they share); `describePlan(plan)` prints it for an agent.

## Modules

| Path | Holds |
|---|---|
| `timeline/` | `Film`, `Track`, `Clip`, `Transition`; planning (`planFilm`), the plan's types, what plays at a frame, text and JSON summaries |
| `scene/` | `scene()` and the primitives scenes are made of: `Stage`, `Show`, `Camera`/`Shot`, `Pointer`, `Typing`, `Say`, `Fill`, `Center` |
| `schema/` | `t`: schemas for props and kits that check, report paths, and narrow without casts |
| `time/` | moments and cues, `now()`, `voiceover()` and its segments |
| `motion/` | eases, springs, enter/exit poses, deterministic math (`math`) |
| `markup/` | the JSX node tree |
| `assets.ts`, `color.ts`, `style.ts` | asset references, the one color reader, the typed style subset |

`@tongue/film` is the authoring API; `@tongue/film/model` adds what renderers need (node types, time
as the renderer sets it, pose math, frame state).

## Rules for scene code

- Read time only through `now()` and the scene's cues; a frame must depend on nothing else.
- Use `math` from this package, not `Math.sin/exp/pow`, so frames are identical in every runtime.
- Durations, props and kits are checked when the film is planned; errors name the clip and field.
