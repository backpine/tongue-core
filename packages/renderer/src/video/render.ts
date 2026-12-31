import { basename, dirname, join, resolve } from "node:path";
import { Effect, Fiber, FileSystem } from "effect";
import {
  InvalidRequest, checkVideoInputs, defaultVideoOut, RenderFailure, STAGES, type OpenFilm,
  type BackendPackage, type RenderEvent, type VideoResult, type VideoOptions,
} from "@tongue-core/sdk";
import { availableMemory, noTimes, planSound, renameSettled, renderSoundtrack, type Preparation } from "@tongue-core/sdk/renderer";
import { MEDIA_PROTOCOL } from "../index.ts";
import { type Media } from "./prepare.ts";
import type { Backend } from "./protocol.ts";
import type { EncodeLimits } from "../gpu/output.ts";
import { backends } from "../backends/definitions.ts";
import { planExport } from "./profile.ts";
import type { runWorker } from "./run.ts";

// A failed or interrupted job releases its destination only after cleanup.
const destinations = new Set<string>();
const claim = (path: string) => Effect.acquireRelease(
  Effect.suspend(() => {
    if (destinations.has(path)) return Effect.fail(new InvalidRequest({ message: "Already rendering to " + path }));
    destinations.add(path);
    return Effect.void;
  }),
  () => Effect.sync(() => destinations.delete(path)),
);

export function renderer(
  media: Media, device: string, preparation: Preparation, backend: Backend, worker: typeof runWorker,
  info: BackendPackage, outputs?: EncodeLimits, hardwareDecode = false,
) {
  const { name, version, api, sha256 } = info;
  const backendPackage = { name, version, api, sha256 };
  return Effect.fn("NativeVideo.render")(function* (film: OpenFilm, options: VideoOptions, emit: (event: RenderEvent) => Effect.Effect<void>) {
    if (options.hardwareDecode && !hardwareDecode) return yield* new InvalidRequest({ message: "Require hardware decode before opening the film" });
    const started = performance.now();
    const fs = yield* FileSystem.FileSystem;
    const out = options.out ?? defaultVideoOut(film);
    const inputs = Object.fromEntries(yield* checkVideoInputs(film));
    const sources = [film.project.film, ...Object.values(inputs), ...film.assets.map(a => resolve(film.project.root, a.source))];
    if (sources.some(path => resolve(path) === resolve(out)))
      return yield* new InvalidRequest({ message: "The output would overwrite a project source" });
    const pixels = [];
    for (const file of Object.values(inputs)) {
      const { video } = yield* preparation.inspect(file);
      if (!video) return yield* new RenderFailure({ message: "Missing video track in " + file });
      pixels.push(video.width * video.height * (video.alpha ? 2 : 1));
    }
    const plan = yield* planExport(film.plan, options, availableMemory(), backend, pixels, undefined, outputs);
    const { from, to, width, height, frames, workers, pieces, scale, qp, codec, bitrate, bps, budget } = plan;
    const { raster, encoder, preset, gop, threads, fps, budgetMiB } = plan;
    const samples = 48000 / fps;
    const sound = yield* planSound(film.plan, options.sound ?? []);
    const directory = dirname(resolve(out));
    yield* fs.makeDirectory(directory, { recursive: true });
    yield* claim(join(yield* fs.realPath(directory), basename(out)));
    const work = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".gpu-" });
    yield* emit({ _tag: "Started", start: { width, height, frames, workers, raster, encoder,
      budget } });
    const drawing = performance.now();
    const soundtrack = yield* Effect.gen(function* () {
      const mix = yield* renderSoundtrack(film, { from, to, work, sound, bitrate, ffmpeg: null, emit });
      const audio = yield* media.encode(mix.audio, mix.audioStart * samples, frames * samples, join(work, "audio.bin"), bps);
      return { audio, sound: mix.sound };
    }).pipe(Effect.forkScoped);

    const progress = pieces.map(() => 0);
    let last = drawing;
    const results = yield* Effect.forEach(pieces, (piece, i) => Effect.gen(function* () {
      const path = join(work, i + ".bin");
      const result = yield* worker({
        appleH264Bps: plan.appleH264?.quality === "standard" ? plan.appleH264.targetBps : undefined,
        kind: "export", hardwareDecode, gpuTiming: options.gpuTiming, backend, fps, raster, preset, gop, threads, protocol: MEDIA_PROTOCOL, device, budgetMiB, width, height, codec, scale, qp, ...piece, out: path,
        source: film.source, assetsDir: film.project.assetsDir, inputs,
      }, n => {
        progress[i] = n;
        const count = progress.reduce((a, b) => a + b, 0);
        const now = performance.now();
        if (now - last < 500 && count < frames) return Effect.void;
        last = now;
        return emit({ _tag: "Frames", frames: count, total: frames, fps: count * 1000 / (now - drawing) });
      });
      return { path, ...result };
    }), { concurrency: workers });
    const drawn = performance.now();
    const mixed = yield* Fiber.join(soundtrack);
    const ready = performance.now();
    yield* emit({ _tag: "Joining" });
    const pending = join(work, "movie.mp4");
    yield* media.packageMovie({ video: results.map(r => r.path), audio: mixed.audio, width, height, fps, frames, codec }, pending);
    const index = yield* media.inspect(pending);
    const video = index.streams.find(s => s.codec_type === "video");
    if (!video || Number(video.nb_frames) !== frames || video.width !== width || video.height !== height ||
        video.codec_name !== codec || !index.streams.some(s => s.codec_name === "aac"))
      return yield* new RenderFailure({ message: "Packaged movie failed stream validation" });
    yield* renameSettled(pending, out);
    const end = performance.now();
    const seconds = (end - started) / 1000;
    const stages = noTimes();
    const decoders = { starts: 0, skipped: 0 };
    for (const result of results) {
      for (const k of STAGES) stages[k] += result.stages[k];
      decoders.starts += result.metrics.starts;
      decoders.skipped += result.metrics.skipped;
    }
    const result: VideoResult = {
      out, width, height, frames, duration: frames / fps, raster, encoder, workers, seconds, fps: frames / seconds, sound: mixed.sound,
      profile: { stages, decoders, budget, pieces: results.length,
        device: {
          appleH264: plan.appleH264,
          backendPackage, hardwareDecode, surfaceBudgetMiB: budgetMiB,
          preparedBy: backends[backend].id, preparationRevision: preparation.revision,
          provider: backends[backend].id, node: device, workers: results.map(r => r.metrics),
        },
        wall: { setup: (drawing - started) / 1000, drawing: (drawn - drawing) / 1000,
          soundtrack: (ready - drawn) / 1000, join: (end - ready) / 1000 } },
    };
    return result;
  }, Effect.scoped, Effect.mapError(e => e._tag === "MediaError" || e._tag === "SchemaError" || e._tag === "PlatformError"
    ? new RenderFailure({ message: e.message }) : e));
}
