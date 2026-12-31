// Host-side conformance test. Only the verifier uses FFmpeg. Run the same
// scenarios against source or the local, independently packaged CLI.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { EncodeLimit, type Codec } from "../../packages/renderer/src/video/protocol.ts";
import { minimumSize } from "../../packages/renderer/src/gpu/output.ts";
import { Device, validRoute } from "./result.ts";
import { backends, codecs, packageName } from "../../packages/renderer/src/backends/definitions.ts";
import { Schema } from "effect";
import { outputCases } from "../../packages/renderer/test/output-cases.ts";

const apple = process.env["TONGUE_TEST_APPLE"] === "1";
const nvidia = process.env["TONGUE_TEST_NVIDIA"] === "1";
const backend = nvidia ? "nvidia" : apple ? "apple" : "amd";
const definition = backends[backend];
const cli = resolve(process.argv[2] ?? "packages/cli/src/bin.ts");
mkdirSync(".bench", { recursive: true });
const root = mkdtempSync(resolve(".bench/output-"));
console.log("Native output checks in " + root);
const report = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  raster: Schema.String, frames: Schema.Int, width: Schema.Int, height: Schema.Int,
  profile: Schema.Struct({ device: Device }),
})));
const cases: Array<{ name: string; frames: number; device: typeof Device.Type }> = [];
function run(args: string[], cwd?: string) {
  const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env,
    TONGUE_FFMPEG: "/unavailable/ffmpeg", TONGUE_FFPROBE: "/unavailable/ffprobe" } });
  assert.equal(result.exitCode, 0, args.join(" ") + "\n" + result.stderr + "\n" + result.stdout);
  return result.stdout;
}
const probe = (path: string, stream: string, keys: string) =>
  run(["ffprobe", "-v", "error", "-select_streams", stream, "-show_entries", "stream=" + keys, "-of", "csv=p=0", path]).toString().trim();

const diagnosis = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  backends: Schema.Struct({ limits: Schema.Struct({ h264: EncodeLimit, hevc: Schema.optional(EncodeLimit), vp9: Schema.optional(EncodeLimit) }) }),
})));
const { limits } = diagnosis(run([process.execPath, cli, "doctor", "--renderer", backend, "--json"]).toString()).backends;
for (const codec of codecs(definition)) assert(limits[codec], "Missing qualified limits for " + codec);

