// Host-side conformance test. Only the verifier uses FFmpeg. Run the same
// scenarios against source or the local, independently packaged CLI.
import assert from "node:assert/strict";
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { Schema } from "effect";
import { outputCases } from "../../packages/renderer/test/output-cases.ts";

const cli = resolve(process.argv[2] ?? "packages/cli/src/bin.ts");
mkdirSync(".bench", { recursive: true });
const root = mkdtempSync(resolve(".bench/output-"));
console.log("Native output checks in " + root);
const report = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Struct({
  raster: Schema.String, frames: Schema.Int, width: Schema.Int, height: Schema.Int,
  profile: Schema.Struct({ device: Schema.Struct({
    backendPackage: Schema.Struct({ name: Schema.String }), fallbackReason: Schema.optional(Schema.String),
    workers: Schema.Array(Schema.Struct({ encoded: Schema.Int, decoded: Schema.Int, starts: Schema.Int, hostFrames: Schema.Int, retainedSurfaces: Schema.Int })),
  }) }),
})));
function run(args: string[], cwd?: string) {
  const result = Bun.spawnSync(args, { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env,
    TONGUE_FFMPEG: "/unavailable/ffmpeg", TONGUE_FFPROBE: "/unavailable/ffprobe" } });
  assert.equal(result.exitCode, 0, args.join(" ") + "\n" + result.stderr + "\n" + result.stdout);
  return result.stdout;
}
const probe = (path: string, stream: string, keys: string) =>
  run(["ffprobe", "-v", "error", "-select_streams", stream, "-show_entries", "stream=" + keys, "-of", "csv=p=0", path]).toString().trim();

interface Case { width: number; height: number; fps: number }
function check({ width, height, fps }: Case, codec: string, frames: number,
  { input, second, scale = 1 }: { input?: string; second?: string; scale?: number } = {}) {
  const name = [width, height, fps, codec, second ? "crossfade" : input ? "roundtrip" : "encode", scale].join("-");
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
  const workers = frames > 10 ? 2 : 1;
  const flags = codec === "h264" ? ["--renderer", "auto"] : ["--renderer", "amd", "--encoder", "vaapi-hevc"];
  const json = run([process.execPath, cli, "render", file, "--json", "--scale", String(scale), "--workers", String(workers), "--out", out, ...flags], dir);
  writeFileSync(join(dir, "result.json"), json);
  const result = report(json.toString());
  const device = result.profile.device;
  assert.deepEqual([result.width, result.height, result.frames], [width, height, frames]);
  assert.equal(result.raster, "gpu");
  assert.equal(device.backendPackage.name, "@tongue-core/renderer-amd");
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
    if (second) assert(device.workers.every(w => w.starts >= 2), "both workers should decode the overlap");
  if (input && frames > 4 * fps) {
    const proxy = join(dir, ".tongue/assets/video/source/proxy");
    assert.equal(probe(join(proxy, "00000.mp4"), "v:0", "r_frame_rate,nb_frames"), fps + "/1," + 4 * fps);
    assert.equal(probe(join(proxy, "00001.mp4"), "v:0", "r_frame_rate,nb_frames"), fps + "/1," + (frames - 4 * fps));
  }
  assert.equal(probe(out, "v:0", "level"), String(level));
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
for (const spec of outputCases) {
  const pair = [];
  for (const codec of ["h264", "hevc"]) {
    const long = spec.fps === 60 && spec.width === 1920;
    const frames = long ? 246 : spec.width <= 1920 ? 16 : 8;
    const name = check(spec, codec, frames);
    pair.push(name);
    if (long || spec.width === 128 || spec.height === 128 || spec.width === 1002 || spec.height === 3840 || (spec.width === 3840 && spec.fps === 30))
      check(spec, codec, frames, { input: name });
  }
  if (spec.width === 3840 && spec.fps === 30) {
    const [input, second] = pair;
    assert(input && second);
    check(spec, "h264", 12, { input, second });
  }
}
check({ width: 3840, height: 2160, fps: 30 }, "h264", 14, { scale: 2 });
