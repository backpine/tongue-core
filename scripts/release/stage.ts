import { checkApple } from "./apple.ts";
import { chmodSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { must } from "./shell.ts";
import { isJsonObject, OUT, ReleaseError, ROOT, writeJson, type Json, type JsonObject, type Workspace } from "./workspace.ts";

// What is published, built: each package compiled to JavaScript and declarations (dist/), in
// dependency order and against the declarations of the packages it depends on (the way a user's
// project sees them), with a manifest that points at dist/ and preserves the compatibility range of
// every Tongue package it depends on. The repo itself runs from TypeScript source; only the
// published copy is compiled, so it works in Node and any bundler, and a user's compiler settings
// never check our source.

export interface Staged {
  readonly workspace: Workspace;
  /** dist/release/stage/<short>: the package as it is packed. */
  readonly dir: string;
  readonly manifest: JsonObject;
}

export const STAGE = join(OUT, "stage");

const TSC = join(ROOT, "node_modules/.bin/tsc");
/** A relative import of a .ts or .tsx file: "from" or "import(" or a bare "import", the quote, the path. */
const RELATIVE_TS = /(from\s*|import\s*\(\s*|import\s+)(["'])(\.{1,2}\/[^"']+)\.tsx?\2/g;

/** "./src/a/b.tsx" → "a/b"; null for a path outside src/. */
const sourceBase = (target: string): string | null => /^\.\/src\/(.+)\.tsx?$/.exec(target)?.[1] ?? null;
const jsPath = (target: string): string => {
  const base = sourceBase(target);
  return base === null ? target : `./dist/${base}.js`;
};

export function stageAll(all: ReadonlyArray<Workspace>, log: (line: string) => void, out = OUT): ReadonlyArray<Staged> {
  const stageDir = join(out, "stage");
  const configs = join(out, "tsconfig");
  rmSync(stageDir, { recursive: true, force: true });
  rmSync(configs, { recursive: true, force: true });
  mkdirSync(configs, { recursive: true });
  const staged: Array<Staged> = [];
  for (const w of all) {
    const started = performance.now();
    staged.push(stage(w, staged, stageDir, configs));
    log(`  built ${w.name}  (${Math.round(performance.now() - started)} ms)`);
  }
  return staged;
}

function stage(w: Workspace, built: ReadonlyArray<Staged>, stageDir: string, configs: string): Staged {
  const dir = join(stageDir, w.short);
  if (w.short === "renderer-apple") checkApple();
  const media = w.short === "media-linux-x64";
  const renderer = join(ROOT, "packages/renderer");
  if (media) must(["bash", "sources.sh"], { cwd: renderer });
  mkdirSync(dir, { recursive: true });
  // The package's own node_modules, so its declarations find what they import (React's types) when
  // the packages after it compile against them. Packing leaves node_modules out.
  if (existsSync(join(w.dir, "node_modules"))) symlinkSync(join(w.dir, "node_modules"), join(dir, "node_modules"));
  if (filesOf(w).includes("src")) compile(w, dir, built, configs);
  for (const entry of filesOf(w)) {
    if (entry === "src") continue;
    const from = join(media && entry !== "README.md" ? renderer : w.dir, entry);
    if (!existsSync(from)) throw new ReleaseError(`${w.name} lists "${entry}" in "files", and it doesn't exist.`);
    cpSync(from, join(dir, entry), { recursive: true });
  }
  // Every package carries the repository's licence.
  cpSync(join(ROOT, "LICENSE"), join(dir, "LICENSE"));
  const manifest = publishManifest(w);
  writeJson(join(dir, "package.json"), manifest);
  for (const bin of binTargets(manifest)) chmodSync(join(dir, bin), 0o755);
  return { workspace: w, dir, manifest };
}

/** tsc over the package's src/ with its own settings, emitting to dist/; Tongue packages it
 *  imports resolve to the declarations already built for them. */
function compile(w: Workspace, dir: string, built: ReadonlyArray<Staged>, configs: string): void {
  const paths: Record<string, Json> = {};
  for (const s of built) {
    for (const [key, target] of exportTargets(s.workspace.manifest)) {
      const base = sourceBase(target);
      if (base !== null) paths[key === "." ? s.workspace.name : `${s.workspace.name}/${key.slice(2)}`] = [join(s.dir, "dist", `${base}.d.ts`)];
    }
  }
  const config = join(configs, `${w.short}.json`);
  writeJson(config, {
    extends: join(w.dir, "tsconfig.json"),
    compilerOptions: {
      noEmit: false, declaration: true, sourceMap: false, declarationMap: false, incremental: false,
      rewriteRelativeImportExtensions: true, rootDir: join(w.dir, "src"), outDir: join(dir, "dist"), paths,
    },
    include: [join(w.dir, "src")],
  });
  must([TSC, "-p", config], { cwd: ROOT });
  for (const file of walk(join(dir, "dist"))) {
    if (!file.endsWith(".js") && !file.endsWith(".d.ts")) throw new ReleaseError(`${w.name}: tsc wrote ${relative(dir, file)}, which isn't JavaScript or a declaration.`);
    // tsc rewrites "./x.ts" to "./x.js" in JavaScript but leaves declarations as written; ".js"
    // is what every resolution mode maps to the declaration beside it.
    const source = file.endsWith(".d.ts") ? readFileSync(file, "utf8").replace(RELATIVE_TS, "$1$2$3.js$2") : readFileSync(file, "utf8");
    if (file.endsWith(".d.ts")) writeFileSync(file, source);
    const left = /(?:from\s*|import\s*\(\s*|import\s+)["'](\.{1,2}\/[^"']+\.tsx?)["']/.exec(source);
    if (left) throw new ReleaseError(`${w.name}: ${relative(dir, file)} still imports "${left[1] ?? ""}" (a .ts path in compiled output).`);
  }
}

/** The manifest that is published: dist/ instead of src/, the declared range for every Tongue
 *  package, and nothing only the repo needs (scripts, devDependencies). */
export function publishManifest(w: Workspace): JsonObject {
  const out: Record<string, Json> = {};
  for (const [key, value] of Object.entries(w.manifest)) {
    switch (key) {
      case "scripts":
      case "devDependencies":
        break;
      case "version":
        out[key] = w.version;
        break;
      case "exports": {
        const exports: Record<string, Json> = {};
        for (const [k, target] of exportTargets(w.manifest)) {
          const base = sourceBase(target);
          exports[k] = base === null ? target : { types: `./dist/${base}.d.ts`, default: `./dist/${base}.js` };
        }
        out[key] = exports;
        const main = exports["."];
        if (isJsonObject(main)) {
          out["main"] = main["default"] ?? null;
          out["types"] = main["types"] ?? null;
        }
        break;
      }
      case "bin":
        out[key] = mapStrings(value, jsPath);
        break;
      case "sideEffects":
        out[key] = Array.isArray(value) ? value.map((v) => (typeof v === "string" ? jsPath(v) : v)) : value;
        break;
      case "files":
        out[key] = filesOf(w).map((f) => (f === "src" ? "dist" : f));
        break;
      case "dependencies":
      case "optionalDependencies":
      case "peerDependencies":
        out[key] = mapStrings(value, range => range.replace(/^workspace:/, ""));
        break;
      default:
        out[key] = value;
    }
  }
  return out;
}

function exportTargets(manifest: JsonObject): ReadonlyArray<readonly [string, string]> {
  const exports = manifest["exports"];
  if (!isJsonObject(exports)) return [];
  return Object.entries(exports).map(([k, v]) => {
    if (typeof v !== "string") throw new ReleaseError(`export "${k}" isn't a path; the release compiles exports that name one source file each.`);
    return [k, v];
  });
}

function filesOf(w: Workspace): ReadonlyArray<string> {
  const files = w.manifest["files"];
  if (!Array.isArray(files) || !files.every((f) => typeof f === "string")) throw new ReleaseError(`${w.name} has no "files" list, so it would publish everything.`);
  return files.filter((f) => typeof f === "string");
}

const mapStrings = (value: Json, f: (s: string) => string): Json => {
  if (!isJsonObject(value)) return value;
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(value)) out[k] = typeof v === "string" ? f(v) : v;
  return out;
};

export function binTargets(manifest: JsonObject): ReadonlyArray<string> {
  const bin = manifest["bin"];
  return isJsonObject(bin) ? Object.values(bin).filter((v) => typeof v === "string") : [];
}

export function* walk(dir: string): Generator<string> {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) yield* walk(path);
    else yield path;
  }
}
