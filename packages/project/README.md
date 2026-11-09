# @tongue-core/project

Film projects. A film project is a folder in a fixed shape: `tongue.json`, `film.tsx` (the
timeline) and one scene per file in `scenes/`. Building one gives **film.json**, the timeline as
type-safe data that timeline UIs read, and one **bundle** per scene. Renderers, the browser player
and Workers turn film.json plus the bundles back into the film, and the frames are byte-identical
to the ones the project's own `film.tsx` gives. [docs/film-json.md](../../docs/film-json.md) is the
specification.

No Bun, Node or ffmpeg here: the package runs in Bun, browsers and Workers alike (its tsconfig
leaves out Bun's and Node's types, so a platform API is a type error). Hosts supply what is
platform-specific: the project's files, and a `ModuleHost` that turns a bundle's code into a module.

```bash
bun add @tongue-core/project@next effect    # effect (^4.0.6) is a peer: the schemas are yours to run
```
The SDK is that host on a machine with files and processes.

## Entry points

| Import | Holds | For |
|---|---|---|
| `@tongue-core/project/doc` | the `FilmDoc` schema and types, `decodeFilmDoc` and `filmDocProblems` (does it hold together), `assembleFilm` and `planFilmDoc` (back to a film), `sceneFilmDoc` (one scene alone), `filmDocOf` (a plan as film.json), build.json | timeline UIs, anything that reads or edits film.json |
| `@tongue-core/project/build` | the project's shape (`roleOf`), the compiler (`compileModule`), bundles, `compileProject` → `loadProject` → `extractFilm` → `writeBuild`, or `buildProject` for all four | whatever builds projects (the SDK, a backend) |
| `@tongue-core/project/load` | `ModuleHost`, linking bundles, `openBuild` (build.json, film.json and every bundle, hashes checked), `filmFromModules` (bundles a bundler already imported) | renderers, players, Workers |
| `@tongue-core/project/template` | the template format (`template.json`), `TemplateSource`, `projectFromTemplate` | `tongue init`, apps with template catalogs |
| `@tongue-core/project/media` | media identities, prepared-media schema, shared HTTP transport and typed failures | SDK acquisition, browser playback, host storage adapters |

`@tongue-core/project` exports all of it.

## Building

```ts
import { buildProject, type ModuleHost } from "@tongue-core/project/build";
import { Effect } from "effect";

const host: ModuleHost = { load: (bundle) => import(urlOf(bundle)) };     // however this platform loads a module
const build = await Effect.runPromise(buildProject(files, host, { tongue: "0.1.0", media }));
build.doc;     // FilmDoc: the timeline as data
build.files;   // build.json, film.json, scenes/<id>.<hash>.js
```

1. **Compile.** Every `.ts`, `.tsx` and `.json` file is checked against the project's shape and
   compiled with [sucrase](https://github.com/alangpierce/sucrase): TypeScript out, JSX to
   `@tongue-core/film`'s development runtime (so each element knows its file and line), imports to
   `require` calls resolved against the project's files.
2. **Bundle.** Each scene and everything it imports becomes one ES module that imports nothing and
   exports `link(imports)`. The timeline gets a bundle too; it links the scenes as `scene:<id>`.
   Bundles are named by their SHA-256, and the same files give the same bytes.
3. **Load.** The host loads each bundle; `link` runs it against this package's own `@tongue-core/film`
   (the film package recognises its assets, scenes and nodes by identity, so there must be one
   copy). The assets each bundle declares are collected as it runs.
4. **Extract.** The timeline is planned with stable ids and written as film.json: props and the kit
   by their scenes' `t` schemas, assets by name, every clip with its origin. Then film.json is
   assembled with the scenes and planned again, and must give film.json back exactly; anything
   else fails the build (it would be a bug in Tongue).

Hosts that learn media lengths by importing assets (the SDK does, with ffprobe) call
`compileProject`, `loadProject` and `extractFilm` themselves, importing in between.

## Errors

Every failure is a `Schema.TaggedError` naming its file, line or path, with what to change:
`LayoutError` (every problem with the project's shape at once), `CompileError`, `LoadError`,
`TimelineError` (it doesn't plan, or uses what film.json can't hold yet), `DocError` (film.json
doesn't decode or hold together, with each problem's path) and `TemplateError`.

## Layout

```
src/
  doc/        film-doc.ts (the schema), check.ts, assemble.ts, from-plan.ts, plan-doc.ts, build-doc.ts, issues.ts
  build/      layout.ts (the shape), compile.ts, bundle.ts, compile-project.ts, load-project.ts, extract.ts, write.ts
  load/       host.ts (ModuleHost, linking), scene.ts, open-build.ts, modules.ts
  template/   template.ts
  errors.ts, hash.ts, order.ts
test/         builds a fixture project (test/fixtures/basic) end to end, document checks, templates
```
