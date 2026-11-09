# Film projects and film.json

A **film project** is a folder in a fixed shape that an agent writes and Tongue builds. Building it
gives **film.json**, the film's timeline as data, and one **bundle** per scene, the scene's code
compiled into a single file. Timeline UIs read film.json; renderers, the player and the Cloudflare
Worker turn film.json plus the bundles back into the film, and the frames are byte-identical to the
ones the project's own `film.tsx` gives.

```
tongue init my-film --template social-post     # a project, from a template
tongue build my-film                            # my-film/dist: film.json, build.json, scenes/*.js
tongue stills my-film --scene hook              # one scene on its own
tongue render my-film                           # the film, from film.json and the bundles
```

The code lives in `@tongue-core/project` (no Bun, Node or ffmpeg: it runs in Bun, browsers and
Workers alike). `@tongue-core/project/doc` is film.json (its schema, checks and assembly);
`@tongue-core/project/build` compiles, bundles and extracts. The SDK and CLI wire them to files and
processes.

## The project

```
my-film/
  tongue.json      { "name": "my-film", "tongue": "0.1.0", "template": "social-post" }
  film.tsx         the timeline: export default <Film>…</Film>. It only arranges scenes and media.
  scenes/
    hook.tsx       one scene per file: export default scene({ name: "hook", … })
    cta.tsx
  kit/             shared components and the kit (optional)
  lib/             plain helpers and JSON data (optional)
  assets.ts        asset declarations: font("assets/fonts/Inter.woff2") … (optional)
  assets/          the asset files (fonts, images, video, audio)
  tsconfig.json    written by `tongue init` so editors type-check the film
```

Tongue writes `.tongue/` (imported assets, build and render work), `dist/` (`tongue build`) and
`out/` (renders); none of them belong in version control. A project needs no `package.json` and no
`node_modules`: the CLI compiles it with its own copy of `@tongue-core/film`, and `.tongue/types`
points the editor at the same copy.

Rules (`tongue check` reports a broken one with its file, and what to change):

| Rule | Why |
|---|---|
| `tongue.json` and `film.tsx` exist; `scenes/` has at least one scene | the shape tools rely on |
| A scene is `scenes/<id>.tsx`, `<id>` lowercase letters, digits and hyphens, and its `name` is `<id>` | a scene's id is its file |
| Code lives in `film.tsx`, `assets.ts`, `scenes/`, `kit/` and `lib/` (`.ts`, `.tsx`, `.json`) | everything else is assets or notes |
| Imports are `@tongue-core/film` or relative | a project runs anywhere, with nothing installed |
| Only `film.tsx` imports scenes; scenes import `kit/`, `lib/` and `assets.ts`, not each other | each scene bundles on its own |
| Every clip comes from `scenes/`, or is a video, image or audio clip | film.json names scenes by id |

Declare assets at the top level of a module (`assets.ts`), never inside `render`, so the build
sees every asset a scene can draw. Constructors reject declarations made while drawing. Files in hidden folders
(`.vscode/`), `tsconfig.json`, `package.json` and what tools write (`.tongue/`, `dist/`, `out/`) are
never part of the film.
## Ids

Every clip and track in a data-backed film has a stable id: film.json, comments, snapshots and
diffs all refer to clips by id.

- **Tracks** need an `id`.
- **A clip without an `id`** takes its scene's id or its asset's name when no other clip in the
  film would take the same one. When two would (a scene used twice), each needs an `id`.
- Ids are lowercase letters, digits and hyphens, starting with a letter, and unique in the film.
- Never derived from a clip's position, so moving a clip keeps its id. Renaming one is a delete
  and an add.

This is `planFilm(film, { stableIds: true })`; films planned without it keep the old defaults.

## Bundles

A scene's bundle is its file and everything it imports (kit, lib, assets.ts, JSON), compiled into
one ES module with **no imports** and one export:

```js
// Tongue bundle (format 1): scene "hook", from scenes/hook.tsx and the 3 modules it imports.
export const format = 1;
export const entry = "scenes/hook.tsx";
export function link(imports) { … return the exports of scenes/hook.tsx }
```

The host calls `link({ "@tongue-core/film": film, "@tongue-core/film/jsx-dev-runtime": jsx })` with its own
copy of the film package. So a bundle loads the same way everywhere (an import of the file in Bun,
of its URL in a browser, a module of a Dynamic Worker), and there is always exactly one copy of
`@tongue-core/film`, which matters because the film package recognises the assets, scenes and nodes it
made by identity. A bundle is named after its content: `scenes/hook.<first 12 of sha-256>.js`.
Modules a scene shares with others (a kit) are in each scene's bundle, so modules must not keep
state at their top level.

