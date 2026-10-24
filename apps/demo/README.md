# demo (showcase)

A 35-second launch video for Heysegment Sites that uses every capability of Tongue, and the test
bed every layer is checked against. Not a product.

| Track | What it shows |
|---|---|
| `main` | a video cold open (trimmed, double speed) → fade → three narrated scenes joined by morphs |
| `overlay` | an inline clip (a progress line) over the narrated part |
| `voice` | the narration, placed after the cold open |
| `sfx` | a whoosh into the first scene (gain, fade) |

The scenes (`src/scenes/`) take typed props (their narration segment, the prompt, the lead) and
read the kit (`src/kit.ts`): the client business. `launchFilm(trattoria)` makes the same film for
a restaurant without touching a scene.

```bash
bun run check                # tongue check: loads, imports assets, plans
bun run info                 # the planned timeline (tongue info; --json for the summary)
bun run stills               # a contact sheet of 8 frames
bun run dev                  # the browser player, reloading on every edit
bun run render               # out/film.mp4 (bun run render:trattoria for the restaurant)
bun test                     # plans, narration sync, kit swaps
```

`src/film.tsx` is the film (`launchFilm(oakline)`); `src/trattoria.tsx` is the same film with the
restaurant's kit.

Assets: fonts are OFL (`assets/source/fonts/OFL-*.txt`); photo credits in `assets/CREDITS.md`;
`video/launch.mp4` is an earlier render of this film; `audio/whoosh.wav` is generated noise.
