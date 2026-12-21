import { existsSync } from "node:fs";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { pathToFileURL } from "node:url";
import { collectAssets, planFilm, type Asset, type FilmPlan, type MediaInfo } from "@tongue-core/film";
import { openBuild, planFilmDoc, type ModuleHost } from "@tongue-core/project";
import { Cause, Effect, Exit, Semaphore } from "effect";
import { isRecord } from "../guards.ts";
import type { FilmSource } from "./protocol.ts";

// Loading a film inside a render process (a worker, the soundtrack). Plain TypeScript, and the same
// steps as the SDK's openFilm: import the module (or open the build), plan it with the media
// lengths import recorded.

/** A film module's load error, with what to do when its JSX isn't set up for Tongue (Bun then
 *  compiles it for React). */
export function explainLoadError(message: string): string {
  if (!/react\/jsx-(dev-)?runtime/.test(message)) return message;
  return `${message}\nThe film's JSX is compiled for React: add "jsx": "react-jsx" and "jsxImportSource": "@tongue-core/film" to the compilerOptions of the project's tsconfig.json (\`tongue init\` writes one).`;
}

/** A loaded film module: its default export and the assets its modules declared. */
export interface LoadedFilm {
  readonly value: unknown;
  readonly declared: ReadonlyArray<Asset>;
}

// A module runs once per process, so a film's declarations are kept for when it is opened again.
const loaded = new Map<string, LoadedFilm>();
const moduleImports = Semaphore.makeUnsafe(1);

/** An import of @tongue-core/film or one of its entries, in a bundle Bun wrote. */
const FILM_IMPORT = /(from\s*|import\s*\(\s*|import\s+)"(@tongue-core\/film(?:\/[\w.-]+)?)"/g;

/** A film module bundled to run against this process's @tongue-core/film. The module may have its
 *  own installed (its editor reads those types), but a film's elements and its scenes' now()
 *  belong to the copy that made them, and the engine reads this one; a project's bundles are linked
 *  to it the same way. JSX is compiled for Tongue whatever the folder's tsconfig says. The bundle is
 *  written to `workDir` under its hash, so render processes reuse it. */
async function bundleFilm(film: string, workDir: string): Promise<string> {
  const result = await Bun.build({
    entrypoints: [film], target: "bun", format: "esm", throw: false,
    jsx: { runtime: "automatic", importSource: "@tongue-core/film" },
    external: ["@tongue-core/film", "@tongue-core/film/*"],
  });
  const [output] = result.outputs;
  if (!result.success || !output) {
    throw new Error(result.logs.map((l) => (l.position ? `${relative(dirname(film), l.position.file)}:${l.position.line}:${l.position.column}: ${l.message}` : l.message)).join("\n") || "it doesn't bundle");
  }
  // Bun keeps an external's specifier as written; it becomes this copy's file.
  const code = (await output.text()).replace(FILM_IMPORT, (_, lead: string, specifier: string) => `${lead}"${import.meta.resolve(specifier)}"`);
  const file = join(workDir, "modules", `film.${new Bun.CryptoHasher("sha256").update(code).digest("hex").slice(0, 16)}.js`);
  if (!existsSync(file)) {
    await mkdir(dirname(file), { recursive: true });
    const partial = `${file}.${process.pid}.tmp`;
    await writeFile(partial, code);
    try {
      await rename(partial, file);
    } catch (error) {
      await rm(partial, { force: true }).catch(() => undefined);
      // Content-addressed: another worker may have written or opened the exact same file on Windows.
      if (!existsSync(file)) throw error;
    }
  }
  return file;
}

/** Imports a film module (an absolute path), collecting the assets its modules declare. `workDir`
 *  is where its bundle goes (the film's .tongue/). */
export async function importFilm(film: string, workDir: string): Promise<LoadedFilm> {
  const known = loaded.get(film);
  if (known) return known;
  const result = await Effect.runPromiseExit(moduleImports.withPermit(Effect.tryPromise({ try: async () => {
    const previous = loaded.get(film);
    if (previous) return previous;
    const bundle = await bundleFilm(film, workDir);
    const { value: mod, assets } = await collectAssets((): Promise<unknown> => import(pathToFileURL(bundle).href));
    const result: LoadedFilm = { value: typeof mod === "object" && mod !== null && "default" in mod ? mod.default : undefined, declared: assets };
    loaded.set(film, result);
    return result;
  }, catch: (error) => new Error(explainLoadError(error instanceof Error ? error.message : String(error))) })));
  if (Exit.isSuccess(result)) return result.value;
  throw Cause.squash(result.cause);
}

/** Media lengths (seconds) from the import manifest, by `kind:name`. */
export async function importedDurations(assetsDir: string): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  const text = await readFile(join(assetsDir, "manifest.json"), "utf8").catch(() => "{}");
  const manifest: unknown = JSON.parse(text);
  const assets = isRecord(manifest) ? manifest["assets"] : undefined;
  if (isRecord(assets)) {
    for (const [key, entry] of Object.entries(assets)) {
      const duration = isRecord(entry) ? entry["duration"] : undefined;
      if (typeof duration === "number") out.set(key, duration);
    }
  }
  return out;
}

const mediaOf = (durations: ReadonlyMap<string, number>): MediaInfo => ({ duration: (asset) => durations.get(`${asset.kind}:${asset.name}`) ?? null });

/** Loads the bundles of a build on disk: each is a file of the build already. */
export const buildHost = (dir: string): ModuleHost => ({
  load: async (bundle) => {
    const module: unknown = await import(pathToFileURL(join(dir, bundle.path)).href);
    return module;
  },
});

/** The film's plan; its assets are `plan.assets`. */
export async function loadPlan(source: FilmSource, assetsDir: string): Promise<FilmPlan> {
  const media = mediaOf(await importedDurations(assetsDir));
  if (source.kind === "module") {
    // The film's work folder holds its imported assets.
    const { value, declared } = await importFilm(source.film, dirname(assetsDir));
    return planFilm(value, { assets: declared, media });
  }
  const opened = await Effect.runPromise(openBuild((path) => readFile(join(source.dir, path), "utf8"), buildHost(source.dir), source.manifest));
  return Effect.runPromise(planFilmDoc(opened.doc, opened.scenes, media));
}