## film.json (version 1)

```json
{
  "format": "tongue.film",
  "version": 1,
  "film": { "width": 1080, "height": 1920, "fps": 30, "background": "#0e1116", "tail": 0, "length": 450 },
  "kit": { "colors": { "accent": "#ff6b3d" }, "fonts": { "display": "inter" } },
  "kitSchema": { "type": "object", "properties": { "colors": { … }, "fonts": { … } }, "additionalProperties": false },
  "scenes": [
    { "id": "hook", "file": "scenes/hook.tsx", "bundle": "scenes/hook.3f9a12c4d5e6.js", "hash": "3f9a12c4d5e6…",
      "keys": ["headline"], "kit": true, "assets": [{ "kind": "font", "name": "inter" }],
      "props": { "type": "object", "properties": { "headline": { "type": "string" } }, "required": ["headline"], "additionalProperties": false } }
  ],
  "assets": [
    { "kind": "font", "name": "inter", "source": "assets/fonts/Inter.woff2" },
    { "kind": "video", "name": "kitchen", "source": "assets/video/kitchen.mp4", "maxSize": 1920 }
  ],
  "tracks": [
    { "id": "main", "kind": "visual",
      "clips": [
        { "kind": "scene", "id": "hook", "scene": "hook", "props": { "headline": "Fixed fast." },
          "start": 0, "duration": 90, "end": 90, "opacity": 1, "origin": { "file": "film.tsx", "line": 12 } },
        { "kind": "video", "id": "kitchen", "asset": "kitchen", "in": 14, "out": 20, "speed": 1, "reverse": false,
          "freeze": false, "fit": "cover", "start": 90, "duration": 180, "end": 270, "opacity": 1, "origin": { "file": "film.tsx", "line": 14 } }
      ],
      "transitions": [
        { "style": "fade", "from": "hook", "to": "kitchen", "frames": 12, "ease": "swift", "start": 90, "end": 102, "origin": { "file": "film.tsx", "line": 13 } }
      ] }
  ],
  "warnings": []
}
```

- **Frames** are the unit of every time on the timeline (`start`, `duration`, `end`, `frames`,
  `length`, `tail`); `in` and `out` are seconds into a media file. `end` is `start + duration`;
  `length` is the film's total. Times can be fractional.
- **Clips** are a union on `kind`: `scene` (`scene`, `props`), `video` (`asset`, `in`, `out`,
  `speed`, `reverse`, `freeze`, `fit`), `image` (`asset`, `fit`) and `audio` (`asset`, `in`, `out`,
  `speed`, `gain` in dB, `fadeIn`, `fadeOut` in frames). An audio clip that plays narration
  (`<Clip voice>`) also has `voice`: `{ "words": [{ "text", "start", "end" }] }`, each word's frames
  counted from the clip's start, so a player can show what is being said (`@tongue-core/ui`'s
  `narration(doc)` puts them on the film's clock). Visual clips have `opacity`, and `blend`
  when it isn't normal. `origin` is
  where the clip was written (`null` when unknown).
- **Transitions** are a union on `style`: `fade`, `dissolve` (with `noise`, `size` and `edge`, null
  when it has none), `wipe` and `push` (with `direction`), `morph`
  (with `others` and `sharedKeys`). `from` and `to` are clip ids on the same track; `start` is
  where `to` starts. `ease` is a name (`linear glide settle snap in out swift`).
- **Scenes** lists every scene in the project, used or not, with its bundle, its props as JSON
  Schema (what a timeline UI builds a form from) and the assets its bundle declares.
- **Assets** are every file the film loads, each once per kind and name. Clips and props refer to
  assets by name; `source` is an HTTP(S) URL or a path relative to the project. Optional `sha256`
  pins immutable content, and `prepared` names a hosted `tongue.media` manifest. A font's italic file is its own asset, and the
  font names it in `italic`.
- **The kit** is written with the kit schema the film's scenes declare (they must all declare the
  same one), or `null` when none does; `kitSchema` is that schema as JSON Schema, so the kit can be
  read (the assets it names) and edited without the bundles.
- **What a clip needs** (`clipAssets(doc)`): its scene's declared assets, the assets its props and
  the kit name, or its media file. Players load in this order.
- `background` is the color as the film wrote it (`#0e1116`, `rgb(…)`, `white`).

### Props and kits as JSON

