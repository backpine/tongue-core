import { filmFromModules } from "@tongue-core/project/load";
import { Effect } from "effect";

// A built project's film, in the Dynamic Worker: film.json's JSON and the scene bundles' modules,
// linked against this bundle's one @tongue-core/film and assembled. The runner plans it like any film.

/** The <Film> of a build. Throws what film.json or a bundle gets wrong, with its path or file. */
export const filmFromBuild = (json: unknown, modules: Readonly<Record<string, unknown>>): unknown => Effect.runSync(filmFromModules(json, modules));
