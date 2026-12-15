# @tongue-core/cli

For hosted footage, declare HTTP(S) URLs in `assets.ts`, optionally pinned with `sha256`.
`tongue render` downloads and verifies video originals into a shared cache before drawing.
`tongue studio` serves locally prepared previews automatically. Portable `tongue build` output
uses the media store configured by `TONGUE_MEDIA_DIR` and `TONGUE_MEDIA_URL`, or an asset's hosted
`prepared` manifest; remote media bytes are excluded from `dist`. `TONGUE_MEDIA_CACHE` overrides
the shared cache directory. Existing local asset paths continue to work.

The `tongue` command: plan, check, preview and render Tongue films. Every command is one call into
`@tongue-core/sdk`; the CLI only parses arguments and prints. `--json` makes every command print one JSON
object, so agents can drive it.

```bash
bun add -g @tongue-core/cli@next           # needs Bun ≥ 1.3, and ffmpeg + ffprobe on the PATH
```

```bash
tongue templates                           # what init starts from: blank, social-post, promo
tongue init my-film --template social-post # a film project: tongue.json, film.tsx, scenes/, assets/
tongue build my-film                       # my-film/dist: film.json, build.json, a bundle per scene
tongue stills my-film --scene hook         # one scene of a project on its own (--props '{…}' to try others)
tongue render my-film --scene cta --props '{"action":"Try it","detail":"Today"}'
tongue info src/film.tsx                   # import assets, print the timeline
tongue check src/film.tsx                  # problems and warnings; exits 2 when there are problems
tongue stills src/film.tsx                 # a contact sheet of 8 frames across the film
tongue stills src/film.tsx 90 3s 50% site+30 --sheet --scale 0.5
tongue render src/film.tsx                 # out/film.mp4, with sound
tongue render src/film.tsx --clip site     # one clip's frames
tongue render src/film.tsx --from 3s --to 10s --scale 0.5 --encoder x264
tongue render my-film/dist                 # a build renders too, with the project's footage
tongue render build/ --source screen=/media/screen.mp4 --source camera=/media/camera.mp4   # a build on its own
tongue studio my-film                      # live preview, timeline and annotations at 127.0.0.1:4420
tongue studio --remote https://cdn.example/films/promo/   # a build served anywhere
```

`info`, `check`, `stills` and `render` take a project folder (with `tongue.json`), a build folder
(with `build.json`, what `tongue build` writes) or a film module (`film.tsx`); `build` and `studio`
take a project. A project is built first and everything renders from its build. `studio` listens on
127.0.0.1 (this machine only) unless `--host` says otherwise.

Renders and stills decode every video from its original file. A video whose file isn't there fails
before anything is drawn (exit 2, naming the video and where it looked); a frame ffmpeg can't
decode fails the render (exit 3, `Frame <n>: Video "<name>": …`). A build inside a project
(`my-film/dist`) finds its footage in the project; a build on its own needs `--source <video>=<path>`
for each video that isn't beside it.

Points in the film (frames for `stills`, `--from`/`--to`) are a frame (`90`), seconds (`3s`,
`2.5s`), a share (`50%`), a clip by id (`site`: its first frame), a point inside a clip (`site+30`,
`site+1.5s`, `site+50%`) or `end`. As a frame to draw, the film's end (`end`, `100%`) is its last
frame; as the end of a range it is the film's length.

`render` flags: `--out` (default `out/<film>.mp4`), `--scale`, `--clip`, `--scene` and `--props`
(one scene of a project), `--source` (a build's footage), `--from`, `--to`, `--raster auto|native|wasm|gpu` (or
`TONGUE_RASTER`), `--encoder auto|x264|vaapi-hevc|…`, `--workers`, `--crf`, `--preset` (x264),
`--qp` (hardware). `auto` takes the fastest exact raster here and the first encoder that works at
the render's size; naming one that can't run says what it needs.

The default pipeline is `--renderer ffmpeg`. In a source workspace with the
[optional AMD renderer](../renderer/README.md) built, use
`tongue render src/film.tsx --renderer amd --json` for native SDR30 export.
It probes the GPU before importing the film. Use `--device /dev/dri/renderD129`
to pin a render node by path. Incompatible hardware or input returns an error.
The AMD profile defaults to one worker and H.264 QP 12. Its JSON report includes
per-worker transfer and memory counters under `profile.device`.

## Local annotations

Press **N** in Studio or right-click a track to annotate a frame. Notes live in the project's
`.tongue/annotations.sqlite` and stay out of rendered films and builds. The CLI works with
Studio stopped. Omit `--project` when running inside the project.

```sh
tongue --json annotations list --project my-film
tongue --json annotations read 1 --project my-film
tongue --json annotations address 1 "Extended the title by one second." --project my-film
tongue --json annotations close 1 --project my-film
```

Use the ID from the list. After editing and verifying the film, record a response with
`address` before closing. Closed notes remain readable. See the [Studio controls](../studio).

## For agents

```
$ tongue --json check film.tsx
{"ok":false,"problems":[{"kind":"timeline","message":"Track \"main\" ends with a transition after \"intro\"; …"}],"warnings":[],"summary":null}
$ tongue --json render film.tsx --raster metal
{"ok":false,"error":{"tag":"UsageError","message":"Invalid value for flag --raster: \"metal\". Expected: …"}}
```

Results go to stdout as `{"ok": true, …}`; failures go to stderr as
`{"ok": false, "error": {"tag", "message"}}`. Exit codes: `0` ok, `2` the input is wrong (the
film, an argument), `3` the machine is (ffmpeg, a device, a crash), `64` the command line doesn't
parse.

## Layout

`src/bin.ts` (the executable), `src/main.ts` (the command tree and error handling; `cli(args)`
runs it and resolves to the exit code), `src/root.ts` (`--json` and printing), `src/arguments.ts`
(the film argument and the flags commands share, and how they become `openFilm`'s options),
`src/commands/` (one file per command). Everything else is the SDK's: points and ranges
(`parsePoint`, `parseRange`), default outputs, and progress (`renderVideoEvents`), so a command line
of your own on `@tongue-core/sdk` behaves the same. Tests run the command line end to end on the
SDK's fixture films and on template projects and their builds.
