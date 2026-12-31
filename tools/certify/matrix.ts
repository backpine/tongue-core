// Exercise the same deterministic trims on both devices. Each case is a real
// export. The separately pinned studio suite owns pixel and audio comparisons.
import { join, resolve } from "node:path";
import { validRoute } from "./result.ts";
import { Backend } from "../../packages/renderer/src/video/protocol.ts";
import { backends, requestedCodec } from "../../packages/renderer/src/backends/definitions.ts";
import { Effect, FileSystem, Schema } from "effect";
import { openFilm, rendererLayer, renderVideo, TongueServices, type VideoOptions } from "@tongue-core/sdk";
import { makeMedia } from "../../packages/renderer/src/index.ts";
import { nativeRenderer } from "../../packages/renderer/src/native.ts";
import { readBundle, sha, SuiteError, type Studio } from "./bundle.ts";

export function variants(studio: Studio, index: number, backend: Backend): VideoOptions[] {
  const { encoders, quality, kind, maxWorkers } = backends[backend];
  const cpu = kind === "cpu";
  const result: VideoOptions[] = [];
  for (let size = 0; size < 4; size++) {
    for (let range = 0; range < 4; range++) {
      const frames = Math.min(studio.frames, 1 + range * 3);
      const room = studio.frames - frames;
      const from = range === 0 ? room : range === 1 ? 0 : Math.floor(room * (range - 1) / 3);
      const multi = maxWorkers >= 2 && (index + size + range) % 7 === 0;
      result.push({
        from, to: from + frames, scale: (4 + size) / 5, workers: multi ? 2 : 1,
        audioBitrate: (64 + range * 64) + "k",
        encoder: cpu && range === 3 ? encoders.hevc : encoders.h264,
        settings: cpu ? { crf: 12 + size, threads: 1 } : quality === "videotoolbox" ? {} : { qp: 12 + size },
      });
    }
  }
  return result;
}

const run = Effect.gen(function* () {
  const [root, digest, backend, count = "750"] = process.argv.slice(2);
  const limit = Number(count);
  if (!root || !digest || !Schema.is(Backend)(backend) || !Number.isSafeInteger(limit) || limit < 1)
    return yield* new SuiteError({ message: "Expected BUNDLE DIGEST amd|nvidia|apple|cpu [COUNT]" });
  const bundle = yield* readBundle(resolve(root), digest);
  if (limit > bundle.cases.length * 16) return yield* new SuiteError({ message: "Insufficient studio cases" });
  const fs = yield* FileSystem.FileSystem;
  const out = resolve(".bench/gpu/matrix");
  yield* fs.makeDirectory(out);
  const provider = yield* nativeRenderer({ renderer: backend });
  const media = yield* makeMedia({ cache: join(out, "cache"), apple: backend === "apple",
    ...(backend === "apple" ? { bin: provider.backendPackage?.directory } : {}) });
  const cpu = backend === "cpu";
  const policy = { native: true, gpuVideo: !cpu };
  const started = performance.now();
  let finished = 0;
  const rows = yield* Effect.forEach(bundle.cases, (studio, index) => Effect.gen(function* () {
    const options = variants(studio, index, backend).filter((_, i) => i * bundle.cases.length + index < limit);
    if (!options.length) return [];
    const dir = join(out, studio.id);
    yield* fs.makeDirectory(dir);
    for (const path of Object.keys(bundle.inputs).filter(path => path.startsWith(studio.id + "/")))
      yield* fs.copyFile(join(root, path), join(out, path));
    const film = yield* openFilm(join(dir, "film.tsx"));
    return yield* Effect.forEach(options, (request, i) => Effect.gen(function* () {
      const name = studio.id + "-" + i;
      const path = join(out, name + ".mp4");
      const result = yield* renderVideo(film, { ...request, out: path });
      const workers = result.profile.device?.workers;
      const frames = (request.to ?? 0) - (request.from ?? 0);
      const ticks = frames * 48000 / studio.fps;
      const [video, audio] = (yield* media.inspect(path)).streams;
      if (result.frames !== frames || result.workers !== Math.min(frames, request.workers ?? 1) ||
          !workers || !validRoute(backend, result.profile.device, frames, result.workers) ||
          video?.duration_ts !== ticks || audio?.duration_ts !== ticks || audio.codec_name !== "aac" || audio.channels !== 2 ||
          video.width !== Math.round(studio.width * (request.scale ?? 1)) || video.height !== Math.round(studio.height * (request.scale ?? 1)) ||
          video.codec_name !== requestedCodec(request))
        return yield* new SuiteError({ message: "Invalid export " + name });
      if (++finished % 50 === 0) console.log(provider.id, finished, "exports");
      return { name, request, frames, profile: result.profile, seconds: result.seconds, sha256: sha(yield* fs.readFile(path)),
        peakKiB: Math.max(...workers.map(w => w.maxRssKiB)) };
    }));
  }), { concurrency: 4 }).pipe(Effect.provide(rendererLayer({ provider, policy })));
  const results = rows.flat();
  if (results.length !== limit || (yield* fs.readDirectory(out)).some(n => n.startsWith(".gpu-")))
    return yield* new SuiteError({ message: "Incomplete matrix or staging leak" });
  const seconds = (performance.now() - started) / 1000;
  yield* fs.writeFileString(join(out, "results.json"), JSON.stringify({ digest, backend, seconds, results }, null, 2));
  console.log(provider.id, results.length, "exports passed in", Math.round(seconds), "seconds");
});
if (import.meta.main) await Effect.runPromise(run.pipe(Effect.provide(TongueServices.layer)));