Props and kits are written by their scenes' `t` schemas: `toJson(schema, value)` and
`fromJson(schema, json, assets)` in `@tongue-core/film`, with JSON Schema from `schema.jsonSchema`.

| `t` | JSON |
|---|---|
| `string` `number` `boolean` `oneOf` `color` | the value |
| `at` | a frame number (a cue is written as the frame it starts on) |
| `font` `image` `video` `audio` | the asset's name (`"x-tongue-asset"` in the JSON Schema) |
| `list` `object` `kit` | arrays and objects; optional fields left out |
| `voice` | the narration's words: `{ "fps", "frames", "words": [{ "text", "start", "end" }] }`, frames from its start (`"x-tongue-voice"` in the JSON Schema); read back as cues |
| `markup` | none: a scene can take it, but not from film.json |

### Not in film.json yet

A film that uses these still renders from `film.tsx` (`tongue render film.tsx`), but doesn't
build: the build names the clip and what to change.

- Inline clips (`<Clip>…markup…</Clip>`): make the markup a scene.
- Markup as props (`t.markup()`).
- Eases given as functions (`bezier(…)`), in transitions.
- Scenes defined anywhere but `scenes/`.

## build.json

```json
{
  "format": "tongue.build", "version": 2, "tongue": "0.1.0", "project": "my-film",
  "source": "<sha-256 of the project's code>",
  "film": "film.json",
  "assets": { "dir": "assets", "files": [{ "path": "fonts/inter.ttf", "bytes": 233140, "hash": "<sha-256>" }, …] }
}
```

The entry point of a build: what made it, from which sources, where film.json is, and the imported
asset files the film loads (a video is its facts, its poster and its proxy: H.264 in four-second MP4
segments, `video/<name>/proxy/00000.mp4`…, what players decode), each with its size and hash. A
build folder holds them in `assets/`, so it is everything a player needs: `tongue build` copies them
into `dist/assets`, and the builds Tongue keeps for itself link to the project's imported assets.
A player shows loading progress from the sizes and can cache by the hashes. A variant of
a build names another film.json next to the same bundles: `--scene hook` writes
`scene-hook.<hash>.build.json` and `scene-hook.<hash>.film.json`, a one-clip film of that scene
(named by its content, so variants with other props sit side by side).

Version 2 adds an optional absolute HTTP(S) `url` to each asset-file entry. The path remains the
engine's virtual path, for example `video/screen/proxy/00000.mp4`; the URL identifies where its
bytes live. Files with URLs are excluded from `dist/assets`. The optional `originals` array pins
remote sources as `{ kind, name, source, hash, bytes }`, allowing a standalone build to render
without the author's machine or manually supplied video paths. Each remote declaration must have
a matching original. Version 1 builds remain supported; remote fields require version 2.

For a Git-backed studio, Git can hold the manifests and scene bundles while hosted storage
holds originals and all derived remote media. The browser's `read(path)` hook reads build files;
the player fetches each external asset directly from its URL. Builds and previews reuse prepared
media by source hash and import recipe, independent of the project's asset names. Private storage
can supply runtime request hooks; credentials are not part of the manifest.

## Where builds run

The same `@tongue-core/project` code assembles a build everywhere (bundles that arrive from elsewhere
are checked against their hashes first), and the frames are byte-identical in all of them.

| Where | How the bundles load |
|---|---|
| The CLI and SDK (`tongue stills`, `info`, `check`) | the project is built into `.tongue/builds/<id>` (named by its content, never rewritten); bundles are imported as files |
| Render workers (`tongue render`) | each worker opens the build's build.json (or a variant) and imports the bundles |
| `@tongue-core/ui/player` and the studio (`tongue studio`) | fetches build.json, film.json and the bundles from the build's URL (local or remote); workers open them from text with `openBuild` |
| A Cloudflare Worker (`apps/frames-worker`) | a POST carries the build's files; the host checks each bundle's hash, and film.json and the bundles become modules of a Dynamic Worker |

## Guarantees

Checked by the build itself and by the test suite:

1. **film.json is the film.** Assembling film.json with the bundles and planning it gives
   film.json again, exactly (the build checks this every time).
2. **Same pixels.** Frames rendered from film.json and the bundles are byte-identical to frames
   rendered from the project's `film.tsx`.
3. **Same build twice.** Building the same sources gives the same bytes: film.json, build.json
   and every bundle.
4. **Every rule fails with its file and what to change.**

## Versions

`format` and `version` name the document. A change that a version-1 reader can't read raises the
version, and readers migrate older documents up; the version-1 fixtures in the test suite keep
loading.
