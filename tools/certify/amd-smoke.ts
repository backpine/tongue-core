// Run through amd-env.sh. Copy fixtures first so even a negative import is isolated.
import { join, resolve } from "node:path";
import { Effect, FileSystem, Stream } from "effect";
import { openFilm, rendererLayer, renderVideo, renderVideoEvents, TongueServices } from "@tongue-core/sdk";
import { nativeRenderer } from "../../packages/renderer/src/native.ts";
import { SuiteError } from "./bundle.ts";

const fail = (message: string) => new SuiteError({ message });
const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const root = resolve(".bench/gpu");
  const folder = join(root, "studio");
  const filmPath = join(folder, "film.tsx");
  const out = join(root, "target.mp4");
  yield* fs.copy(join(process.argv[2] ?? ".bench/certify/bundle", "black"), folder);
  yield* fs.writeFileString(out, "original");
  const cpu = process.argv[3] === "cpu";
  const unavailable = yield* Effect.result(nativeRenderer({ device: "/dev/dri/invalid" }));
  if (unavailable._tag !== "Failure") return yield* fail("Replaced the requested device");
  const provider = yield* nativeRenderer({ renderer: cpu ? "cpu" : "amd" });
  yield* Effect.gen(function* () {
    const cold = yield* openFilm(filmPath);
    const warm = yield* openFilm(filmPath);
    if (!cold.imported.imported.length || warm.imported.imported.length) return yield* fail("Prepared cache was not reused");
    const asset = join(warm.project.assetsDir, "video/stripe");
    for (const part of ["poster.qoi", "proxy/00000.mp4"]) {
      const path = join(asset, part);
      const size = (yield* fs.stat(path)).size;
      if (part === "poster.qoi") yield* fs.remove(path);
      else yield* fs.writeFileString(path, "truncated");
      const repaired = yield* openFilm(filmPath);
      if (!repaired.imported.imported.length || (yield* fs.stat(path)).size !== size)
        return yield* fail("Did not repair cached " + part);
    }
    const unsupported = yield* Effect.result(renderVideo(warm, { out, encoder: cpu ? "vaapi-h264" : "x264" }));
    if (unsupported._tag !== "Failure" || unsupported.failure._tag !== "InvalidRequest") return yield* fail("Accepted incompatible encoder");
    // Stop pulling at first progress. The SDK must interrupt child processes and
    // finish releasing their scopes before a subsequent render can publish.
    yield* renderVideoEvents(warm, { out }).pipe(Stream.filter(e => e._tag === "Frames"), Stream.take(1), Stream.runDrain);
    if ((yield* fs.readFileString(out)) !== "original") return yield* fail("Cancellation published a partial file");
    if ((yield* fs.readDirectory(root)).some(n => n.startsWith(".gpu-"))) return yield* fail("Leaked a staging directory");
    const clip = yield* renderVideo(warm, { out, from: 4, to: 24, workers: 2 });
    const workers = clip.profile.device?.workers;
    if (!workers || workers.length !== 2 || workers.some(w => w.alphaFrames !== 10 || w.hostFrames !== (cpu ? 10 : 0)))
      return yield* fail("Recovery did not use both workers and both alpha streams");
    const movie = yield* fs.readFile(out);
    // Force an atomic rename failure after the movie has been encoded and muxed.
    const blocked = join(root, "blocked.mp4");
    yield* fs.makeDirectory(blocked);
    const publish = yield* Effect.result(renderVideo(warm, { out: blocked, to: 2 }));
    if (publish._tag !== "Failure" || (yield* fs.stat(blocked)).type !== "Directory" ||
        (yield* fs.readDirectory(root)).some(n => n.startsWith(".gpu-")))
      return yield* fail("Publish failure changed the destination or leaked a staging directory");
    yield* fs.writeFileString(join(folder, "stripe.webm"), "truncated");
    const broken = yield* Effect.result(renderVideo(warm, { out }));
    if (broken._tag !== "Failure" || !Buffer.from(movie).equals(yield* fs.readFile(out)))
      return yield* fail("Corrupt input overwrote the previous movie");
    console.log(provider.id, "cold/warm import, rejection, cancellation, recovery, alpha, trim and atomic output passed");
  }).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: !cpu } })));
});
await Effect.runPromise(run.pipe(Effect.provide(TongueServices.layer)));
