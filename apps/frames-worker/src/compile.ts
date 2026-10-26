import { transform } from "sucrase";

// Turns a film's source files (what an agent writes: TSX, TS, JS, JSON) into the modules of a
// Dynamic Worker. TypeScript and JSX are compiled with JSX going to @tongue-core/film's runtime; every
// import is resolved here, against the uploaded files, and rewritten to the module's final name, so
// the Worker only ever sees relative imports of modules that exist. `@tongue-core/film` and its JSX
// runtimes point at the one engine module every film shares.

export class CompileError extends Error {
  override readonly name = "CompileError";
  constructor(message: string, readonly file: string | null = null) {
    super(message);
  }
}

export type ModuleSource = { readonly js: string } | { readonly json: unknown };

export interface CompiledFilm {
  /** Module name of the film's entry (its default export is the <Film>). */
  readonly entry: string;
  readonly modules: ReadonlyMap<string, ModuleSource>;
}

/** Where the film's modules live in the Worker, apart from the runner and the engine. */
const FILM_DIR = "film";
/** The engine's module name, at the Worker's root. */
export const ENGINE_MODULE = "engine.js";
const ENGINE_SPECIFIERS: ReadonlySet<string> = new Set(["@tongue-core/film", "@tongue-core/film/jsx-runtime", "@tongue-core/film/jsx-dev-runtime"]);

const CODE = /\.(tsx|ts|jsx|js|mjs)$/;
const EXTENSIONS: ReadonlyArray<string> = [".tsx", ".ts", ".jsx", ".js", ".mjs"];
export const LIMITS = { files: 200, bytes: 4 * 1024 * 1024 };

/** A clean relative path ("src/scenes/Ask.tsx"): no leading slash, no "..", no odd characters. */
export function normalizePath(path: string): string {
  const parts: Array<string> = [];
  for (const part of path.replace(/\\/g, "/").split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (parts.length === 0) throw new CompileError(`"${path}" points outside the film.`);
      parts.pop();
      continue;
    }
    if (!/^[A-Za-z0-9_@.+-]+$/.test(part)) throw new CompileError(`"${path}" has characters a module path can't have.`);
    parts.push(part);
  }
  if (parts.length === 0) throw new CompileError(`"${path}" is not a file path.`);
  return parts.join("/");
}

const dirOf = (path: string) => path.split("/").slice(0, -1).join("/");
const moduleName = (path: string) => `${FILM_DIR}/${path.replace(/\.(tsx|ts|jsx|mjs)$/, ".js")}`;

/** The relative specifier from one module to another ("../ui/Browser.js"). */
export function relativeSpecifier(from: string, to: string): string {
  const a = from.split("/").slice(0, -1);
  const b = to.split("/");
  let common = 0;
  while (common < a.length && common < b.length - 1 && a[common] === b[common]) common++;
  const up = a.length - common;
  const rest = b.slice(common).join("/");
  return up === 0 ? `./${rest}` : `${"../".repeat(up)}${rest}`;
}

/** The uploaded file a relative import means: exact, then with each code extension, then as a folder's index. */
function resolveImport(from: string, specifier: string, files: ReadonlySet<string>): string | null {
  const base = normalizePath(`${dirOf(from)}/${specifier}`);
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)];
  // An import written for the compiled name ("./assets.js") still finds "assets.ts".
  if (/\.js$/.test(base)) candidates.push(base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"));
  return candidates.find((c) => files.has(c)) ?? null;
}

/** Every specifier in `import … from "x"`, `import "x"`, `export … from "x"` and `import("x")`. */
const SPECIFIER = /(\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'])([^"'\n]+)\2/g;

function compileCode(path: string, text: string): string {
  const transforms: Array<"typescript" | "jsx"> = path.endsWith(".ts") ? ["typescript"] : path.endsWith(".tsx") ? ["typescript", "jsx"] : ["jsx"];
  try {
    return transform(text, { transforms, jsxRuntime: "automatic", jsxImportSource: "@tongue-core/film", production: true, disableESTransforms: true, filePath: path }).code;
  } catch (e) {
    throw new CompileError(e instanceof Error ? e.message : String(e), path);
  }
}

export function compileFilm(sources: ReadonlyMap<string, string>, entry: string): CompiledFilm {
  if (sources.size === 0) throw new CompileError("No files: send at least the film's entry file.");
  if (sources.size > LIMITS.files) throw new CompileError(`At most ${LIMITS.files} files.`);
  let bytes = 0;
  const files = new Map<string, string>();
  for (const [raw, text] of sources) {
    bytes += text.length;
    files.set(normalizePath(raw), text);
  }
  if (bytes > LIMITS.bytes) throw new CompileError(`At most ${LIMITS.bytes / 1024 / 1024} MB of source.`);
  const entryPath = normalizePath(entry);
  if (!files.has(entryPath)) throw new CompileError(`The entry "${entry}" is not among the files (${[...files.keys()].join(", ")}).`);

  const names = new Set(files.keys());
  const modules = new Map<string, ModuleSource>();
  for (const [path, text] of files) {
    if (path.endsWith(".json")) {
      try {
        const value: unknown = JSON.parse(text);
        modules.set(`${FILM_DIR}/${path}`, { json: value });
      } catch (e) {
        throw new CompileError(`Invalid JSON: ${e instanceof Error ? e.message : String(e)}`, path);
      }
      continue;
    }
    if (!CODE.test(path)) continue; // not a module (notes, assets): ignored
    const self = moduleName(path);
    const code = compileCode(path, text).replace(SPECIFIER, (_match: string, lead: string, quote: string, specifier: string) => {
      if (ENGINE_SPECIFIERS.has(specifier)) return `${lead}${quote}${relativeSpecifier(self, ENGINE_MODULE)}${quote}`;
      if (!specifier.startsWith(".")) throw new CompileError(`Only "@tongue-core/film" and relative imports are available, not "${specifier}".`, path);
      const target = resolveImport(path, specifier, names);
      if (!target) throw new CompileError(`Cannot find "${specifier}".`, path);
      const to = target.endsWith(".json") ? `${FILM_DIR}/${target}` : moduleName(target);
      return `${lead}${quote}${relativeSpecifier(self, to)}${quote}`;
    });
    modules.set(self, { js: code });
  }
  return { entry: moduleName(entryPath), modules };
}
