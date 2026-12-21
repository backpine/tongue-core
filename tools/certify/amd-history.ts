// Integration measurements against the historical CPU run. The pinned, reviewed
// short suite is the quality gate. These longer inputs are independent regressions.
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { runTool, runToolBytes } from "../../packages/sdk/src/tools.ts";
import { readBundle, SuiteError } from "./bundle.ts";
import { nativeEvidence } from "./native-evidence.ts";
import { inspect } from "./check.ts";
import { readRun } from "./reference.ts";
import { checkSound } from "./validation.ts";

const check = Effect.gen(function* () {
  const [bundle, digest, cpu, dir, backend] = process.argv.slice(2);
  if (!bundle || !digest || !cpu || !dir) return yield* new SuiteError({ message: "Expected bundle digest CPU_RUN AMD_RUN" });
  const fs = yield* FileSystem.FileSystem;
  const { cases } = yield* readBundle(bundle, digest);
  const baseline = yield* readRun(cpu, digest, cases);
  const run = yield* readRun(dir, digest, cases);
  if (baseline.results.some(r => r.raster !== "native" || !r.encoder.startsWith("x264")) || cases.length !== 51)
    return yield* new SuiteError({ message: "Expected the 51 original CPU masters" });
  const device = yield* nativeEvidence(dir, run, backend === "cpu" ? "cpu" : "amd");
  const rows = yield* Effect.forEach(cases, Effect.fnUntraced(function* (studio) {
    const { id, frames } = studio;
    const file = join(dir, id + ".mp4");
    const source = join(cpu, id + ".mp4");
    const codec = ["fold", "lens", "hevc"].includes(id) ? "hevc" : "h264";
    const issues = yield* inspect(studio, file, codec);
    const { stdout } = yield* runTool("ffmpeg", ["-nostdin", "-v", "error", "-xerror", "-threads", "3", "-i", file,
      "-threads", "3", "-i", source, "-filter_complex_threads", "2", "-filter_complex", "[0:v][1:v]psnr=stats_file=-[v]",
      "-map", "[v]", "-an", "-f", "null", "-"]);
    const psnr = Array.from(stdout.matchAll(/psnr_avg:([\d.]+|inf)/g), m => m[1] === "inf" ? Infinity : Number(m[1]));
    const worst = Math.min(...psnr);
    if (psnr.length !== frames || !(worst >= 40)) issues.push("frame comparison");
    const pcm = (movie: string) => runToolBytes("ffmpeg", ["-v", "error", "-xerror", "-i", movie, "-vn", "-f", "s16le", "-"]);
    const a = yield* pcm(source);
    const b = yield* pcm(file);
    const length = frames * 1600 * 4;
    if ([a, b].some(bytes => bytes.length < length || bytes.length >= length + 4096))
      return yield* new SuiteError({ message: "Incorrect PCM duration for " + id });
    const sound = checkSound(a.subarray(0, length), b.subarray(0, length));
    const row = { id, frames, codec, issues, worst, frame: psnr.indexOf(worst), sound };
    console.log(id, frames, codec, worst, sound.rms, issues);
    return row;
  }), { concurrency: 2 });
  yield* fs.writeFileString(join(dir, "integration.json"), JSON.stringify({ build: run.build, reference: baseline.build, digest, device, rows }, null, 2));
  if (rows.some(r => r.issues.length)) return yield* new SuiteError({ message: "See integration.json for failures" });
  console.log(rows.length, "integration checks passed", device);
});
await Effect.runPromise(check.pipe(Effect.provide(TongueServices.layer)));
