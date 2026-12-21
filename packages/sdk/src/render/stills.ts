import { join } from "node:path";
import { FilmRenderer, loadAssets, encodeQoi, type VideoFrameSource, type LoadedAssets } from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";
import { Effect, FileSystem, Path } from "effect";
import { InvalidRequest, messageOf, RenderFailure } from "../errors.ts";
import { defaultStillsDir, videoInputs, type OpenFilm } from "../project.ts";
import { MediaPreparation, type Preparation } from "../import/preparation.ts";
import { writeSheet } from "./sheet.ts";
import { ffmpegPath } from "../tools.ts";
import { frameWithVideo } from "./frame.ts";
import { checkVideoInputs } from "./inputs.ts";
import { FfmpegVideoFrames } from "./video-frames.ts";

// Stills: frames of a film as PNG files, drawn in this process by the embedded wasm raster (the one
// the browser player uses). What agents look at, and what a contact sheet is made of.

/** Reads a film's imported assets from disk. */
export const loadFilmAssets = (film: OpenFilm, options: { readonly audio?: boolean } = {}): Promise<LoadedAssets> =>
  loadAssets(film.assets, (path) => Bun.file(join(film.project.assetsDir, path)).bytes(), options);

/** Decodes a film's video clips from their original files (`videoInputs`), with its FIFOs in `dir`. */
export function videoFramesFor(film: OpenFilm, assets: LoadedAssets, ffmpeg: string, dir: string): FfmpegVideoFrames {
  const inputs = videoInputs(film);
  return new FfmpegVideoFrames(ffmpeg, dir, (asset: VideoAsset) => {
    const info = assets.videos.get(asset.name)?.info;
    const path = Object.hasOwn(inputs, asset.name) ? inputs[asset.name] : undefined;
    return info && path !== undefined ? { path, info } : null;
  });
}

export interface StillsOptions {
  readonly frames: ReadonlyArray<number>;
  /** Of the film's size (default 0.5). */
  readonly scale?: number;
  /** Default: out/stills under the root (out/stills-<scene> for one scene). */
  readonly outDir?: string;
}

export interface Still {
  readonly frame: number;
  readonly path: string;
}

const nativeStill = Effect.fn("nativeStill")(function* (
  renderer: FilmRenderer, assets: LoadedAssets, files: Readonly<Record<string, string>>,
  media: Preparation, frame: number, scale: number,
) {
  const fail = (error: unknown) => new RenderFailure({ message: "Frame " + frame + " · " + messageOf(error) });
  const images = new Map<string, Uint8Array>();
  const key = (asset: VideoAsset, index: number) => asset.name + "/" + index;
  const video: VideoFrameSource = { frame: (asset, index) => images.get(key(asset, index)) ?? null };
  const compose = () => renderer.displayList(frame, { scale, video });
  const drawing = yield* Effect.try({ try: compose, catch: fail });
  for (const request of drawing.videoFrames) {
    const { asset, frame: index } = request;
    if (video.frame(asset, index)) continue;
    const info = assets.videos.get(asset.name)?.info;
    const file = files[asset.name];
    if (!info || !file) return yield* fail("Missing video " + asset.name);
    const read = (producer: Preparation) => producer.poster(file, index / info.fps, info.width, info.height, info.alpha);
    const image = yield* read(media).pipe(Effect.catch(error =>
      error.deviceFailure && media.fallback ? Effect.flatMap(media.fallback(error), read) : Effect.fail(error)));
    images.set(key(asset, index), encodeQoi(image));
  }
  return yield* Effect.try({ try: () => {
    const final = images.size ? compose() : drawing;
    if (final.videoFrames.some(r => !video.frame(r.asset, r.frame))) throw new Error("Missing video frame");
    renderer.draw(final);
    return renderer.png();
  }, catch: fail });
});

export const renderStills = Effect.fn("renderStills")(function* (film: OpenFilm, options: StillsOptions) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const scale = options.scale ?? 0.5;
  if (!(scale > 0 && scale <= 4)) return yield* new InvalidRequest({ message: `scale must be above 0 and at most 4, not ${scale}.` });
  const outside = options.frames.filter((f) => !(Number.isInteger(f) && f >= 0 && f < film.plan.length));
  if (outside.length) return yield* new InvalidRequest({ message: `${outside.length === 1 ? `Frame ${outside.join("")} is` : `Frames ${outside.join(", ")} are`} outside the film (0–${film.plan.length - 1}).` });
  const sources = Object.fromEntries(yield* checkVideoInputs(film));
  const media = yield* MediaPreparation;
  const outDir = options.outDir ?? defaultStillsDir(film);
  yield* fs.makeDirectory(outDir, { recursive: true });
  const fail = (e: unknown) => new RenderFailure({ message: messageOf(e) });
  const assets = yield* Effect.tryPromise({ try: () => loadFilmAssets(film, { audio: false }), catch: fail });
  const renderer = yield* Effect.tryPromise({ try: () => FilmRenderer.create(film.plan, assets), catch: fail });
  const frames = yield* fs.makeTempDirectoryScoped({ prefix: "tongue-stills-" });
  const video = media ? undefined : yield* Effect.acquireRelease(Effect.map(ffmpegPath, ffmpeg => videoFramesFor({ ...film, sources }, assets, ffmpeg, frames)), (v) => Effect.promise(() => v.close()));
  const stills: Array<Still> = [];
  for (const frame of options.frames) {
    const png = media ? yield* nativeStill(renderer, assets, sources, media, frame, scale) : yield* Effect.tryPromise({
      try: async () => {
        if (!video) throw new Error("Missing video reader");
        renderer.draw(await frameWithVideo(renderer, frame, scale, video));
        return renderer.png();
      },
      catch: (e) => new RenderFailure({ message: `Frame ${frame}: ${messageOf(e)}` }),
    });
    const file = path.join(outDir, `f${String(frame).padStart(5, "0")}.png`);
    yield* fs.writeFile(file, png);
    stills.push({ frame, path: file });
  }
  return stills;
}, Effect.scoped);

/** Frames tiled into one labelled image (what an agent reviews a film with). */
export const renderSheet = Effect.fn("renderSheet")(function* (film: OpenFilm, options: StillsOptions & { readonly columns?: number }) {
  const stills = yield* renderStills(film, options);
  const path = yield* Path.Path;
  const out = path.join(options.outDir ?? defaultStillsDir(film), "sheet.png");
  if (stills.length === 1) return { stills, sheet: stills[0]?.path ?? out };
  const columns = Math.max(1, Math.min(options.columns ?? 4, stills.length));
  yield* writeSheet(stills, columns, out);
  return { stills, sheet: out };
});
