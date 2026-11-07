// The server rasters on the real demo film: frames drawn by the native raster must be byte-identical
// to the wasm raster's (the browser player's), across the film's hardest frames (video, photos,
// morphs, gradients, text). The GPU raster, when there is one, must stay within a few levels.
// Usage (after the demo's assets are imported, e.g. by `tongue check`):
//   bun tools/demo-parity.ts [frames…]
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FilmRenderer, loadAssets, Raster } from "@tongue-core/engine";
import { GpuRaster, gpuRasterAvailable } from "../packages/sdk/src/raster/gpu.ts";
import { NativeRaster, nativeRasterAvailable } from "../packages/sdk/src/raster/native.ts";
import { loadPlan } from "../packages/sdk/src/render/film-loader.ts";
import { frameWithVideo } from "../packages/sdk/src/render/frame.ts";
import { FfmpegVideoFrames } from "../packages/sdk/src/render/video-frames.ts";

const demo = join(import.meta.dir, "../apps/demo");
const assetsDir = join(demo, ".tongue/assets");
const asked = process.argv.slice(2).map(Number);
const frames = asked.length ? asked : [30, 99, 300, 560, 640, 700, 800, 1000, 1064];
const GPU_TOLERANCE = 12;

const plan = await loadPlan({ kind: "module", film: join(demo, "src/film.tsx") }, assetsDir);
const assets = await loadAssets(plan.assets, (path) => Bun.file(join(assetsDir, path)).bytes(), { audio: false });
const fifos = mkdtempSync(join(tmpdir(), "tongue-parity-"));
const video = new FfmpegVideoFrames(process.env["TONGUE_FFMPEG"] ?? "ffmpeg", fifos, (asset) => {
  const info = assets.videos.get(asset.name)?.info;
  return info ? { path: join(demo, asset.source), info } : null;
});
const wasm = await FilmRenderer.create(plan, assets, await Raster.create());
const native = nativeRasterAvailable() ? await FilmRenderer.create(plan, assets, await NativeRaster.create({ threads: 1 })) : null;
const gpu = gpuRasterAvailable() ? await FilmRenderer.create(plan, assets, await GpuRaster.create()) : null;
if (!native) console.log("  skip  no native raster here (bun run build:rasters)");

let failures = 0;
for (const frame of frames) {
  const drawn = await frameWithVideo(wasm, frame, 1, video);
  wasm.draw(drawn);
  const reference = wasm.rgba8().slice();
  if (native) {
    native.draw(drawn);
    const same = Bun.hash(native.rgba8()) === Bun.hash(reference);
    if (!same) failures++;
    console.log(`  ${same ? "ok  " : "FAIL"}  frame ${frame}: native ${same ? "byte-identical" : "differs"}`);
  }
  if (gpu) {
    gpu.draw(drawn);
    const pixels = gpu.rgba8();
    let worst = 0;
    for (let i = 0; i < reference.length; i++) worst = Math.max(worst, Math.abs((pixels[i] ?? 0) - (reference[i] ?? 0)));
    if (worst > GPU_TOLERANCE) failures++;
    console.log(`  ${worst <= GPU_TOLERANCE ? "ok  " : "FAIL"}  frame ${frame}: gpu within ${worst} level${worst === 1 ? "" : "s"}`);
  }
}
await video.close();
rmSync(fifos, { recursive: true, force: true });
process.exit(failures === 0 ? 0 : 1);
