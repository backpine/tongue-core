// Run through the platform regression script. Copy fixtures first so even a negative import is isolated.
import { join, resolve } from "node:path";
import { Effect, FileSystem, Stream } from "effect";
import { openFilm, rendererLayer, renderVideo, renderVideoEvents, TongueServices } from "@tongue-core/sdk";
import { demuxMp4 } from "@tongue-core/engine";
import { nativeRenderer } from "../../packages/renderer/src/native.ts";
import { SuiteError } from "./bundle.ts";

const fail = (message: string) => new SuiteError({ message });
// VideoToolbox can vary the packet sizes when rebuilding the same proxy.
// Require a complete keyframe-led track with the original dimensions and timing.
function proxyLayout(bytes: Uint8Array) {
  const { codec, width, height, timescale, samples } = demuxMp4(bytes);
  if (!samples[0]?.key || samples.some(s => !s.size || s.offset + s.size > bytes.length))
    throw new Error("Incomplete proxy track");
  return JSON.stringify([codec, width, height, timescale, samples.map(s => [s.dts, s.cts, s.duration])]);
}

const run = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const apple = process.argv[3] === "apple";
  const nvidia = process.argv[3] === "nvidia";
  const standalone = apple || nvidia;
  const root = standalone ? yield* fs.makeTempDirectoryScoped({ directory: resolve(".bench"), prefix: "recovery-" }) : resolve(".bench/gpu");
  const folder = join(root, "studio");
  const filmPath = join(folder, "film.tsx");
  const out = join(root, "target.mp4");
  yield* fs.copy(join(process.argv[2] ?? ".bench/certify/bundle", "black"), folder);
  yield* fs.writeFileString(out, "original");
  const cpu = process.argv[3] === "cpu";
  const unavailable = yield* Effect.result(nativeRenderer({ device: nvidia ? "ffff:ff:ff.7" : "/dev/dri/invalid" }));
  if (unavailable._tag !== "Failure") return yield* fail("Replaced the requested device");
  // Simulate losing the render node after the final progress event. No host
  // devices, permissions or driver state are modified.
  let disconnected = false;
  const devices: FileSystem.FileSystem = {
    ...fs,
    exists: path => disconnected && path.endsWith("/libtongue_apple.dylib") ? Effect.succeed(false) : fs.exists(path),
    open: (path, options) => fs.open(disconnected && path.startsWith(nvidia ? "/dev/nvidia" : "/dev/dri/renderD") ? join(root, "absent") : path, options),
  };
  const backend = apple ? "apple" : nvidia ? "nvidia" : cpu ? "cpu" : "amd";
  const select = nativeRenderer({ renderer: backend, cache: standalone ? join(root, "cache") : undefined }).pipe(Effect.provideService(FileSystem.FileSystem, devices));
  const provider = yield* select;
  if (provider.qualification !== "fresh" || (yield* select).qualification !== "cached")
    return yield* fail("Qualification did not transition from fresh to cached");
  yield* Effect.gen(function* () {
    const cold = yield* openFilm(filmPath);
    const warm = yield* openFilm(filmPath);
    if (!cold.imported.imported.length || warm.imported.imported.length) return yield* fail("Prepared cache was not reused");
    const asset = join(warm.project.assetsDir, "video/stripe");
    for (const part of ["poster.qoi", "proxy/00000.mp4"]) {
      const path = join(asset, part);
      const original = yield* fs.readFile(path);
      if (part === "poster.qoi") yield* fs.remove(path);
      else yield* fs.writeFileString(path, "truncated");
      const repaired = yield* openFilm(filmPath);
      const restored = yield* fs.readFile(path);
      const complete = part === "poster.qoi" ? Buffer.from(original).equals(restored) : proxyLayout(original) === proxyLayout(restored);
      if (!repaired.imported.imported.length || !complete)
        return yield* fail("Did not repair cached " + part);
    }
    const unsupported = yield* Effect.result(renderVideo(warm, { out, encoder: cpu ? "vaapi-h264" : "x264" }));
    if (unsupported._tag !== "Failure" || unsupported.failure._tag !== "InvalidRequest") return yield* fail("Accepted incompatible encoder");
    const collision = yield* Effect.result(renderVideo(warm, { out: join(folder, "stripe.webm"), to: 1 }));
    if (collision._tag !== "Failure" || collision.failure._tag !== "InvalidRequest")
      return yield* fail("Allowed export over a source");
    let refused = false;
    const parallel = yield* Effect.result(provider.render(warm, { out, to: 2 }, event => Effect.gen(function* () {
      if (event._tag === "Started") {
        const second = yield* Effect.result(provider.render(warm, { out, to: 1 }, () => Effect.void).pipe(Effect.provide(TongueServices.layer)));
        refused = second._tag === "Failure" && second.failure._tag === "InvalidRequest";
      }
      if (event._tag === "Frames") disconnected = !cpu;
    })));
    disconnected = false;
    if (!refused) return yield* fail("Two writers claimed the same output");
    if (!cpu) {
      if (parallel._tag !== "Failure" || !parallel.failure.message.includes("GPU or driver changed") ||
          (yield* fs.readFileString(out)) !== "original" || (yield* select).qualification !== "fresh")
        return yield* fail("Device loss published an output or retained a stale qualification");
    } else if (parallel._tag !== "Success") return yield* fail("Original writer lost its claim");
    yield* fs.writeFileString(out, "original");
    const source = yield* fs.readFileString(filmPath);
    const crash = 'if (process.argv[1]?.endsWith("/video/worker.ts")) process.exit(42);\n';
    yield* fs.writeFileString(filmPath, crash + source);
    const crashed = yield* Effect.result(renderVideo(warm, { out, to: 2 }));
    yield* fs.writeFileString(filmPath, source);
    if (crashed._tag !== "Failure" || !crashed.failure.message.includes("42") ||
        (yield* fs.readFileString(out)) !== "original" || (yield* select).qualification !== "fresh")
      return yield* fail("Worker crash did not protect the output and invalidate qualification");
    // Stop pulling at first progress. The SDK must interrupt child processes and
    // finish releasing their scopes before a subsequent render can publish.
    for (let attempt = 0; attempt < 3; attempt++)
      yield* renderVideoEvents(warm, { out, workers: 2 }).pipe(Stream.filter(e => e._tag === "Frames"), Stream.take(1), Stream.runDrain);
    if ((yield* fs.readFileString(out)) !== "original") return yield* fail("Cancellation published a partial file");
    if ((yield* fs.readDirectory(root)).some(n => n.startsWith(".gpu-"))) return yield* fail("Leaked a staging directory");
    // The isolated runtime provides a 64 KiB scratch filesystem. A one-second
    // stereo mix alone exceeds it. Then prove the next job can still publish.
    // Standalone runs use a per-process file limit in a separate CLI invocation.
    const pressure = standalone ? join(root, "pressure") : "/pressure";
    if (standalone) yield* fs.makeDirectory(pressure);
    const limited = join(pressure, "target.mp4");
    yield* fs.writeFileString(limited, "previous");
    const failed = standalone
      ? Bun.spawnSync(["bash", "-c", 'ulimit -f 128 && exec "$@"', "pressure", process.execPath,
        "packages/cli/src/bin.ts", "render", filmPath, "--renderer", backend, "--out", limited]).exitCode !== 0
      : (yield* Effect.result(renderVideo(warm, { out: limited })))._tag === "Failure";
    if (!failed || (yield* fs.readFileString(limited)) !== "previous" ||
        (yield* fs.readDirectory(pressure)).length !== 1)
      return yield* fail("Disk pressure published a partial movie or leaked staging files");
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
    console.log(provider.id, "cache repair, qualification, collision, crash, cancellation, disk pressure, recovery, alpha, trim and atomic output passed");
  }).pipe(Effect.provide(rendererLayer({ provider, policy: { native: true, gpuVideo: !cpu } })));
});
await Effect.runPromise(run.pipe(Effect.scoped, Effect.provide(TongueServices.layer)));
