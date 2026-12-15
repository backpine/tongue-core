// Known 8-bit coverage, independent of the comparison renderer. The first row
// encodes the frame number in color, the second encodes it only in opacity.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { join } from "node:path";
process.chdir(import.meta.dir + "/..");
mkdirSync(".lab", { recursive: true });
const root = mkdtempSync(process.cwd() + "/.lab/alpha-check-");
const W = 320,
  H = 192,
  n = W * H,
  frames = 96;
const levels = [0, 1, 16, 64, 128, 192, 235, 255];
const run = (bin, args, options = {}) => execFileSync(bin, args, { maxBuffer: 32 << 20, ...options });
const checks = [];
for (const [name, white, reverse, size, workers, start, end] of [
  ["black", false, false, 320, 1, 0, 96],
  ["white", true, false, 320, 2, 11, 94],
  ["reverse", false, true, 320, 1, 0, 96],
  ["resize", true, true, 160, 3, 4, 93],
]) {
  const dir = join(root, name);
  mkdirSync(dir);
  const input = Buffer.concat(
    Array.from({ length: frames }, (_, i) => {
      const buf = Buffer.alloc((n * 5) / 2, 128);
      for (let y = 0; y < H; y++) {
        for (let x = 0; x < W; x++) {
          const band = Math.floor(x / 40),
            bit = (i >> band) & 1;
          const p = y * W + x;
          buf[p] = y < 48 ? (bit ? 235 : 16) : white ? 16 : 235;
          buf[p + (n * 3) / 2] = y < 48 ? 255 : y < 96 ? bit * 255 : y < 144 ? levels[band] : (i * 7 + band * 31) % 256;
        }
      }
      return buf;
    }),
  );
  run(
    "ffmpeg",
    [
      "-v",
      "error",
      "-f",
      "rawvideo",
      "-pix_fmt",
      "yuva420p",
      "-s",
      "320x192",
      "-r",
      "30",
      "-i",
      "-",
      "-c:v",
      "libvpx-vp9",
      "-lossless",
      "1",
      "-g",
      "12",
      "-auto-alt-ref",
      "0",
      "-lag-in-frames",
      "0",
      "-threads",
      "3",
      join(dir, "test.webm"),
    ],
    { input },
  );
  const film = join(dir, "film.tsx");
  writeFileSync(join(dir, "package.json"), '{"type":"module","private":true}');
  writeFileSync(
    film,
    `import { Film, Clip, Track, video } from "@tongue-core/film";
const v = video("test.webm", {name:"matte", maxSize:${size}});
export default <Film width={320} height={192} fps={30} background="${white ? "#ffffff" : "#000000"}">
<Track id="picture"><Clip video={v} in={0} out={3.2} reverse={${reverse}} /></Track></Film>;`,
  );
  const out = join(dir, "out.mp4");
  const result = JSON.parse(
    run("bun", [
      "cli/src/bin.ts",
      "render",
      film,
      "--resident",
      "--encoder",
      "vaapi-h264",
      "--qp",
      "8",
      "--from",
      String(start),
      "--to",
      String(end),
      "--workers",
      String(workers),
      "--out",
      out,
      "--json",
    ]),
  );
  const count = end - start,
    stats = result.profile.surfaces;
  assert.equal(result.frames, count);
  assert.equal(result.workers, workers);
  assert.equal(stats.alphaImports, stats.imports);
  assert(stats.alphaImports >= count - 1 && stats.alphaDecoded === stats.decoded);
  if (size !== W) assert.equal(stats.resized, stats.imports);
  const pts = JSON.parse(
    run("ffprobe", ["-v", "error", "-select_streams", "v", "-show_entries", "packet=pts_time", "-of", "json", out]),
  ).packets;
  assert.equal(pts.length, count);
  const raw = run("ffmpeg", [
    "-v",
    "error",
    "-xerror",
    "-i",
    out,
    "-map",
    "0:v",
    "-vf",
    "extractplanes=y",
    "-f",
    "rawvideo",
    "-",
  ]);
  assert.equal(raw.length, n * count);
  let maxError = 0,
    samples = 0;
  for (let i = 0; i < count; i++) {
    assert(Math.abs(pts[i].pts_time - i / 30) < 0.000001);
    const tick = reverse ? Math.min(95, 96 - i - start) : i + start;
    for (let j = 0; j < 8; j++) {
      const bit = (tick >> j) & 1;
      const values = [bit * 255, bit * 255, levels[j], (tick * 7 + j * 31) % 256];
      for (const [row, value] of values.entries()) {
        const alpha = row && white ? 255 - value : value;
        const expected = 16 + (219 * alpha) / 255;
        let sum = 0;
        for (let y = 20; y < 28; y++) for (let x = 16; x < 24; x++) sum += raw[i * n + (row * 48 + y) * W + j * 40 + x];
        const error = Math.abs(sum / 64 - expected);
        assert(error < 4, `${name} frame ${i} row ${row} patch ${j} expected ${expected}, saw ${sum / 64}`);
        maxError = Math.max(error, maxError);
        samples++;
      }
    }
  }
  checks.push({ name, count, samples, maxError, workers, ...stats });
  console.log(name, count, samples, maxError);
}
writeFileSync(join(root, "markers.json"), JSON.stringify(checks, null, 2) + "\n");
console.log(root);
