// Decode the native preview of each source at its poster time and compare sampled luminance or opacity.
import { decodeQoi } from "../../../packages/engine/src/assets/codecs/qoi.ts";
import { execFileSync } from "node:child_process";
import { readFileSync as read, writeFileSync as write, lstatSync } from "node:fs";
import { dirname } from "node:path";
import assert from "node:assert/strict";
const root = ".lab/" + (process.argv[2] || "suite") + "/cache/";
const files = [
  ...new Bun.Glob("prepared/*/files/video/asset/info.json").scanSync({ cwd: root }),
  ...new Bun.Glob("projects/*/assets/video/*/info.json").scanSync({ cwd: root }),
]
  .map((x) => root + x)
  .filter((x) => !lstatSync(x).isSymbolicLink())
  .sort();
assert.equal(files.length, 12);
const checks = [];
for (const file of files) {
  const dir = dirname(file),
    { width, height, duration, proxy } = JSON.parse(read(file));
  const src = decodeQoi(read(dir + "/poster.qoi"));
  assert(src.width === width && src.height === height);
  const alpha = proxy.alphaLayout === "below",
    w = proxy.width,
    h = proxy.height / (alpha ? 2 : 1);
  const tick = Math.round(15 * duration);
  const index = proxy.segments.findIndex((s) => s.first <= tick && tick < s.first + s.frames);
  assert(index >= 0);
  const video = dir + "/proxy/" + String(index).padStart(5, "0") + ".mp4";
  const decoded = execFileSync(
    ".deps/prepare",
    ["poster", video, String(w), String(proxy.height), "0", String(tick - proxy.segments[index].first)],
    { maxBuffer: 16777216 },
  );
  assert.equal(decoded.length, w * proxy.height * 4);
  const luminance = (bytes, i) => (54 * bytes[i] + 183 * bytes[i + 1] + 19 * bytes[i + 2]) / 256;
  let total = 0,
    low = 255,
    high = 0,
    count = 0;
  for (let y = 0; y < h; y += 2)
    for (let x = 0; x < w; x += 2) {
      const j = 4 * (Math.floor(((y + 0.5) * height) / h) * width + Math.floor(((x + 0.5) * width) / w));
      const i = 4 * ((y + (alpha ? h : 0)) * w + x);
      const a = alpha ? src.data[j + 3] : luminance(src.data, j);
      const b = luminance(decoded, i);
      total += Math.abs(a - b);
      low = Math.min(b, low);
      high = Math.max(b, high);
      count++;
    }
  const result = { alpha, width, height, w, h, tick, low, high, meanError: total / count };
  console.log(
    alpha ? "mask" : "luma",
    width,
    height,
    low.toFixed(1),
    high.toFixed(1),
    result.meanError.toFixed(3),
  );
  assert(high > low && result.meanError < 12);
  checks.push(result);
}
assert.equal(checks.filter((c) => c.alpha).length, 5);
if (!process.argv[2]) write("phase78/results/proxies.json", JSON.stringify(checks, null, 2) + "\n");
