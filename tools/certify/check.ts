// Independent inspection happens in the verifier, never inside the candidate process.
import { Effect, FileSystem, Schema } from "effect";
import { join, relative, resolve } from "node:path";
import { TongueServices } from "@tongue-core/sdk";
import { runTool } from "../../packages/sdk/src/tools.ts";
import { SuiteError, readBundle, sha, type Studio } from "./bundle.ts";
import { decodeMovie, readRun } from "./reference.ts";
import { checkPicture, checkSound, checkTimeline, deliverySound } from "./validation.ts";
import { nativeEvidence } from "./native-evidence.ts";
import reference from "./reference.json";

const Probe = Schema.Struct({
  streams: Schema.Tuple([
    Schema.Struct({ codec_name: Schema.Literals(["h264","hevc"]), width: Schema.Int, height: Schema.Int, start_pts: Schema.Literal(0),
      color_space: Schema.Literal("bt709"), color_range: Schema.Literal("tv"), time_base: Schema.String, duration_ts: Schema.Int }),
    Schema.Struct({ codec_name: Schema.Literal("aac"), sample_rate: Schema.Literal("48000"), channels: Schema.Literal(2),
      start_pts: Schema.Literal(0), time_base: Schema.Literal("1/48000"), duration_ts: Schema.Int }),
  ]),
  frames: Schema.Array(Schema.Struct({ stream_index: Schema.Int, pts: Schema.Int, key_frame: Schema.Int, nb_samples: Schema.optional(Schema.Int) })),
});
export const inspect = Effect.fn("certify.inspect")(function* (c: Studio, file: string, codec = "h264") {
  const fields = "stream=codec_name,width,height,sample_rate,channels,time_base,duration_ts,color_space,color_range,start_pts:frame=stream_index,pts,key_frame,nb_samples";
  const probe = yield* runTool("ffprobe", ["-v", "error", "-show_entries", fields, "-of", "json", file]);
  const { streams: [v, a], frames } = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Probe))(probe.stdout);
  const video = frames.filter(f => f.stream_index === 0);
  const audio = frames.filter(f => f.stream_index === 1);
  const issues: string[] = [];
  if (v.codec_name !== codec) issues.push("unexpected video codec");
  const time = checkTimeline(c, video.map(f => f.pts), v.time_base);
  if (time) issues.push(time);
  if (v.width !== c.width || v.height !== c.height || video[0]?.key_frame !== 1) issues.push("dimensions or keyframe");
  // AudioToolbox primes 2112 samples. After the MP4 edit the first
  // decoded block has 960 samples. Check every subsequent PTS against it.
  let samples = 0;
  const discontinuous = audio.some((f, i) => {
    if (f.pts !== samples || !f.nb_samples || f.nb_samples > 1024 ||
        (i > 0 && i < audio.length - 1 && f.nb_samples !== 1024)) return true;
    samples += f.nb_samples;
    return false;
  });
  if (discontinuous || samples < a.duration_ts || samples >= a.duration_ts + 1024 || Math.abs(a.duration_ts - c.frames * 48000 / c.fps) > 24)
    issues.push("audio edit or timing");
  const [num, den] = v.time_base.split("/").map(Number);
  if (!num || !den || Math.abs(v.duration_ts * num * c.fps - den * c.frames) > num * c.fps / 2) issues.push("video duration");
  return issues;
});

function waveform(pcm: Uint8Array) {
  const data = new DataView(pcm.buffer, pcm.byteOffset, pcm.length);
  const bins = Array<number>(320).fill(0);
  for (let i = 0; i < pcm.length; i += 2) {
    const bin = Math.floor(i * bins.length / pcm.length);
    bins[bin] = Math.max(bins[bin] ?? 0, Math.abs(data.getInt16(i, true)));
  }
  return bins;
}

