// One render through the repository's SDK, in a process of its own so the bench can watch its
// memory and stop it. Prints the render's result as one JSON line on stdout.
//   bun child.ts '<request json>'

import { Effect } from "effect";
import { openFilm } from "../../packages/sdk/src/project.ts";
import { renderVideo } from "../../packages/sdk/src/render/pipeline.ts";
import * as TongueServices from "../../packages/sdk/src/TongueServices.ts";
import { parseRequest } from "./request.ts";

const request = parseRequest(process.argv[2] ?? "");

const program = Effect.gen(function* () {
  const film = yield* openFilm(request.film, Object.keys(request.sources).length > 0 ? { sources: request.sources } : {});
  return yield* renderVideo(film, {
    out: request.out, from: request.from, to: request.to, scale: request.scale, workers: request.workers,
    raster: request.raster, encoder: request.encoder, settings: request.settings,
  });
});

const result = await Effect.runPromise(program.pipe(Effect.provide(TongueServices.layer)));
console.log(JSON.stringify(result));
