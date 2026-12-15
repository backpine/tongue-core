// Copy next to a clean installed CLI. Each input is a studio directory containing film.tsx.
// Run untraced on the reference host. The separate isolation test proves native dependencies.
import { basename, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Schema, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";

const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
  ok: Schema.Literal(true), frames: Schema.Int, width: Schema.Int, height: Schema.Int, workers: Schema.Int,
  raster: Schema.String, encoder: Schema.String, seconds: Schema.Number,
  profile: Schema.Struct({ device: Schema.optional(Schema.Struct({
    provider: Schema.String, workers: Schema.Array(Schema.Struct({ hostFrames: Schema.Int, encoded: Schema.Int })),
  })) }),
})));
const variants = [
  { name: "ffmpeg-x264", flags: ["--renderer", "ffmpeg", "--raster", "native", "--encoder", "x264", "--crf", "14"] },
  { name: "ffmpeg-vaapi", flags: ["--renderer", "ffmpeg", "--raster", "gpu", "--encoder", "vaapi-h264", "--qp", "12"] },
  { name: "native-amd", flags: ["--renderer", "amd", "--qp", "12"] },
  { name: "native-cpu", flags: ["--renderer", "cpu", "--crf", "14"] },
];
const benchmark = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const [out, count, repeats, ...studios] = process.argv.slice(2);
  const frames = Number(count), runs = Number(repeats);
  if (!out || !studios.length || !Number.isInteger(frames) || frames < 1 || !Number.isInteger(runs) || runs < 1)
    return yield* Effect.fail(new Error("Expected fresh output directory, frames, runs and studio paths"));
  yield* fs.makeDirectory(out);
  const rows = [];
  const run = Effect.fn("benchmark.render")(function* (name: string, flags: string[], film: string, movie: string) {
    const start = performance.now();
    const p = yield* spawner.spawn(ChildProcess.make(process.execPath, ["node_modules/.bin/tongue", "--json", "render",
      film, "--to", String(frames), "--workers", "1", "--out", movie, ...flags]));
    const [stdout, stderr, status] = yield* Effect.all([p.stdout.pipe(Stream.decodeText(), Stream.mkString),
      p.stderr.pipe(Stream.decodeText(), Stream.mkString), p.exitCode], { concurrency: 3 });
    const wall = (performance.now() - start) / 1000;
    if (status) return yield* Effect.fail(new Error(name + " " + stderr.slice(-1300)));
    const data = yield* parse(stdout);
    const device = data.profile.device;
    const gpu = name === "native-amd";
    if (data.frames !== frames || data.width !== 1920 || data.height !== 1080 || data.workers !== 1 ||
        (name.startsWith("native") !== Boolean(device)) || (gpu && device?.provider !== "amd-linux-sdr30") ||
        (device && device.workers.some(w => w.encoded !== frames || w.hostFrames !== (gpu ? 0 : frames))))
      return yield* Effect.fail(new Error("Invalid sample " + stdout));
    return { wall, seconds: data.seconds, encoder: data.encoder, raster: data.raster };
  }, Effect.scoped);
  // Separate imports protect the warm cache from other providers' asset revisions.
  for (const studio of studios) {
    const cases = [];
    for (const variant of variants) {
      const dir = join(out, basename(studio) + "-" + variant.name);
      yield* fs.copy(studio, dir);
      cases.push({ ...variant, film: join(dir, "film.tsx"), movie: dir + ".mp4" });
    }
    for (let i = 0; i <= runs; i++) {
      for (const entry of (i % 2 ? [...cases].reverse() : cases)) {
        const measurement = yield* run(entry.name, entry.flags, entry.film, entry.movie);
        const row = { studio: basename(studio), variant: entry.name, frames, run: i, ...measurement };
        rows.push(row);
        yield* Console.log(JSON.stringify(row));
        yield* fs.writeFileString(join(out, "measurements.json"), JSON.stringify(rows, null, 2));
      }
    }
  }
});
await Effect.runPromise(benchmark.pipe(Effect.provide(BunServices.layer)));