const quote = (s: string) => "'" + s.replaceAll("'", "'\\''") + "'";
const compare = Effect.fn("certify.compare")(function* (root: string, pin: string, source: string, dir: string, build: string, raster: string) {
  const fs = yield* FileSystem.FileSystem;
  const { digest } = reference;
  const { cases } = yield* readBundle(root, digest);
  const baseline = yield* readRun(source, digest, cases);
  const run = yield* readRun(dir, digest, cases);
  const apple = raster === "apple";
  const amd = raster === "amd";
  const cpu = raster === "cpu";
  const nvidia = raster === "nvidia";
  const device = amd || cpu || apple || nvidia ? yield* nativeEvidence(dir, run, raster) : undefined;
  const experimental = raster === "experiment";
  if (run.build !== build || !run.platform.trim() || !run.bun ||
      baseline.results.some(r => r.raster !== "native" || r.encoder !== "x264 veryfast crf 0") || run.results.some(r => r.raster !== (apple || amd || nvidia ? "gpu" : cpu ? "native" : raster) || r.encoder !== (nvidia ? "nvenc-h264 qp 12" : apple ? "videotoolbox-h264" : cpu ? "x264 veryfast crf 12" : experimental || amd ? "vaapi-h264 qp 12" : "x264 veryfast crf 0")))
    return yield* new SuiteError({ message: "Unexpected reference, candidate build, machine or backend" });
  const hashes = new Map(Object.entries(reference.hashes));
  const results = yield* Effect.forEach(cases, Effect.fnUntraced(function* (c) {
    const expected = hashes.get(c.id);
    const raw = yield* fs.readFile(join(pin, c.id + ".i420"));
    const audio = yield* fs.readFile(join(pin, c.id + ".pcm"));
    if (!expected || expected.video !== sha(raw) || expected.audio !== sha(audio))
      return yield* new SuiteError({ message: "Stale reference " + c.id });
    // A replay can come from a different commit. Verify its media against the originally
    // approved hashes too, so the embedded reference is exactly what was compared.
    const replay = yield* decodeMovie(join(source, c.id + ".mp4"), c, apple ? process.env["TONGUE_REFERENCE_CONTAINER"] : undefined);
    if (expected.video !== sha(replay.yuv) || expected.audio !== sha(replay.pcm))
      return yield* new SuiteError({ message: "Reference movie differs from the pinned bytes " + c.id });
    const file = join(dir, c.id + ".mp4");
    const rerun = apple ? ["bun", "tools/certify/apple.ts", resolve(root), resolve(dir + "-retry-" + c.id), build, c.id].map(quote).join(" ") : amd || cpu ? ["env", "CPU_ONLY=" + Number(cpu), "bash", "tools/certify/amd-env.sh", resolve(dir + "-retry-" + c.id), cpu ? "tools/certify/cpu.ts" : "tools/certify/amd.ts", relative(process.cwd(), root), digest, build, c.id].map(quote).join(" ") : experimental ? ["bash", "tools/certify/experiment.sh", resolve(root), resolve(dir + "-retry")].map(quote).join(" ") : ["bun", "tools/certify/run.ts", "run", resolve(root), digest, resolve(dir + "-retry-" + c.id), build, raster, c.id].map(quote).join(" ");
    const base = { ...c, rerun, seconds: run.results.find(r => r.id === c.id)?.seconds };
    const verify = Effect.gen(function* () {
      const issues = yield* inspect(c, file);
      const { yuv, pcm } = yield* decodeMovie(file, c);
      const picture = checkPicture(c, raw, yuv, raster);
      const sound = checkSound(audio, pcm);
      issues.push(...picture.errors);
      const problem = apple || amd || nvidia || cpu ? deliverySound(c.id, audio, pcm) : !experimental && sound.first !== null ? "audio" : undefined;
      if (problem) issues.push(problem);
      return { ...base, picture, sound, issues, waveform: [waveform(audio), waveform(pcm)] };
    });
    return yield* verify.pipe(Effect.catch(error => Effect.succeed({ ...base, issues: [String(error)] })));
  }));
  const report = { build, device, approvedBuild: reference.build, referenceBuild: baseline.build, raster, digest, bun: run.bun, platform: run.platform, source: relative(dir, source) || ".", results };
  const json = JSON.stringify(report, null, 2);
  yield* fs.writeFileString(join(dir, "checks.json"), json);
  const page = yield* fs.readFileString(join(import.meta.dir, "report.html"));
  const media = yield* Effect.forEach(cases, Effect.fnUntraced(function* ({ id }) {
    const clip = (path: string) => fs.readFile(join(path, id + ".mp4")).pipe(Effect.map(b => Buffer.from(b).toString("base64")));
    return { reference: yield* clip(source), candidate: yield* clip(dir), profile: yield* fs.readFileString(join(dir, id + ".json")) };
  }));
  const offline = JSON.stringify({ ...report, media }).replaceAll("<", "\\u003c");
  yield* fs.writeFileString(join(dir, "index.html"), page.replace("/*REPORT*/", () => offline));
  const bad = results.filter(r => r.issues.length);
  yield* Effect.log(results.length + " checked, " + bad.length + " failed. See " + join(dir, "index.html"));
  if (bad.length) return yield* new SuiteError({ message: bad.map(b => b.id + " " + b.issues.join(", ")).join("\n") });
});

if (import.meta.main) {
  const [root, pin, source, dir, build, raster] = process.argv.slice(2);
  if (!root || !pin || !source || !dir || !build || !["native", "gpu", "wasm", "experiment", "amd", "cpu", "apple", "nvidia"].includes(raster ?? "") || !raster)
    throw new Error("Expected BUNDLE PINNED_RAW REFERENCE_RUN CANDIDATE EXPECTED_BUILD EXPECTED_RASTER");
  await Effect.runPromise(compare(root, pin, source, dir, build, raster).pipe(Effect.provide(TongueServices.layer)));
}
