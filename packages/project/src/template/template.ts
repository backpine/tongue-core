import { Effect, Schema } from "effect";
import { TemplateError } from "../errors.ts";
import { Id } from "../doc/film-doc.ts";
import { PROJECT_FILE, type ProjectManifest } from "../build/layout.ts";
import { byText } from "../order.ts";

// Templates: complete film projects to start from. A template is a folder (or anything that can
// list and read files) holding a project plus template.json, which says what it is. Where
// templates come from is a TemplateSource: the built-in ones (@tongue-core/templates), a folder, a URL.

export const TEMPLATE_FILE = "template.json";

/** template.json: what a template makes, for listings and pickers. */
export const TemplateManifest = Schema.Struct({
  name: Id,
  title: Schema.String,
  description: Schema.String,
  width: Schema.Int.check(Schema.isGreaterThan(0)),
  height: Schema.Int.check(Schema.isGreaterThan(0)),
  fps: Schema.Finite.check(Schema.isGreaterThan(0)),
  tags: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type TemplateManifest = typeof TemplateManifest.Type;

export interface TemplateFile {
  /** Relative to the project. */
  readonly path: string;
  readonly bytes: Uint8Array;
}

export interface Template {
  readonly manifest: TemplateManifest;
  /** The project's files (template.json is not one of them). */
  readonly files: ReadonlyArray<TemplateFile>;
}

/** Where templates come from. */
export interface TemplateSource {
  readonly list: () => Promise<ReadonlyArray<TemplateManifest>>;
  readonly read: (name: string) => Promise<Template>;
}

const decodeManifest = Schema.decodeUnknownEffect(TemplateManifest);

/** template.json's text, checked. */
export const parseTemplateManifest = Effect.fn("parseTemplateManifest")(function* (text: string, template: string) {
  const json = yield* Effect.try({ try: (): unknown => JSON.parse(text), catch: (e) => new TemplateError({ template, message: `${TEMPLATE_FILE} isn't JSON: ${e instanceof Error ? e.message : String(e)}` }) });
  return yield* decodeManifest(json).pipe(Effect.mapError((e) => new TemplateError({ template, message: `${TEMPLATE_FILE}: ${e.message}` })));
});

/** Where `tongue init` points editors for @tongue-core/film's types: a link to the CLI's own copy. */
export const TYPES_LINK = ".tongue/types/film";

/** The tsconfig.json a project gets, so editors type-check it with the CLI's @tongue-core/film. Tongue
 *  itself compiles with its own settings and never reads it. */
export const PROJECT_TSCONFIG = `{
  // Written by \`tongue init\` so editors type-check this film against the CLI's @tongue-core/film
  // (${TYPES_LINK} links to it). Tongue compiles the project with its own settings.
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "bundler",
    "lib": ["ES2022"],
    "types": [],
    "strict": true,
    "noUncheckedIndexedAccess": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "resolveJsonModule": true,
    "isolatedModules": true,
    "jsx": "react-jsx",
    "jsxImportSource": "@tongue-core/film",
    "paths": {
      "@tongue-core/film": ["./${TYPES_LINK}/dist/index.d.ts", "./${TYPES_LINK}/src/index.ts"],
      "@tongue-core/film/*": ["./${TYPES_LINK}/dist/*", "./${TYPES_LINK}/src/*"]
    }
  },
  "include": ["film.tsx", "assets.ts", "scenes", "kit", "lib"]
}
`;

/** What a project keeps out of version control: what Tongue writes. */
export const PROJECT_GITIGNORE = ".tongue\ndist\nout\n";

const text = (path: string, content: string): TemplateFile => ({ path, bytes: new TextEncoder().encode(content) });

/** The files of a new project made from `template`: the template's own, a fresh tongue.json, and
 *  the tsconfig.json and .gitignore every project has. */
export function projectFromTemplate(template: Template, project: { readonly name: string; readonly tongue: string }): ReadonlyArray<TemplateFile> {
  const manifest: ProjectManifest = { name: project.name, tongue: project.tongue, template: template.manifest.name };
  const generated = [
    text(PROJECT_FILE, `${JSON.stringify(manifest, null, 2)}\n`),
    text("tsconfig.json", PROJECT_TSCONFIG),
    text(".gitignore", PROJECT_GITIGNORE),
  ];
  const replaced = new Set(generated.map((f) => f.path));
  return [...generated, ...template.files.filter((f) => !replaced.has(f.path) && f.path !== TEMPLATE_FILE)].sort((a, b) => byText(a.path, b.path));
}

/** A project name from a folder name: "Summer Promo" → "summer-promo". */
export const projectName = (folder: string): string =>
  folder.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "film";
