// How far each YUV→RGB conversion is from BT.709 worked out exactly: ffmpeg's (`-pix_fmt rgba`, what
// renders used before frames stayed YUV) and the raster's 8.8 fixed point (packages/engine/src/media/
// yuv.ts, the same arithmetic as crates/raster). One frame of a video, chroma shared by each 2×2 block
// as both do. See docs/render-performance.md, phase C.
//   bun tools/render-bench/yuv-precision.ts <video> <width> <height> [seconds]

import { packedPlanes, yuvToRgba } from "../../packages/engine/src/index.ts";

const [video = "", w = "0", h = "0", at = "1"] = process.argv.slice(2);
const width = Number(w), height = Number(h);
if (!video || !(width > 0 && height > 0)) {
  console.error("usage: bun tools/render-bench/yuv-precision.ts <video> <width> <height> [seconds]");
  process.exit(64);
}

/** One frame through ffmpeg at the given size, in `format`. */
const frame = (format: "yuv420p" | "rgba"): Uint8Array =>
  Bun.spawnSync(["ffmpeg", "-v", "error", "-ss", at, "-i", video, "-frames:v", "1", "-an", "-vf", `scale=${width}:${height}:flags=bicubic`, "-f", "rawvideo", "-pix_fmt", format, "-"]).stdout;

const yuv = frame("yuv420p");
const cw = Math.ceil(width / 2), ch = Math.ceil(height / 2);

/** BT.709 limited range in floating point, rounded once. */
function exact(): Uint8Array {
  const kr = 0.2126, kb = 0.0722, kg = 1 - kr - kb, ky = 255 / 219, kc = 255 / 112;
  const out = new Uint8Array(width * height * 4);
  const put = (i: number, v: number) => { out[i] = Math.min(255, Math.max(0, Math.round(v))); };
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const c = (y >> 1) * cw + (x >> 1);
      const l = ky * ((yuv[y * width + x] ?? 16) - 16), d = (yuv[width * height + c] ?? 128) - 128, e = (yuv[width * height + cw * ch + c] ?? 128) - 128;
      const i = (y * width + x) * 4;
      put(i, l + kc * (1 - kr) * e);
      put(i + 1, l - kc * (1 - kb) * (kb / kg) * d - kc * (1 - kr) * (kr / kg) * e);
      put(i + 2, l + kc * (1 - kb) * d);
      out[i + 3] = 255;
    }
  }
  return out;
}

/** PSNR over RGB, the largest difference, and the share of values that differ at all. */
function compare(a: Uint8Array, b: Uint8Array): string {
  let squared = 0, most = 0, differ = 0;
  for (let i = 0; i < width * height * 4; i++) {
    if (i % 4 === 3) continue;
    const d = (a[i] ?? 0) - (b[i] ?? 0);
    squared += d * d;
    most = Math.max(most, Math.abs(d));
    if (d !== 0) differ++;
  }
  const values = width * height * 3;
  const psnr = squared === 0 ? Infinity : 10 * Math.log10((255 * 255) / (squared / values));
  return `${psnr.toFixed(1)} dB, at most ${most} levels off, ${((differ / values) * 100).toFixed(1)}% of values differ`;
}

const truth = exact();
const raster = yuvToRgba({ format: "I420", width, height, data: yuv, planes: packedPlanes("I420", width, height) });
console.log(`${video} at ${at} s, ${width} × ${height}, against BT.709 worked out exactly:`);
console.log(`  ffmpeg's rgba:        ${compare(frame("rgba"), truth)}`);
console.log(`  the raster's (8.8):   ${compare(raster, truth)}`);
