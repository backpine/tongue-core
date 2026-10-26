# A Tongue film

- `film.tsx` is the timeline: which scenes play, for how long, and how they join.
- `scenes/` has one scene per file, named for its id (`scenes/title.tsx` is scene `title`).
- `assets.ts` declares the files the film uses; they live in `assets/`.

```bash
tongue check .              # does it build? (layout, code, timeline)
tongue stills . --sheet     # a contact sheet of frames
tongue stills . --scene title
tongue build .              # dist/: film.json, build.json, a bundle per scene
tongue render .             # out/<name>.mp4
```

Scenes take their content as props (`props={{ headline: "…" }}` in film.tsx), so the same scene
plays with different words. Use `math` from `@tongue-core/film` (not `Math.sin`) in scene code so every
frame is the same everywhere.
