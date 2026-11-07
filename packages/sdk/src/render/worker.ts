import { join } from "node:path";
import { FilmRenderer, loadAssets } from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";
import { encoderSpec, openEncoder } from "../encode/encoders.ts";
import { frameBytes, rendersInto } from "../raster/direct.ts";
import { rasterPlugin } from "../raster/rasters.ts";
import { loadPlan } from "./film-loader.ts";
import { frameWithVideo } from "./frame.ts";
import { formatReport, parseJob, parseSegment, type WorkerReport } from "./protocol.ts";
import { Stopwatch } from "./stopwatch.ts";
import { FfmpegVideoFrames } from "./video-frames.ts";

// A render worker: a process that loads the film and its raster once, then renders every segment the
// coordinator sends (JSON lines on stdin) into that segment's own encoder, reporting on stdout.
// Staying alive across segments keeps the JIT warm and the glyphs and images uploaded. The frame
// loop is plain TypeScript; it is the hot path.
//   bun worker.ts '<job json>'

const started = performance.now();
const say = (r: WorkerReport) => console.log(formatReport(r));
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// A failure is reported before the worker exits, with the frame when one was being drawn, so the
// render can say what broke.
let drawing: number | null = null;
const failed = (e: unknown): never => {
  say({ kind: "failed", frame: drawing, message: messageOf(e) });
  process.exit(1);
};
process.on("uncaughtException", failed);
process.on("unhandledRejection", failed);
try {
  const job = parseJob(process.argv[2] ?? "");
  const plan = await loadPlan(job.source, job.assetsDir);
  const loaded = await loadAssets(plan.assets, (path) => Bun.file(join(job.assetsDir, path)).bytes(), { audio: false });
  const backend = await rasterPlugin(job.raster).create();
  const renderer = await FilmRenderer.create(plan, loaded, backend);
  const video = new FfmpegVideoFrames(job.ffmpeg, job.work, (asset: VideoAsset) => {
    const info = loaded.videos.get(asset.name)?.info;
    const path = Object.hasOwn(job.videos, asset.name) ? job.videos[asset.name] : undefined;
    return info && path !== undefined ? { path, info } : null;
  });
  const spec = encoderSpec(job.encoder, job.settings, plan.fps);
  const { width, height } = renderer.sizeAt(job.scale);
  // Frames go to the encoder one in flight while the next is drawn, so three buffers cycle.
  const pool = [0, 1, 2].map(() => new Uint8Array(frameBytes(width, height, "yuv420p")));
  say({ kind: "ready", ms: performance.now() - started });

  // Where each segment's time goes, reported with it (the render's profile adds them up).
  const clock = new Stopwatch();
  for await (const line of console) {
    if (!line.trim()) continue;
    const segment = parseSegment(line);
    const t0 = performance.now();
    const counted = { ...video.counts };
    const encoder = openEncoder({ ffmpeg: job.ffmpeg, ffprobe: job.ffprobe }, spec, { width, height, fps: plan.fps, out: segment.out });
    for (let f = segment.from; f < segment.to; f++) {
      drawing = f;
      const drawn = await frameWithVideo(renderer, f, job.scale, video, clock);
      const frame = pool[f % pool.length] ?? new Uint8Array(0);
      let at = performance.now();
      if (rendersInto(backend)) {
        const list = renderer.upload(drawn);
        at = clock.lap("upload", at);
        backend.renderInto(list, "yuv420p", frame);
      } else {
        renderer.draw(drawn);
        frame.set(renderer.yuv420());
      }
      at = clock.lap("raster", at);
      drawing = null;
      await encoder.write(frame);
      clock.lap("encode", at);
      const done = f - segment.from + 1;
      if (done % 4 === 0 && f < segment.to - 1) say({ kind: "progress", id: segment.id, frames: done });
    }
    const finishing = performance.now();
    await encoder.finish();
    clock.lap("finish", finishing);
    say({
      kind: "stats", id: segment.id,
      stats: { frames: segment.to - segment.from, times: clock.take(), decoderStarts: video.counts.starts - counted.starts, framesSkipped: video.counts.skipped - counted.skipped },
    });
    say({ kind: "done", id: segment.id, ms: performance.now() - t0 });
  }
  await video.close();
  backend.dispose();
} catch (e) {
  failed(e);
}

