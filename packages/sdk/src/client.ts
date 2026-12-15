import { Cause, Effect, Exit } from "effect";
import { rendererLayer, type RendererSelection } from "./render/provider.ts";
import { checkFilm } from "./check.ts";
import { initProject, listTemplates, type InitOptions } from "./init.ts";
import { buildFilm, describeFilm, type OpenOptions } from "./project.ts";
import { openFilm, listBackends, renderVideo, type VideoOptions } from "./render/pipeline.ts";
import { renderSheet, renderStills, type StillsOptions } from "./render/stills.ts";
import * as TongueServices from "./TongueServices.ts";
import type { MediaOptions } from "./media/cache.ts";

// The SDK as plain Promises, for applications that don't use Effect. Each call runs the same Effect
// program the CLI runs; a failure rejects with the SDK's tagged error (FilmFailure, ToolFailure…).

const run = async <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>, signal?: AbortSignal): Promise<A> => {
  const exit = await Effect.runPromiseExit(effect.pipe(Effect.provide(TongueServices.layer)), { signal });
  if (Exit.isSuccess(exit)) return exit.value;
  throw Cause.squash(exit.cause);
};

export function createTongue(configuration: { readonly media?: MediaOptions; readonly renderer?: RendererSelection } = {}) {
  const layer = rendererLayer(configuration.renderer);
  return {
    /** Makes a film project in a new or empty folder from a template. */
    init: (dir: string, options?: InitOptions) => run(initProject(dir, options)),
    /** The templates that come with Tongue. */
    templates: () => run(listTemplates()),
    /** Builds a film project: build.json, film.json and a bundle per scene, in its dist folder. */
    build: (project: string, options?: { readonly out?: string; readonly media?: MediaOptions }) => run(buildFilm(project, { media: configuration.media, ...options })),
    /** Imports the film's assets and plans it; resolves to its timeline as text and JSON. */
    info: (film: string) => run(openFilm(film, configuration).pipe(Effect.map(describeFilm))),
    /** Problems and warnings as data: never rejects for a broken film. */
    check: (film: string) => run(checkFilm(film, configuration)),
    /** Frames as PNG files. */
    stills: (film: string, options: StillsOptions & OpenOptions) => run(openFilm(film, { ...configuration, ...options }).pipe(Effect.flatMap((f) => renderStills(f, options)))),
    /** Frames tiled into one labelled image. */
    sheet: (film: string, options: StillsOptions & OpenOptions & { readonly columns?: number }) => run(openFilm(film, { ...configuration, ...options }).pipe(Effect.flatMap((f) => renderSheet(f, options)))),
    /** The film (or a range of it, or one scene of a project) as an MP4. */
    render: (film: string, options: VideoOptions & OpenOptions & { readonly signal?: AbortSignal }) => run(openFilm(film, { ...configuration, ...options }).pipe(Effect.flatMap((f) => renderVideo(f, options)), Effect.provide(layer)), options.signal),
    /** The rasters and encoders this machine can use. */
    backends: () => run(listBackends().pipe(Effect.provide(layer))),
  };
}

export type Tongue = ReturnType<typeof createTongue>;
