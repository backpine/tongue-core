# @tongue-core/studio

Tongue's studio: one film in the browser, with its player, its timeline and an inspector. Built from
[@tongue-core/ui](../ui) and nothing else, styled in Tongue's brand. `tongue studio` serves it.

```sh
tongue studio my-film                                   # a project: built, served, rebuilt on every edit
tongue studio --remote https://cdn.example/films/promo/ # a build served anywhere
```

- **A project** is built (`.tongue/builds/<id>`) and served at `/build/`, in the same shape a static
  host serves a build. Every edit rebuilds it; the studio reloads it in place (the playhead stays,
  unchanged files aren't fetched again). A build that fails says so in the top bar, and the last
  film stays up.
- **A remote build** is any folder with `build.json` (what `tongue build` writes to `dist/`), served
  with CORS. The studio loads it exactly as it loads a local one. `?build=<url>` in the address bar
  opens another.

What it shows: the film on a stage (a quiet "drawing…" while the frame on screen isn't the
playhead's, sharp); play, step, jump to edits, zoom; the timeline with a ruler you scrub, filmstrips
of each clip, what is loaded (the green line under the ruler) and the playhead; an inspector for the
selected clip (its timing, source, props and where it is written) or the film. Keys: Space plays,
←/→ step (Shift: a second), ↑/↓ jump between edits, Home/End, = and − zoom, 0 fits. The inspector and timeline also show what film.json says about the drawing: a clip's blend and opacity, and each transition's kind, noise and edge. What a scene draws inside itself (masks, strokes, perspective) is in its code, and shows in the picture.

`window.tongueStudio` drives it from outside (an agent, a check): the frame, the state, seek, play,
select, whether it has settled, and a hash of any frame's pixels.

## Files

| | |
|---|---|
| `src/main.tsx` | the entry `tongue studio` bundles (with `@tongue-core/ui/player/worker`) |
| `src/studio.tsx` | the app: top bar, stage, transport, inspector, timeline |
| `src/page.ts` | the HTML that serves it, with its config (where the build is) |
| `src/automation.ts` | `window.tongueStudio` |
| `assets/` | the stylesheet and Inter (OFL) |

Checked end to end by `tools/ui-bench/studio-check.ts`: a project opened, inspected, played and
edited live; the same project's build opened from another origin; every frame compared with Bun's.
