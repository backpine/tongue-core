import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { Effect } from "effect";
import type { ModuleHost, ProjectFiles } from "@tongue-core/project";

// What the tests share: projects as file maps, and a module host the way the SDK's works (each
// bundle written to a file, then imported).

export const fixture = (name: string): string => join(import.meta.dir, "fixtures", name);

/** Every .ts, .tsx and .json file under `dir`, as a project's files. */
export function readProject(dir: string): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (at: string) => {
    for (const name of readdirSync(at).sort()) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(ts|tsx|json)$/.test(name)) out.set(relative(dir, path), readFileSync(path, "utf8"));
    }
  };
  walk(dir);
  return out;
}

/** The project with some files replaced (or removed, when null). */
export function edited(files: ProjectFiles, changes: Readonly<Record<string, string | null>>): ProjectFiles {
  const out = new Map(files);
  for (const [path, text] of Object.entries(changes)) {
    if (text === null) out.delete(path);
    else out.set(path, text);
  }
  return out;
}

/** Loads bundles by writing each to a file of its own and importing it. */
export function fileHost(): ModuleHost {
  const dir = mkdtempSync(join(tmpdir(), "tongue-project-"));
  return {
    load: async (bundle) => {
      const file = join(dir, bundle.path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bundle.code);
      const module: unknown = await import(file);
      return module;
    },
  };
}

export const run = <A, E>(effect: Effect.Effect<A, E>): Promise<A> => Effect.runPromise(effect);

/** The failure of an effect that should fail. */
export const failure = <A, E>(effect: Effect.Effect<A, E>): Promise<E> => Effect.runPromise(Effect.flip(effect));
