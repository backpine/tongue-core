import type { Node, SceneDefinition } from "@tongue-core/film";
import { isScene } from "@tongue-core/film";
import { Effect } from "effect";
import { LoadError } from "../errors.ts";
import { assembleFilm } from "../doc/assemble.ts";
import { decodeFilmDoc } from "../doc/check.ts";
import { defaultOf } from "./scene.ts";
import { linkModule } from "./host.ts";

// A build whose bundles a bundler has already imported (the browser player's dev build): film.json
// as parsed JSON, and each scene bundle's module by scene id. Linked and assembled into the film.

/** The <Film> of a build, from film.json's JSON and the imported scene bundle modules. */
export const filmFromModules = Effect.fn("filmFromModules")(function* (json: unknown, modules: Readonly<Record<string, unknown>>) {
  const doc = yield* decodeFilmDoc(json);
  const scenes = new Map<string, SceneDefinition>();
  for (const entry of doc.scenes) {
    const module = modules[entry.id];
    if (module === undefined) return yield* new LoadError({ file: entry.bundle, message: `No module was given for scene "${entry.id}" (${entry.bundle}).` });
    const exports = yield* Effect.try({
      try: () => linkModule(module, { path: entry.bundle, entry: entry.file }),
      catch: (e) => (e instanceof LoadError ? e : new LoadError({ file: entry.file, message: e instanceof Error ? e.message : String(e) })),
    });
    const scene = defaultOf(exports);
    if (!isScene(scene) || scene.name !== entry.id) return yield* new LoadError({ file: entry.file, message: `${entry.bundle} doesn't export scene "${entry.id}".` });
    scenes.set(entry.id, scene);
  }
  const film: Node = yield* assembleFilm(doc, scenes);
  return film;
});
