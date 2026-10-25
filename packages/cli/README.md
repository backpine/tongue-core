# @tongue/cli

The `tongue` command: plan, check, preview and render Tongue films. Every command is one call into
`@tongue/sdk`; the CLI only parses arguments and prints. `--json` makes every command print one JSON
object, so agents can drive it.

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
tongue backends                            # rasters and encoders that work on this machine
tongue dev src/film.tsx                    # the browser player at :4410, reloading on every edit
```

Every command that takes a film takes a project folder (with `tongue.json`) or a film module
(`film.tsx`). A project is built first and everything renders from its build.

Points in the film (frames for `stills`, `--from`/`--to`) are a frame (`90`), seconds (`3s`,
`2.5s`), a share (`50%`), a clip by id (`site`: its first frame), a point inside a clip (`site+30`,
`site+1.5s`, `site+50%`) or `end`.

`render` flags: `--out`, `--scale`, `--clip`, `--scene` and `--props` (one scene of a project),
`--from`, `--to`, `--raster auto|native|wasm|gpu` (or
`TONGUE_RASTER`), `--encoder auto|x264|vaapi-hevc|…`, `--workers`, `--crf`, `--preset` (x264),
`--qp` (hardware).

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
runs it and resolves to the exit code), `src/root.ts` (`--json` and printing), `src/commands/`
(one file per command), `src/points.ts` (frame / seconds / share parsing). Tests run the command
line end to end on the SDK's fixture films.