interface Case { width: number; height: number; fps: number }
function check({ width, height, fps }: Case, codec: Codec, frames: number,
  { input, second, scale = 1, standard = false }: { input?: string; second?: string; scale?: number; standard?: boolean } = {}) {
  const name = [width, height, fps, codec, standard ? "standard" : second ? "crossfade" : input ? "roundtrip" : "encode", scale].join("-");
  const dir = join(root, name);
  mkdirSync(dir);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
  const file = join(dir, "film.tsx");
  const out = join(dir, "movie.mp4");
  // Alternating luminance exposes dropped/repeated frames. Sample the far
  // corner so right/bottom padding and wrong crop offsets fail too.
  if (input) copyFileSync(join(root, input, "movie.mp4"), join(dir, "source.mp4"));
  if (second) copyFileSync(join(root, second, "movie.mp4"), join(dir, "second.mp4"));
  // The second clip starts at frame 4. Fade from a frozen black frame
  // across the worker boundary at frame 6.
  const clip = second ? '<Clip video={source} in={0} freeze duration={4}/><Transition.Fade frames={4} ease="linear"/><Clip video={other} in={0} out={8/30}/>'
    : input ? '<Clip video={source} in={0} out={' + frames + '/' + fps + '}/>' : '<Clip scene={s} props={{}}/>';
  writeFileSync(file, [
    'import { Film, Track, Clip, Fill, Stage, scene, video, now, Transition } from "@tongue-core/film";',
    second ? 'const other=video("second.mp4", {maxSize:4096});' : '',
    input ? 'const source=video("source.mp4", {maxSize:4096});' : '',
    'const s=scene({name:"pulses",duration:' + frames + ',render:()=> <Stage><Fill color={now().frame%2?"#ffffff":"#000000"}/></Stage>});',
    'export default <Film width={' + width / scale + '} height={' + height / scale + '} fps={' + fps + '}><Track id="test">' + clip + '</Track></Film>;',
  ].join("\n"));
  const workers = Math.min(definition.maxWorkers, frames > 10 ? 2 : 1);
  const encoder = definition.encoders[codec];
  assert(encoder, "Undeclared codec " + codec);
  const flags = codec === "h264" ? ["--renderer", nvidia ? backend : "auto"] : ["--renderer", backend, "--encoder", encoder];
  if (standard) flags.push("--apple-h264-quality", "standard");
  const instrument = (width === 1002 && !!input) || frames <= 4;
  if (instrument) flags.push("--hardware-decode", "--gpu-timing");
  const json = run([process.execPath, cli, "render", file, "--json", "--scale", String(scale), "--workers", String(workers), "--out", out, ...flags], dir);
  writeFileSync(join(dir, "result.json"), json);
  const result = report(json.toString());
  const device = result.profile.device;
  assert.deepEqual([result.width, result.height, result.frames], [width, height, frames]);
  assert.equal(result.raster, "gpu");
  if (instrument) for (const worker of device.workers) {
    assert.equal(worker.softwareVideoFrames, 0);
    assert.deepEqual(worker.videoUploads, []);
    assert(worker.timing);
    if (!apple) assert(worker.timing.wait !== null && worker.timing.submit !== null && worker.timing.drain !== null);
  }
  assert(validRoute(backend, device, frames, workers));
  cases.push({ name, frames, device });
  assert.equal(device.fallbackReason, undefined);
  assert.equal(device.workers.length, workers);
  assert.equal(device.workers.reduce((sum, w) => sum + w.encoded, 0), frames);
  assert(device.workers.every(w => !w.hostFrames && !w.retainedSurfaces && (!input || w.decoded > 0)));
  if (second) assert(device.workers.every(w => w.starts >= 2), "both workers should decode the overlap");
  if (input && frames > 4 * fps) {
    const proxy = join(dir, ".tongue/assets/video/source/proxy");
    assert.equal(probe(join(proxy, "00000.mp4"), "v:0", "r_frame_rate,nb_frames"), fps + "/1," + 4 * fps);
    assert.equal(probe(join(proxy, "00001.mp4"), "v:0", "r_frame_rate,nb_frames"), fps + "/1," + (frames - 4 * fps));
  }
  assert.equal(probe(out, "v:0", "codec_name,width,height,r_frame_rate,nb_frames"), [codec, width, height, fps + "/1", frames].join(","));
  assert.equal(probe(out, "a:0", "sample_rate,duration_ts"), "48000," + frames * 48000 / fps);
  if (width * height >= 3840 * 2160) {
    const level = codec === "h264" ? (fps === 60 ? 52 : 51) : (fps === 60 ? 153 : 150);
    const actual = Number(probe(out, "v:0", "level"));
    // On newer macOS, the original Quality 1.0 path can signal High 4:4:4
    // Predictive at level 6.0. Keep Standard on the usual High profile levels.
    if (apple && codec === "h264" && !standard && actual === 60)
      assert.equal(probe(out, "v:0", "profile"), "High 4:4:4 Predictive");
    else if (apple && fps !== 60) assert((codec === "h264" ? [51, 52] : [150, 153]).includes(actual), "Unexpected 4K level " + actual);
    else assert.equal(actual, level);
  }
  const samples = run(["ffmpeg", "-v", "error", "-xerror", "-i", out, "-an", "-vf", "crop=2:2:iw-2:ih-2",
    "-fps_mode", "passthrough", "-pix_fmt", "yuv420p", "-f", "rawvideo", "-"]);
  assert.equal(samples.length, frames * 6);
  for (let i = 0; i < frames; i++) {
    const y = samples.readUInt8(i * 6);
    const opacity = second ? Math.max(0, Math.min(1, (i - 4) / 4)) : 1;
    const expected = 16 + 219 * (i % 2) * opacity;
    assert(Math.abs(y - expected) < 12, name + " frame " + i + " corner Y=" + y + ", expected " + expected);
  }
  console.log("ok", name);
  return name;
}
function checkNvidiaOverlay() {
  const dir = join(root, "overlay");
  mkdirSync(dir);
  const source = join(dir, "input.mp4");
  const out = join(dir, "output.mp4");
  // Force reordering. The right half carries a moving pattern. A small
  // white overlay on the left proves the compositor drew over the clip.
  run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "testsrc2=size=320x180:rate=30:duration=1",
    "-c:v", "libx264", "-crf", "12", "-bf", "3", "-x264-params", "b-adapt=0", source]);
  assert(Number(probe(source, "v:0", "has_b_frames")) > 0);
  copyFileSync(join(import.meta.dir, "assets/ticks.flac"), join(dir, "ticks.flac"));
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
  writeFileSync(join(dir, "film.tsx"), `
import { Film, Track, Clip, Stage, scene, video, audio } from "@tongue-core/film";
const badge = scene({ name: "badge", duration: 30, render: () =>
  <Stage><div style={{ position: "absolute", left: 0, top: 0, width: 48, height: 48, background: "#ffffff" }}/></Stage> });
export default <Film width={320} height={180} fps={30}>
  <Track id="footage"><Clip video={video("input.mp4")} in={0} out={1}/></Track>
  <Track id="badge"><Clip scene={badge} props={{}}/></Track>
  <Track id="sound"><Clip audio={audio("ticks.flac")}/></Track>
</Film>;`);
  const json = run([process.execPath, cli, "render", "film.tsx", "--renderer", "nvidia", "--workers", "1", "--out", out, "--json"], dir);
  writeFileSync(join(dir, "result.json"), json);
  const device = report(json.toString()).profile.device;
  assert.equal(device.backendPackage.name, packageName("nvidia"));
  assert.equal(device.fallbackReason, undefined);
  const worker = device.workers[0];
  assert(worker && worker.decoded >= 30 && worker.encoded === 30 && !worker.hostFrames && !worker.retainedSurfaces);
  assert.equal(probe(out, "a:0", "sample_rate,duration_ts"), "48000,48000");
  const luma = (path: string) => run(["ffmpeg", "-v", "error", "-xerror", "-i", path, "-an", "-vf",
    "extractplanes=y", "-fps_mode", "passthrough", "-f", "rawvideo", "-"]);
  const input = luma(source);
  const output = luma(out);
  assert.equal(output.length, 320 * 180 * 30);
  assert.equal(input.length, output.length);
  for (let frame = 0; frame < 30; frame++) {
    const offset = frame * 320 * 180;
    assert(Math.abs(output.readUInt8(offset + 16 * 320 + 16) - 235) < 4);
    let delta = 0;
    for (let y = 0; y < 180; y++) for (let x = 160; x < 320; x++) {
      const at = offset + y * 320 + x;
      delta += Math.abs(output.readUInt8(at) - input.readUInt8(at));
    }
    assert(delta / (160 * 180) < 3, "Reordered input mismatch at " + frame);
  }
  console.log("ok 320-180-30-h264-overlay");
}

