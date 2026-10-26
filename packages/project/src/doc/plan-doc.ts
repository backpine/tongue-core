import { planFilm, type FilmPlan, type MediaInfo } from "@tongue-core/film";
import { Effect } from "effect";
import { TimelineError } from "../errors.ts";
import { assembleFilm, type SceneModules } from "./assemble.ts";
import type { FilmDoc } from "./film-doc.ts";

// film.json to a plan, which is what renderers draw: assembled, then planned with stable ids.

/** Plans the film a document describes. `media` gives media lengths when the host knows them. */
export const planFilmDoc = Effect.fn("planFilmDoc")(function* (doc: FilmDoc, scenes: SceneModules, media?: MediaInfo) {
  const film = yield* assembleFilm(doc, scenes);
  return yield* Effect.try({
    try: (): FilmPlan => planFilm(film, media ? { stableIds: true, media } : { stableIds: true }),
    catch: (e) => new TimelineError({ clip: null, message: e instanceof Error ? e.message : String(e) }),
  });
});
