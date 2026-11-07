// Real frames of a bench film, exactly as a render worker hands them to its raster, for the raster's
// own benches: crates/raster/src/bin/bench.rs (ms per frame, by op and step) and throughput.rs (N
// renderers side by side, without decoders or encoders). Per frame a folder of list.bin,
// glyphs/<font>-<glyph>.bin and images/<id>.qoi; video frames are I420 images under the same name
// (the raster tells them apart by their tag).
//   bun tools/render-bench/dump.ts [--film everything] [--range walkthrough] [--every 30] [--out <dir>]

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { encodeVerbs, FilmRenderer, loadAssets, type PathVerb, type RasterBackend } from "../../packages/engine/src/index.ts";
import type { VideoAsset } from "../../packages/film/src/index.ts";
import { openFilm, videoInputs } from "../../packages/sdk/src/project.ts";
import { frameWithVideo } from "../../packages/sdk/src/render/frame.ts";
import { FfmpegVideoFrames } from "../../packages/sdk/src/render/video-frames.ts";
import * as TongueServices from "../../packages/sdk/src/TongueServices.ts";
import { benchFilm, REPO } from "./films.ts";

const argv = process.argv.slice(2);
const option = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? fallback) : fallback;
};

/** A backend that draws nothing and keeps what it is given: the display list, every glyph, every image. */
class Recorder implements RasterBackend {
  readonly name = "recorder";
  readonly glyphs = new Map<string, Uint8Array>();
  readonly images = new Map<number, Uint8Array>();
  list: Uint8Array = new Uint8Array(0);
  init(): void {}
  hasGlyph(): boolean { return false; }
  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>): void { this.glyphs.set(`${font}-${glyph}`, encodeVerbs(verbs)); }
  hasImage(): boolean { return false; }
  loadImage(id: number, bytes: Uint8Array): void { this.images.set(id, bytes.slice()); }
  render(list: Uint8Array): void { this.list = list.slice(); }
  rgba8(): Uint8Array { return new Uint8Array(0); }
  yuv420(): Uint8Array { return new Uint8Array(0); }
  dispose(): void {}
}

const bench = benchFilm(option("film", "everything"), (line) => console.log(line));
const rangeName = option("range", "walkthrough");
const range = bench.ranges[rangeName];
if (!range) throw new Error(`No range "${rangeName}" for ${bench.name} (${Object.keys(bench.ranges).join(", ")}).`);
const every = Number(option("every", "30"));
const out = option("out", join(REPO, "tools/.bench/render/frames", `${bench.name}-${rangeName}`));

const film = await Effect.runPromise(openFilm(bench.path, Object.keys(bench.sources).length > 0 ? { sources: bench.sources } : {}).pipe(Effect.provide(TongueServices.layer)));
const loaded = await loadAssets(film.plan.assets, (path) => Bun.file(join(film.project.assetsDir, path)).bytes(), { audio: false });
const paths = videoInputs(film);
const fifos = mkdtempSync(join(tmpdir(), "tongue-dump-"));
const video = new FfmpegVideoFrames("ffmpeg", fifos, (asset: VideoAsset) => {
  const info = loaded.videos.get(asset.name)?.info;
  const path = Object.hasOwn(paths, asset.name) ? paths[asset.name] : undefined;
  return info && path !== undefined ? { path, info } : null;
});

rmSync(out, { recursive: true, force: true });
let dumped = 0;
// Every frame of the range is built in order, so the decoders read straight through as in a
// render; every `every`th is built again by a renderer of its own (its video frames still kept),
// so everything it uses is handed to the recorder.
const [from, to] = range;
const walker = await FilmRenderer.create(film.plan, loaded, new Recorder());
for (let frame = from; frame < to; frame++) {
  await frameWithVideo(walker, frame, 1, video);
  if ((frame - from) % every !== 0) continue;
  const recorder = new Recorder();
  const renderer = await FilmRenderer.create(film.plan, loaded, recorder);
  renderer.draw(await frameWithVideo(renderer, frame, 1, video));
  const dir = join(out, `f${String(frame).padStart(4, "0")}`);
  mkdirSync(join(dir, "glyphs"), { recursive: true });
  mkdirSync(join(dir, "images"), { recursive: true });
  writeFileSync(join(dir, "list.bin"), recorder.list);
  for (const [key, bytes] of recorder.glyphs) writeFileSync(join(dir, "glyphs", `${key}.bin`), bytes);
  for (const [id, bytes] of recorder.images) writeFileSync(join(dir, "images", `${id}.qoi`), bytes);
  dumped++;
}
await video.close();
rmSync(fifos, { recursive: true, force: true });
console.log(`${dumped} frames of ${bench.name} ${rangeName} [${from}, ${to}) → ${out}`);