// The RTX 5080 switches to NVDEC at 128x128. Render in reverse to
// exercise keyframe resets, then check both coverage and presentation order.
function checkNvidiaVp9(size: number) {
  const dir = join(root, "vp9-" + size);
  mkdirSync(dir);
  const out = join(dir, "output.mp4");
  run(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
    "color=white:s=" + size + "x" + size + ":r=30:d=0.23,format=yuva420p,geq=lum=235:cb=128:cr=128:a='if(lt(X,W/2),N*40,0)'",
    "-c:v", "libvpx-vp9", "-auto-alt-ref", "0", "-lossless", "1", join(dir, "alpha.webm")]);
  writeFileSync(join(dir, "package.json"), JSON.stringify({ private: true, type: "module" }));
  writeFileSync(join(dir, "film.tsx"), `
import { Film, Track, Clip, video } from "@tongue-core/film";
export default <Film width={256} height={256} fps={30} background="#000000">
  <Track id="alpha"><Clip video={video("alpha.webm")} in={0} out={0.2} reverse/></Track>
</Film>;`);
  const json = run([process.execPath, cli, "render", "film.tsx", "--renderer", "nvidia", "--workers", "1", "--out", out, "--json"], dir);
  writeFileSync(join(dir, "result.json"), json);
  const result = report(json.toString());
  const worker = result.profile.device.workers[0];
  assert.equal(result.raster, "gpu");
  assert.equal(result.profile.device.fallbackReason, undefined);
  assert(worker && worker.encoded === 6 && !worker.hostFrames && !worker.retainedSurfaces);
  const small = size < (limits.vp9?.minWidth ?? 128) || size < (limits.vp9?.minHeight ?? 128);
  assert.equal(worker.cpuVp9Frames, small ? 6 : 0);
  assert.equal(worker.videoUploads?.[0]?.frames ?? 0, worker.cpuVp9Frames);
  if (small) {
    assert(worker.softwareVideoFrames && worker.softwareVideoFrames >= 6);
    const strict = Bun.spawnSync([process.execPath, cli, "render", "film.tsx", "--renderer", "nvidia", "--hardware-decode",
      "--out", out, "--json"], { cwd: dir });
    assert.notEqual(strict.exitCode, 0);
    assert.match(strict.stdout.toString() + strict.stderr.toString(), /Hardware VP9 decode/);
  }
  const pixels = run(["ffmpeg", "-v", "error", "-xerror", "-i", out, "-an", "-vf", "extractplanes=y", "-f", "rawvideo", "-"]);
  assert.equal(pixels.length, 6 * 256 * 256);
  for (let frame = 0; frame < 6; frame++) {
    const row = (frame * 256 + 128) * 256;
    assert(Math.abs(pixels.readUInt8(row + 64) - (16 + (6 - frame) * 40 * 219 / 255)) < 4, "Incorrect VP9 opacity at " + frame);
    assert(Math.abs(pixels.readUInt8(row + 192) - 16) < 4, "Lost VP9 transparency at " + frame);
  }
  console.log("ok vp9-alpha-reverse-" + size);
}

