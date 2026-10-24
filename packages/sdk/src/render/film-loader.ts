import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { collectAssets, planFilm, type Asset, type FilmPlan } from "@tongue/film";
import { isRecord } from "../guards.ts";

// Loading a film inside a render process (a worker, the soundtrack). Plain TypeScript, and the same
// steps as the SDK's openFilm: import the module, plan it with the media lengths import recorded.

/** A film module's load error, with what to do when its JSX isn't set up for Tongue (Bun then
 *  compiles it for React). */
export function explainLoadError(message: string): string {
  if (!/react\/jsx-(dev-)?runtime/.test(message)) return message;
  return `${message}\nThe film's JSX is compiled for React: add "jsx": "react-jsx" and "jsxImportSource": "@tongue/film" to the compilerOptions of the project's tsconfig.json (\`tongue init\` writes one).`;
}

/** A loaded film module: its default export and the assets its modules declared. */
export interface LoadedFilm {
  readonly value: unknown;
  readonly declared: ReadonlyArray<Asset>;
}

// A module runs once per process, so a film's declarations are kept for when it is opened again.
const loaded = new Map<string, LoadedFilm>();

/** Imports a film module (an absolute path), collecting the assets its modules declare. */
export async function importFilm(film: string): Promise<LoadedFilm> {
  const known = loaded.get(film);
  if (known) return known;
  try {
    const { value: mod, assets } = await collectAssets((): Promise<unknown> => import(film));
    const result: LoadedFilm = { value: typeof mod === "object" && mod !== null && "default" in mod ? mod.default : undefined, declared: assets };
    loaded.set(film, result);
    return result;
  } catch (e) {
    throw new Error(explainLoadError(e instanceof Error ? e.message : String(e)));
  }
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

/** The film's plan; its assets are `plan.assets`. */
export async function loadPlannedFilm(film: string, assetsDir: string): Promise<FilmPlan> {
  const { value, declared } = await importFilm(film);
  const durations = await importedDurations(assetsDir);
  return planFilm(value, { assets: declared, media: { duration: (asset) => durations.get(`${asset.kind}:${asset.name}`) ?? null } });
}
