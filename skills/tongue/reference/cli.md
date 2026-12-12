# CLI reference

`tongue <command> [flags]`. `--json` (anywhere) prints one JSON object: the result on stdout as
`{"ok":true,…}`, or a failure on stderr as `{"ok":false,"error":{"tag","message"}}`. Without it,
results are text and progress goes to stderr.

**Exit codes:** `0` ok · `2` the input is wrong (the film, a point, a prop: fix it) · `3` the
machine is (ffmpeg missing, a device, a crash) · `64` the command line doesn't parse.

`<film>` is a project folder (with `tongue.json`) or a film module (`film.tsx`). Commands that take
a project default to the current folder where noted.

## Points

Where in a film, for `stills` frames and `render --from/--to`:

| Write | Means |
|---|---|
| `90` | frame 90 |
| `3s`, `2.5s` | seconds |
| `50%` | a share of the film |
| `end` | the film's end: its last frame for `stills`, its length for `--to` |
| `site` | clip `site`'s first frame (ids from `tongue info`) |
| `site+30`, `site+1.5s`, `site+50%` | a point inside clip `site` |

## Commands

### `tongue templates`

Lists the templates: `{ templates: [{ name, title, description, width, height, fps, tags }] }`.
Today: `blank` (1920×1080, a title and an outro), `promo` (1920×1080, footage, a still, lower
thirds), `social-post` (1080×1920, a photo hook, a list, a call to action).

### `tongue init [dir] --template <name> [--name <name>]`

A new project in a new or empty folder (default: here); `--template` takes a name or a template
folder (default `blank`). → `{ root, name, template, files }`.

### `tongue check <film>`

Builds, imports assets and plans, without drawing. → `{ ok, problems: [{ kind, file, message }],
warnings, summary }`; exits 2 when there are problems (and still prints the object on stdout).

### `tongue info <film>`

The timeline. → `{ film, summary: { width, height, fps, length, seconds, tracks: [{ id, kind,
clips: [{ id, kind, what, start, end }], transitions: [{ style, from, to, start, end, sharedKeys }]
}], assets, warnings }, assets: { imported, unchanged } }`. Times are frames.

### `tongue build [project] [--out <dir>]`

Builds a project into `dist/` (or `--out`): `build.json`, `film.json` (the timeline as data) and a
bundle per scene; what `studio --remote` and players load. → `{ dir, manifest, files, film }`.
Not needed before `stills` or `render`: they build what they need.

### `tongue stills <film> [at...]`

Draws frames as PNGs. With no points and no `--every`: a sheet of 8 frames across the film.

| Flag | |
|---|---|
| `at...` | points to draw (see Points); repeats collapse |
| `--every <n>` | every n-th frame, and the last |
| `--scale <0–4>` | of the film's size (default `0.5`) |
| `--out <dir>` | default `out/stills` (`out/stills-<scene>` with `--scene`) |
| `--sheet` | also tile them into one labelled `sheet.png` |
| `--columns <n>` | sheet columns (default 4) |
| `--scene <id>` | one scene of a project on its own, as a one-clip film |
| `--props '<json>'` | props for `--scene` (default: those of the first clip that plays it) |

→ `{ stills: [{ frame, path }], sheet? }`. Files are `fNNNNN.png`. Paths are absolute, unless
`--out` was relative (then they are relative to where you ran it).

### `tongue render <film>`

An MP4 (H.264 or HEVC) with AAC sound.

| Flag | |
|---|---|
| `--out <file>` | default `out/<name>.mp4` (`out/<name>-<scene>.mp4` with `--scene`) |
| `--scale <0–4>` | of the film's size (default 1); sizes are rounded to even |
| `--from <point>` `--to <point>` | the range `[from, to)` |
| `--clip <id>` | one clip's frames |
| `--scene <id>` `--props '<json>'` | one scene of a project on its own |
| `--raster auto\|native\|wasm\|gpu` | who draws (default `auto`: the fastest exact one; `gpu` is close but not byte-exact) |
| `--encoder auto\|x264\|vaapi-hevc\|vaapi-h264\|…` | who encodes (default `auto`: the first that works here) |
| `--workers <n>` | render processes (default: one per physical core) |
| `--crf <n>` `--preset <name>` | x264 quality (default 14) and preset (default `veryfast`) |
| `--qp <n>` | hardware encoders' quality (default 18 HEVC, 16 H.264) |

→ `{ out, width, height, frames, duration, raster, encoder, workers, seconds, fps }`. For delivery,
`--encoder x264` (H.264 plays everywhere; `auto` may choose a GPU's HEVC encoder). The MP4 always
has an AAC track, silent when the film has no sound. The render
fails (exit 3) if the file doesn't have exactly the frames and size asked for. A scene that throws
fails it with `Frame <n>: <message>`.

### `tongue studio [project] | --remote <url>`

Serves the studio (player, timeline and local annotations) on `http://127.0.0.1:4420`; a project is rebuilt
and reloaded on every save, keeping the playhead. Runs until stopped.

| Flag | |
|---|---|
| `--port <n>` | default `4420` |
| `--host <ip>` | default `127.0.0.1`; `0.0.0.0` opens it to the network |
| `--no-watch` | don't rebuild on changes |
| `--remote <url>` | open a build served anywhere (the folder `tongue build` wrote, behind a URL that allows CORS) |

### `tongue --json annotations`

Run in the project folder or append `--project <folder>`. Studio can be closed.

- `list` returns `annotations` in frame order, including closed notes.
- `read <id>` returns `annotation`. Frames start at 0. A null track means the whole timeline.
- `address <id> "What changed"` records the response after you edit and verify the film.
- `close <id>` closes an addressed note and keeps its response.

## Environment

| Variable | |
|---|---|
| `TONGUE_RASTER` | the default for `--raster` |
| `TONGUE_FFMPEG`, `TONGUE_FFPROBE` | the tools' paths (default: on the PATH) |
| `TONGUE_VAAPI_DEVICE` | the render node for VAAPI (default `/dev/dri/renderD128`) |
