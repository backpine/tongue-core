# @tongue-core/templates

The film projects `tongue init` starts from. Each is a complete project (it builds and renders as
it is) plus a `template.json` that says what it makes.

| Template | Size | What it shows |
|---|---|---|
| `blank` | 1920×1080 | the smallest project: a title, a fade, an outro |
| `social-post` | 1080×1920 | a Reel or Short: a photo hook with words landing one by one, a numbered list, a call to action; a brand kit; safe areas for the apps' buttons |
| `promo` | 1920×1080 | footage: a title card, a video clip with a lower third over it on a second track, a still with a typed quote, an end card |

```bash
tongue templates                              # the list
tongue init my-film --template social-post   # a project from one
tongue init my-film --template ./my-template # or from any template folder
```

```ts
import { builtInTemplates, readTemplateFolder, templateFolders } from "@tongue-core/templates";

await builtInTemplates.list();                // TemplateManifest[]
await builtInTemplates.read("promo");         // { manifest, files }
templateFolders("/srv/templates");            // a TemplateSource over a folder of your own
```

Reading templates uses the file system (Bun or Node). The format itself (`template.json`,
`TemplateSource`, `projectFromTemplate`) is `@tongue-core/project/template`'s, so other sources (an app's
own catalog, a URL) implement the same interface.

Templates ship local, generated media for offline use. Applications should normally declare
hosted footage by URL in `assets.ts`, with an immutable SHA-256 when available. The SDK's media
store prepares and hosts previews outside the project; builds retain only their references.

## A template

```
my-template/
  template.json   { "name", "title", "description", "width", "height", "fps", "tags" }
  README.md       copied into the project: what the scenes are and which props they take
  film.tsx, scenes/, kit/, lib/, assets.ts, assets/
```

`tongue init` copies the files, writes a fresh `tongue.json` (the project's name, the Tongue
version, the template), and the `tsconfig.json` and `.gitignore` every project has.

## Rules

- **It builds as it is.** The test suite builds every template into film.json, and
  `tools/project-check.ts` takes each through the CLI (init, check, build, stills, render) and the
  social post through the browser player.
- **Type-checked and cast-free,** like the rest of the repo (`tsconfig.templates.json`).
- **Deterministic:** scene code uses `math` from `@tongue-core/film`, never `Math.sin` and friends.
- **Assets it can ship:** fonts are OFL (licences beside them); the image and the footage are
  generated with ffmpeg and free to use.