if (backend === "amd") {
  // Finish with only a pending picture, with submitted and pending
  // pictures, and just after the three-slot queue wraps.
  for (const codec of codecs(definition)) {
    for (const frames of [1, 2, 4]) check({ width: 352 + frames * 2, height: 224, fps: 30 }, codec, frames);
  }
}
if (nvidia) {
  const boundary = 2 * Math.ceil(Math.max(limits.vp9?.minWidth ?? 128, limits.vp9?.minHeight ?? 128) / 2);
  for (const size of new Set([64, 128, boundary, boundary - 2])) if (size >= 2) checkNvidiaVp9(size);
  checkNvidiaOverlay();
  const spec = { width: 320, height: 180, fps: 30 };
  const source = check(spec, "h264", 10);
  check(spec, "h264", 10, { input: source });
  if (definition.encoders.hevc) check(spec, "hevc", 12, { input: source, second: source });
}
for (const spec of outputCases) {
  const pair = [];
  for (const codec of codecs(definition)) {
    const long = spec.fps === 60 && spec.width === 1920;
    const frames = long ? 246 : spec.width <= 1920 ? 16 : 8;
    const min = minimumSize(limits[codec]);
    const size = { ...spec, width: Math.max(spec.width, min.width), height: Math.max(spec.height, min.height) };
    const name = check(size, codec, frames);
    pair.push(name);
    if (long || spec.width === 128 || spec.height === 128 || spec.width === 1002 || spec.height === 3840 || (spec.width === 3840 && spec.fps === 30))
      check(size, codec, frames, { input: name });
  }
  if (apple && spec.width === 3840) check(spec, "h264", 12, { standard: true });
  if (spec.width === 3840 && spec.fps === 30) {
    const [input, second] = pair;
    assert(input);
    check(spec, "h264", 12, { input, second: second ?? input });
  }
}
check({ width: 3840, height: 2160, fps: 30 }, "h264", 14, { scale: 2 });

// Keep the run evidence separate from build.json. A change to the host or
// fixture suite can require a new run without requiring a binary rebuild.
const suite = createHash("sha256");
for (const path of [import.meta.path, "packages/renderer/test/output-cases.ts", "tools/certify/result.ts",
  "packages/renderer/src/backends/definitions.ts",
  "packages/renderer/fixtures/probe.mp4"]) suite.update(readFileSync(path));
const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
const evidence = { suite: "native-output/2", digest: suite.digest("hex"), revision: git("rev-parse", "HEAD"),
  dirty: Boolean(git("status", "--porcelain")), bun: Bun.version, requested: backend,
  limits, installation: process.argv[2] ? "installed" : "workspace", ffmpegPathsDisabled: true, cases };
writeFileSync(join(root, "evidence.json"), JSON.stringify(evidence, null, 2));
