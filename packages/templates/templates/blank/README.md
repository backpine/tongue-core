# A Tongue film

- `film.tsx` is the timeline: which scenes play, for how long, and how they join.
- `scenes/` has one scene per file, named for its id (`scenes/title.tsx` is scene `title`).
- `assets.ts` declares media at module scope. Application footage normally uses hosted URLs;
  the template's local fonts live in `assets/` so it also works offline.

For hosted footage, declare `video("https://…/screen.mp4", { name: "screen", sha256: "<64 hex digits>" })`.
Set `TONGUE_MEDIA_DIR` and `TONGUE_MEDIA_URL` to the host's prepared-media store for portable builds,
or supply a hosted `prepared` manifest on the asset. Studio serves a local media store automatically.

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
