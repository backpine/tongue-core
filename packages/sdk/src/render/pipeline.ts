import { Effect, Queue, Stream } from "effect";
import { BackendUnavailable } from "../errors.ts";
import type { OpenFilm, OpenOptions } from "../project.ts";
import type { RenderEvent } from "./events.ts";
import type { VideoOptions } from "./options.ts";
import { Renderer, legacyRenderer, type RendererProvider } from "./provider.ts";

export { defaultWorkers, EncoderError, type VideoOptions } from "./legacy.ts";
export type { RenderEvent, RenderProfile, RenderStart, SoundReport, Stage, VideoResult } from "./events.ts";

// A prepared film can reference provider-specific media. Never silently switch providers after import.
const owners = new WeakMap<OpenFilm, RendererProvider>();
export const openFilm = Effect.fn("openFilm")(function* (path: string, options: OpenOptions = {}) {
  const provider = yield* Renderer;
  const film = yield* provider.open(path, options);
  owners.set(film, provider);
  return film;
});

export const listBackends = Effect.fn("listBackends")(function* () {
  return yield* (yield* Renderer).backends();
});

const render = Effect.fn("renderVideo")(function* (film: OpenFilm, options: VideoOptions, emit: (event: RenderEvent) => Effect.Effect<void>) {
  const provider = yield* Renderer;
  if ((owners.get(film) ?? legacyRenderer) !== provider)
    return yield* new BackendUnavailable({ backend: provider.id, message: "Open and render the film with the same renderer." });
  if (options.hardwareDecode && !provider.hardwareDecode)
    return yield* new BackendUnavailable({ backend: provider.id, message: "Select a native provider with hardwareDecode before opening the film." });
  return yield* provider.render(film, options, emit);
}, Effect.scoped);

/** Renders a film (or a range of it) to an MP4 with its sound. `onStart` and `onProgress` hear how
 *  it goes; renderVideoEvents streams everything that happens instead. */
export const renderVideo = (film: OpenFilm, options: VideoOptions = {}) =>
  render(film, options, (event) => Effect.sync(() => {
    if (event._tag === "Started") options.onStart?.(event.start);
    else if (event._tag === "Frames") options.onProgress?.({ frames: event.frames, total: event.total, fps: event.fps });
  }));

/** renderVideo as a stream of what happens: Started, Frames, Sound (each processor's progress),
 *  Joining, and Done with the result, last. The render runs while the stream is pulled, and stops
 *  if the stream is. A failed render fails the stream. */
export const renderVideoEvents = (film: OpenFilm, options: VideoOptions = {}) =>
  Stream.callback<RenderEvent, Effect.Error<ReturnType<typeof renderVideo>>, Effect.Services<ReturnType<typeof renderVideo>>>((queue) =>
    render(film, options, (event) => Queue.offer(queue, event).pipe(Effect.asVoid)).pipe(
      Effect.flatMap((result) => Queue.offer(queue, { _tag: "Done", result })),
      Effect.andThen(Queue.end(queue)),
    ));
