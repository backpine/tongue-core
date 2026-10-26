// Dumps real frames of a film for the native bench binaries (src/bin/bench.rs, throughput.rs and
// bandcheck.rs): per frame a directory with list.bin, glyphs/<font>-<glyph>.bin and images/<id>.qoi.
// It records exactly what the film renderer hands its raster backend.
// Usage (repo root): bun crates/raster/bench/dump-frames.ts <film.tsx> <imported assets dir> <out dir> <scale> [frame…]
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { planFilm } from "@tongue-core/film";
import { encodeVerbs, FilmRenderer, loadAssets, type PathVerb, type RasterBackend } from "../../../packages/engine/src/index.ts";

const [filmPath, assetsDir, outDir = "crates/raster/bench/frames", scaleArg = "1", ...frameArgs] = process.argv.slice(2);
if (!filmPath || !assetsDir) {
  console.error("usage: bun crates/raster/bench/dump-frames.ts <film.tsx> <imported assets dir> [out dir] [scale] [frame…]");
  process.exit(64);
}
const scale = Number(scaleArg);

/** A backend that draws nothing and remembers everything it was given (glyphs every time). */
class Recorder implements RasterBackend {
  readonly name = "recorder";
  readonly glyphs = new Map<string, Uint8Array>();
  readonly images = new Map<number, Uint8Array>();
  list: Uint8Array = new Uint8Array(0);
  init(): void {}
  hasGlyph(): boolean { return false; }
  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>): void { this.glyphs.set(`${font}-${glyph}`, encodeVerbs(verbs)); }
  hasImage(): boolean { return false; }
  loadImage(id: number, qoi: Uint8Array): void { this.images.set(id, qoi); }
  render(list: Uint8Array): void { this.list = list; }
  rgba8(): Uint8Array { return new Uint8Array(0); }
  yuv420(): Uint8Array { return new Uint8Array(0); }
  dispose(): void {}
}

const mod: unknown = await import(resolve(filmPath));
const plan = planFilm(typeof mod === "object" && mod !== null ? Reflect.get(mod, "default") : undefined);
const assets = await loadAssets(plan.assets, (path) => Bun.file(join(assetsDir, path)).bytes(), { audio: false });
const frames = frameArgs.length ? frameArgs.map(Number) : Array.from({ length: plan.length }, (_, i) => i).filter((f) => f % 15 === 7);
rmSync(outDir, { recursive: true, force: true });
for (const frame of frames) {
  const recorder = new Recorder();
  const renderer = await FilmRenderer.create(plan, assets, recorder);
  renderer.render(frame, { scale });
  const dir = join(outDir, `f${String(frame).padStart(4, "0")}`);
  mkdirSync(join(dir, "glyphs"), { recursive: true });
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "list.bin"), recorder.list);
  for (const [key, bytes] of recorder.glyphs) writeFileSync(join(dir, "glyphs", `${key}.bin`), bytes);
  for (const [id, qoi] of recorder.images) writeFileSync(join(dir, "images", `${id}.qoi`), qoi);
}
console.log(`${frames.length} frames at ${scale}× → ${outDir}`);
