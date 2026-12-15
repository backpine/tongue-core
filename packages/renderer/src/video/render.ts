import { dirname, join, resolve } from "node:path";
import { Effect, Fiber, FileSystem } from "effect";
import {
  checkVideoInputs, defaultVideoOut, RenderFailure, STAGES, type OpenFilm,
  type RenderEvent, type VideoResult, type VideoOptions,
} from "@tongue-core/sdk";
import { availableMemory, noTimes, planSound, renderSoundtrack, type Preparation } from "@tongue-core/sdk/renderer";
import { MEDIA_PROTOCOL } from "../index.ts";
import { type Media } from "./prepare.ts";
import type { Backend } from "./protocol.ts";
import { budgetMiB, planExport, profile, cpuProfile } from "./profile.ts";
import { runWorker } from "./run.ts";

export function renderer(media: Media, device: string, preparation: Preparation, backend: Backend, worker: typeof runWorker) {
  return Effect.fn("NativeVideo.render")(function* (film: OpenFilm, options: VideoOptions, emit: (event: RenderEvent) => Effect.Effect<void>) {
    const started = performance.now();
    const fs = yield* FileSystem.FileSystem;
    const available = availableMemory();
    const plan = yield* planExport(film.plan, options, available, backend);
    const { from, to, width, height, frames, workers, pieces, scale, qp, codec, bitrate, bps, perWorker } = plan;
    const { raster, encoder, preset, gop, threads, fps } = plan;
    const samples = 48000 / fps;
    const out = options.out ?? defaultVideoOut(film);
    const inputs = Object.fromEntries(yield* checkVideoInputs(film));
    for (const file of Object.values(inputs)) {
      if (!(yield* preparation.inspect(file)).video) return yield* new RenderFailure({ message: "Missing video track in " + file });
    }
    const sound = yield* planSound(film.plan, options.sound ?? []);
    const directory = dirname(resolve(out));
    yield* fs.makeDirectory(directory, { recursive: true });
    const work = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".gpu-" });
    yield* emit({ _tag: "Started", start: { width, height, frames, workers, raster, encoder,
      budget: { limit: workers < (options.workers ?? 1) ? "segments" : "requested", perWorker, available } } });
    const drawing = performance.now();
    const soundtrack = yield* Effect.gen(function* () {
      const mix = yield* renderSoundtrack(film, { from, to, work, sound, bitrate, ffmpeg: null, emit });
      const audio = yield* media.encode(mix.audio, from * samples, frames * samples, join(work, "audio.bin"), bps);
      return { audio, sound: mix.sound };
    }).pipe(Effect.forkScoped);

    const progress = pieces.map(() => 0);
    let last = drawing;
    const results = yield* Effect.forEach(pieces, (piece, i) => Effect.gen(function* () {
      const path = join(work, i + ".bin");
      const result = yield* worker({
        kind: "export", backend, fps, raster, preset, gop, threads, protocol: MEDIA_PROTOCOL, device, budgetMiB, width, height, codec, scale, qp, ...piece, out: path,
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
    yield* fs.rename(pending, out);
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
      profile: { stages, decoders, pieces: results.length,
        device: { provider: backend === "amd" ? profile : cpuProfile, node: device, workers: results.map(r => r.metrics) },
        wall: { setup: (drawing - started) / 1000, drawing: (drawn - drawing) / 1000,
          soundtrack: (ready - drawn) / 1000, join: (end - ready) / 1000 } },
    };
    return result;
  }, Effect.scoped, Effect.mapError(e => e._tag === "MediaError" || e._tag === "SchemaError" || e._tag === "PlatformError"
    ? new RenderFailure({ message: e.message }) : e));
}
