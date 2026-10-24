import { BunServices } from "@effect/platform-bun";
import { Cause, Effect, Exit } from "effect";
import { listBackends } from "./backends.ts";
import { checkFilm } from "./check.ts";
import { describeFilm, openFilm } from "./project.ts";
import { renderVideo, type VideoOptions } from "./render/pipeline.ts";
import { renderSheet, renderStills, type StillsOptions } from "./render/stills.ts";

// The SDK as plain Promises, for applications that don't use Effect. Each call runs the same Effect
// program the CLI runs; a failure rejects with the SDK's tagged error (FilmFailure, ToolFailure…).

const run = async <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect.pipe(Effect.provide(BunServices.layer)));
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
};

export function createTongue() {
  return {
    /** Imports the film's assets and plans it; resolves to its timeline as text and JSON. */
    info: (film: string) => run(openFilm(film).pipe(Effect.map(describeFilm))),
    /** Problems and warnings as data: never rejects for a broken film. */
    check: (film: string) => run(checkFilm(film)),
    /** Frames as PNG files. */
    stills: (film: string, options: StillsOptions) => run(openFilm(film).pipe(Effect.flatMap((f) => renderStills(f, options)))),
    /** Frames tiled into one labelled image. */
    sheet: (film: string, options: StillsOptions & { readonly columns?: number }) => run(openFilm(film).pipe(Effect.flatMap((f) => renderSheet(f, options)))),
    /** The film (or a range of it) as an MP4. */
    render: (film: string, options: VideoOptions) => run(openFilm(film).pipe(Effect.flatMap((f) => renderVideo(f, options)))),
    /** The rasters and encoders this machine can use. */
    backends: () => run(listBackends()),
  };
}

export type Tongue = ReturnType<typeof createTongue>;
