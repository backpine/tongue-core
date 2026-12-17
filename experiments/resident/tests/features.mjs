// Independent timeline oracle. The top row of the generated picture encodes
// the original 30 Hz tick. A hold, the wrong seek, or a gap at a join is visible.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { frames, fps, picture, W, H } from "./pattern.mjs";
process.chdir(import.meta.dir + "/..");
mkdirSync(".lab", { recursive: true });
const root = mkdtempSync(process.cwd() + "/.lab/markers-");
const input = Buffer.concat(Array.from({ length: frames }, (_, i) => picture(i)));
const report = [];
for (const [name, vfr, reverse, size, workers, codec, start, end] of [
  ["resize", false, false, 320, 1, "h264", 0, 96],
  ["reverse", false, true, 640, 1, "h264", 0, 96],
  ["sparse", true, false, 640, 1, "h264", 0, 96],
  ["seek", true, false, 426, 4, "h264", 7, 94],
  ["combined", true, true, 320, 3, "hevc", 1, 93],
  ["hevc", false, false, 640, 4, "hevc", 0, 96],
  ["single", true, false, 320, 4, "h264", 91, 92],
]) {
  const dir = join(root, name);
  mkdirSync(dir);
  const keep = (t) => !vfr || t >= 90 || t % 5 !== 4;
  const vf = "scale=640:384:flags=neighbor" + (vfr ? ",select='not(lt(n,90)*eq(mod(n,5),4))'" : "");
  execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-s",
      W + "x" + H,
      "-pix_fmt",
      "yuv420p",
      "-r",
      String(fps),
      "-i",
      "pipe:0",
      "-vf",
      vf,
      "-fps_mode",
      "vfr",
      "-c:v",
      "libx264",
      "-g",
      "15",
      "-bf",
      "2",
      "-qp",
      "10",
      "-color_range",
      "tv",
      "-colorspace",
      "bt709",
      "-color_trc",
      "bt709",
      "-color_primaries",
      "bt709",
      join(dir, "clock.mp4"),
    ],
    { input },
  );
  const film = join(dir, "film.tsx");
  writeFileSync(join(dir, "package.json"), '{"type":"module","private":true}');
  writeFileSync(
    film,
    `import { Film, Track, Clip, video } from "@tongue-core/film";
const original = video("clock.mp4",{name:"counter",maxSize:${size}});
export default <Film width={320} height={192} fps={30}><Track id="main"><Clip video={original} in={0} out={3.2} reverse={${reverse}} /></Track></Film>;`,
  );
  const out = join(root, name + ".mp4");
  const result = JSON.parse(
    execFileSync(
      "bun",
      [
        "cli/src/bin.ts",
        "render",
        film,
        "--resident",
        "--json",
        "--from",
        String(start),
        "--to",
        String(end),
        "--workers",
        String(workers),
        "--encoder",
        "vaapi-" + codec,
        "--out",
        out,
      ],
      { encoding: "utf8" },
    ),
  );
  const count = end - start;
  assert.equal(result.frames, count);
  assert.equal(result.workers, Math.min(workers, count));
  assert.equal(result.profile.pieces, result.workers);
  const probe = JSON.parse(
    execFileSync(
      "ffprobe",
      [
        "-v",
        "error",
        "-select_streams",
        "v",
        "-show_entries",
        "stream=codec_name,width,height,has_b_frames:packet=pts_time,dts_time",
        "-of",
        "json",
        out,
      ],
      { encoding: "utf8" },
    ),
  );
  const stream = probe.streams[0];
  assert.deepEqual([stream.codec_name, stream.width, stream.height, stream.has_b_frames], [codec, W, H, 0]);
  assert.equal(probe.packets.length, count);
  const raw = execFileSync(
    "ffmpeg",
    [
      "-v",
      "error",
      "-xerror",
      "-i",
      out,
      "-map",
      "0:v",
      "-fps_mode",
      "passthrough",
      "-pix_fmt",
      "gray",
      "-f",
      "rawvideo",
      "-",
    ],
    { maxBuffer: W * H * frames + 1024 },
  );
  assert.equal(raw.length, W * H * count);
  for (let i = 0; i < count; i++) {
    const packet = probe.packets[i];
    assert.equal(packet.pts_time, packet.dts_time);
    assert(Math.abs(packet.pts_time - i / fps) <= 0.000001);
    const tick = start + i;
    // Tongue's reverse timeline includes the out point, clamped to the last tick.
    let expected = reverse ? Math.min(frames - 1, frames - tick) : tick;
    while (!keep(expected)) expected--;
    let actual = 0;
    for (let bit = 0; bit < 8; bit++) if (raw[i * W * H + 16 * W + 20 + bit * 40] > 128) actual += 2 ** bit;
    assert.equal(actual, expected, name + " frame " + i);
  }
  const counters = result.profile.surfaces;
  if (name === "reverse") assert(counters.cacheHits >= 90 && counters.decoded < 200);
  if (name === "sparse") assert.equal(counters.holds, 18);
  if (size < 640) assert.equal(counters.resized, counters.imports);
  report.push({ name, count, codec, workers: result.workers, ...counters });
  console.log(name, count, "frame IDs and timestamps passed");
}
writeFileSync(join(root, "markers.json"), JSON.stringify(report, null, 2) + "\n");
console.log(root);
