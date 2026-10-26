import { transform } from "sucrase";
import { CompileError, type Problem } from "../errors.ts";
import { FILM_FILE, type FileRole } from "./layout.ts";

// Compiling one module: TypeScript and JSX to plain JavaScript, with JSX going to @tongue-core/film's
// development runtime (so every element knows its file and line) and imports turned into
// `require` calls the bundle's own loader answers. Each import is resolved here, against the
// project's files, to what the bundle links: another module, the film runtime, or a scene.

/** What the film runtime is linked as: the two modules compiled code imports. */
export const RUNTIME_MODULES: ReadonlyArray<string> = ["@tongue-core/film", "@tongue-core/film/jsx-dev-runtime"];

/** What an import of a module links to. */
export type Link =
  | { readonly kind: "module"; readonly path: string }
  | { readonly kind: "runtime"; readonly name: string }
  | { readonly kind: "scene"; readonly id: string };

export interface CompiledModule {
  readonly path: string;
  /** The module as a CommonJS function body: `module`, `exports` and `require` are its arguments. */
  readonly code: string;
  /** Each specifier it requires, and what that links to. */
  readonly links: ReadonlyMap<string, Link>;
}

const EXTENSIONS: ReadonlyArray<string> = [".tsx", ".ts", ".json"];

/** The project file a relative import means: exact, then with each extension, then a folder's index. */
function resolveRelative(from: string, specifier: string, files: ReadonlySet<string>): string | null {
  const parts = [...from.split("/").slice(0, -1), ...specifier.split("/")];
  const out: Array<string> = [];
  for (const part of parts) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      if (out.length === 0) return null;
      out.pop();
    } else out.push(part);
  }
  const base = out.join("/");
  const candidates = [base, ...EXTENSIONS.map((e) => base + e), ...EXTENSIONS.map((e) => `${base}/index${e}`)];
  // An import written for the compiled name ("./brand.js") still finds "brand.ts".
  if (base.endsWith(".js")) candidates.push(base.replace(/\.js$/, ".ts"), base.replace(/\.js$/, ".tsx"));
  return candidates.find((c) => files.has(c)) ?? null;
}

// Sucrase writes every import (static, re-export or dynamic) as `require('…')`. A string in the
// film's own code that looks exactly like one would be read as an import too.
const REQUIRE = /\brequire\((['"])([^'"\\\n]+)\1\)/g;

function lineOf(message: string): number | null {
  const m = /\((\d+):\d+\)/.exec(message);
  return m ? Number(m[1]) : null;
}

/** Compiles one module and resolves its imports; problems with imports come back as Problems. */
export function compileModule(path: string, text: string, roles: ReadonlyMap<string, FileRole>): { readonly module: CompiledModule; readonly problems: ReadonlyArray<Problem> } {
  if (path.endsWith(".json")) {
    let value: unknown;
    try {
      value = JSON.parse(text);
    } catch (e) {
      throw new CompileError({ file: path, line: null, message: `${path} isn't valid JSON: ${e instanceof Error ? e.message : String(e)}` });
    }
    return { module: { path, code: `module.exports = ${JSON.stringify(value)};`, links: new Map() }, problems: [] };
  }
  let code: string;
  try {
    code = transform(text, {
      transforms: path.endsWith(".tsx") ? ["typescript", "jsx", "imports"] : ["typescript", "imports"],
      jsxRuntime: "automatic",
      jsxImportSource: "@tongue-core/film",
      production: false,
      filePath: path,
    }).code;
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    throw new CompileError({ file: path, line: lineOf(message), message: `${path} doesn't compile: ${message}` });
  }

  const files = new Set(roles.keys());
  const links = new Map<string, Link>();
  const problems: Array<Problem> = [];
  const fromFilm = path === FILM_FILE;
  for (const match of code.matchAll(REQUIRE)) {
    const specifier = match[2] ?? "";
    if (links.has(specifier)) continue;
    if (RUNTIME_MODULES.includes(specifier)) {
      links.set(specifier, { kind: "runtime", name: specifier });
      continue;
    }
    if (!specifier.startsWith(".")) {
      problems.push({ file: path, message: `A film project imports only "@tongue-core/film" and its own files, not "${specifier}".` });
      continue;
    }
    const target = resolveRelative(path, specifier, files);
    const role = target === null ? undefined : roles.get(target);
    if (target === null || role === undefined) {
      problems.push({ file: path, message: `Cannot find "${specifier}" (imported by ${path}).` });
      continue;
    }
    switch (role.kind) {
      case "scene":
        if (fromFilm) links.set(specifier, { kind: "scene", id: role.id });
        else problems.push({ file: path, message: `Only film.tsx imports scenes (${path} imports ${target}); share code between scenes through kit/ or lib/.` });
        break;
      case "film":
        problems.push({ file: path, message: `Nothing imports film.tsx (${path} does): it is the timeline, the top of the project.` });
        break;
      case "project":
      case "ignored":
        problems.push({ file: path, message: `${target} isn't a module a film can import.` });
        break;
      case "module":
        links.set(specifier, { kind: "module", path: target });
        break;
    }
  }
  return { module: { path, code, links }, problems };
}
