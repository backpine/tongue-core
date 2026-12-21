// Run this script from a clean installed CLI directory. Each input is a studio directory containing film.tsx.
// Run untraced on the reference host. The separate isolation test proves native dependencies.
import { createHash } from "node:crypto";
import { basename, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

import { Measurement, validRoute } from "./result.ts";
import { backends } from "../../packages/renderer/src/backends/definitions.ts";
import type { Backend } from "../../packages/renderer/src/video/protocol.ts";

const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Measurement));
interface Variant { name: string; flags: string[]; backend?: Backend }

export function benchmarkCases(gpu: string, nativeOnly = false, timing = false): Variant[] {
  if (gpu !== "amd" && gpu !== "nvidia" && gpu !== "apple") throw new Error("Expected amd, nvidia or apple");
  const flags = ["--renderer", gpu];
  if (backends[gpu].quality === "qp") flags.push("--qp", "12");
  if (timing) flags.push("--gpu-timing");
  const variants: Variant[] = [{ name: "native-" + gpu, backend: gpu, flags }];
  if (nativeOnly) return variants;
  if (gpu !== "apple") variants.push({ name: "native-cpu", backend: "cpu", flags: ["--renderer", "cpu", "--crf", "14"] });
  variants.unshift({ name: "ffmpeg-x264", flags: ["--renderer", "ffmpeg", "--raster", gpu === "apple" ? "wasm" : "native", "--encoder", "x264", "--crf", "14"] });
  if (gpu === "amd") variants.splice(1, 0, { name: "ffmpeg-vaapi", flags: ["--renderer", "ffmpeg", "--raster", "gpu", "--encoder", "vaapi-h264", "--qp", "12"] });
  return variants;
}

const benchmark = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const [out, count, repeats, ...studios] = process.argv.slice(2);
  const limit = count === "full" ? undefined : Number(count), runs = Number(repeats);
  if (!out || !studios.length || (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) || !Number.isInteger(runs) || runs < 1)
    return yield* Effect.fail(new Error("Expected fresh output directory, frame count or full, runs and studio paths"));
  const range = limit === undefined ? [] : ["--to", String(limit)];
  yield* fs.makeDirectory(out);
  const variants = benchmarkCases(process.env["TONGUE_BENCH_GPU"] ?? "amd",
    process.env["TONGUE_BENCH_NATIVE_ONLY"] === "1", process.env["TONGUE_GPU_TIMING"] === "1");
  const run = Effect.fn("benchmark.render")(function* ({ name, flags, backend }: Variant, film: string, movie: string) {
    const start = performance.now();
    const p = yield* spawner.spawn(ChildProcess.make(process.execPath, ["node_modules/.bin/tongue", "--json", "render",
      film, ...range, "--workers", "1", "--out", movie, ...flags]));
    const [stdout, stderr, status] = yield* Effect.all([p.stdout.pipe(Stream.decodeText(), Stream.mkString),
      p.stderr.pipe(Stream.decodeText(), Stream.mkString), p.exitCode], { concurrency: 3 });
    const wall = (performance.now() - start) / 1000;
    if (status) return yield* Effect.fail(new Error(name + " " + stderr.slice(-1300)));
    const data = yield* parse(stdout);
    const frames = data.frames, device = data.profile.device;
    if (frames < 1 || (limit !== undefined && frames !== limit) || data.width !== 1920 || data.height !== 1080 || data.workers !== 1 ||
        (backend ? !validRoute(backend, device, frames, 1) : device !== undefined))
      return yield* Effect.fail(new Error("Invalid sample " + stdout));
    // Read after stopping both clocks and before the next run replaces the file.
    const hash = createHash("sha256");
    yield* Stream.runForEach(fs.stream(movie), chunk => Effect.sync(() => { hash.update(chunk); }));
    return { frames, sha256: hash.digest("hex"), wall, seconds: data.seconds, encoder: data.encoder, raster: data.raster, flags, profile: data.profile,
      cliFps: frames / wall, exportFps: frames / data.seconds };
  }, Effect.scoped);
  type Sample = Effect.Success<ReturnType<typeof run>> & { studio: string; variant: string; run: number };
  const rows: Sample[] = [];
  // Separate imports protect the warm cache from other providers' asset revisions.
  for (const studio of studios) {
    const cases = [];
    for (const variant of variants) {
      const dir = join(out, basename(studio) + "-" + variant.name);
      yield* fs.copy(studio, dir);
      yield* fs.remove(join(dir, ".tongue"), { recursive: true, force: true });
      cases.push({ ...variant, film: join(dir, "film.tsx"), movie: dir + ".mp4" });
    }
    let expected = limit;
    for (let i = 0; i <= runs; i++) {
      for (const entry of (i % 2 ? [...cases].reverse() : cases)) {
        const measurement = yield* run(entry, entry.film, entry.movie);
        expected ??= measurement.frames;
        if (measurement.frames !== expected) return yield* Effect.fail(new Error("Duration changed for " + studio));
        const row = { studio: basename(studio), variant: entry.name, run: i, ...measurement };
        rows.push(row);
        yield* Console.log(JSON.stringify(row));
        yield* fs.writeFileString(join(out, "measurements.json"), JSON.stringify(rows, null, 2));
      }
    }
  }
  const summary = variants.map(({ name }) => {
    const warm = rows.filter(row => row.variant === name && row.run > 0);
    const total = warm.reduce((sum, row) => sum + row.frames, 0);
    return { name, frames: total, runs: warm.length,
      cliFps: total / warm.reduce((sum, row) => sum + row.wall, 0),
      exportFps: total / warm.reduce((sum, row) => sum + row.seconds, 0) };
  });
  yield* fs.writeFileString(join(out, "summary.json"), JSON.stringify(summary, null, 2));
});
if (import.meta.main) await Effect.runPromise(benchmark.pipe(Effect.provide(BunServices.layer)));
