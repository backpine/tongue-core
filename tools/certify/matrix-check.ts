// Independent decoder, outside both native sandboxes. Compare the two delivery
// codecs frame by frame, then check matching trims against the lossless capture.
import { join } from "node:path";
import { Effect, FileSystem, Schema } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { readBundle, sha, SuiteError } from "./bundle.ts";
import { variants } from "./matrix.ts";
import { decodeMovie } from "./reference.ts";
import reference from "./reference.json";

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
  digest: Schema.String, backend: Schema.String,
  results: Schema.Array(Schema.Struct({ name: Schema.String, sha256: Schema.String, frames: Schema.Int })),
})));

function minimumPsnr(a: Uint8Array, b: Uint8Array, frames: number) {
  const stride = a.length / frames;
  let worst = 0;
  for (let frame = 0; frame < frames; frame++) {
    let error = 0;
    for (let i = frame * stride; i < (frame + 1) * stride; i++) error += ((a[i] ?? 0) - (b[i] ?? 0)) ** 2;
    worst = Math.max(worst, error / stride);
  }
  return worst === 0 ? Infinity : 10 * Math.log10(255 ** 2 / worst);
}

const check = Effect.gen(function* () {
  const [root, pin, amd, cpu, output] = process.argv.slice(2);
  if (!root || !pin || !amd || !cpu || !output)
    return yield* new SuiteError({ message: "Expected BUNDLE CAPTURE AMD_MATRIX CPU_MATRIX REPORT" });
  const fs = yield* FileSystem.FileSystem;
  const bundle = yield* readBundle(root, reference.digest);
  const expected = new Map(Object.entries(reference.hashes));
  const read = Effect.fn("matrix.read")(function* (dir: string, backend: string) {
    const report = yield* decode(yield* fs.readFileString(join(dir, "results.json")));
    const rows = new Map(report.results.map(row => [row.name, row]));
    if (report.digest !== reference.digest || report.backend !== backend || rows.size !== 750 || report.results.length !== rows.size)
      return yield* new SuiteError({ message: "Unexpected report in " + dir });
    return rows;
  });
  const gpuRows = yield* read(amd, "amd");
  const cpuRows = yield* read(cpu, "cpu");
  const results = yield* Effect.forEach(bundle.cases, (studio, index) => Effect.gen(function* () {
    const raw = yield* fs.readFile(join(pin, studio.id + ".i420"));
    if (sha(raw) !== expected.get(studio.id)?.video) return yield* new SuiteError({ message: "Stale reference " + studio.id });
    const options = variants(studio, index, false).filter((_, i) => i * bundle.cases.length + index < 750);
    return yield* Effect.forEach(options, (request, i) => Effect.gen(function* () {
      const name = studio.id + "-" + i;
      const scale = request.scale ?? 1, from = request.from ?? 0, frames = (request.to ?? 0) - from;
      const test = { ...studio, frames, width: Math.round(studio.width * scale), height: Math.round(studio.height * scale) };
      const movie = Effect.fn("matrix.decode")(function* (dir: string, rows: typeof cpuRows) {
        const file = join(dir, name + ".mp4");
        const row = rows.get(name);
        if (row?.frames !== frames || row.sha256 !== sha(yield* fs.readFile(file)))
          return yield* new SuiteError({ message: "Changed or missing movie " + file });
        return yield* decodeMovie(file, test);
      });
      const a = yield* movie(amd, gpuRows);
      const b = yield* movie(cpu, cpuRows);
      const psnr = minimumPsnr(a.yuv, b.yuv, frames);
      const pcm = Buffer.from(a.pcm).equals(b.pcm);
      const start = from * studio.width * studio.height * 3 / 2;
      const original = raw.subarray(start, start + a.yuv.length);
      const referencePsnr = scale === 1 ? Math.min(minimumPsnr(original, a.yuv, frames), minimumPsnr(original, b.yuv, frames)) : undefined;
      return { name, frames, psnr, pcm, referencePsnr, ok: pcm && psnr >= 40 && (referencePsnr ?? Infinity) >= 40 };
    }));
  }), { concurrency: 4 });
  const pairs = results.flat();
  const errors = pairs.filter(r => !r.ok);
  yield* fs.writeFileString(output, JSON.stringify(pairs, null, 2));
  console.log(pairs.length, "pairs,", errors.length, "failed, minimum PSNR", Math.min(...pairs.map(r => r.psnr)));
  if (errors.length || pairs.length !== 750)
    return yield* new SuiteError({ message: "Incomplete or divergent matrix. See " + output });
});
await Effect.runPromise(check.pipe(Effect.provide(TongueServices.layer)));
