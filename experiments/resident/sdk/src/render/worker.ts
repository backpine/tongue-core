import { join } from "node:path";
import { FilmRenderer, loadAssets } from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";
import { encoderSpec, openEncoder, type Encoder } from "../encode/encoders.ts";
import { frameBytes, rendersInto } from "../raster/direct.ts";
import { rasterPlugin } from "../raster/rasters.ts";
import { loadPlan } from "./film-loader.ts";
import { frameWithVideo } from "./frame.ts";
import { formatReport, parseJob, parseSegment, type WorkerReport } from "./protocol.ts";
import { Stopwatch } from "./stopwatch.ts";
import { FfmpegVideoFrames } from "./video-frames.ts";

// A render worker: a process that loads the film and its raster once, then draws every segment the
// coordinator sends (JSON lines on stdin), reporting on stdout. Staying alive across segments keeps
// the JIT warm and the glyphs and images uploaded. Segments that follow on from each other go to one
// encoder, as one piece of the video; a segment that doesn't (the worker took over another's frames,
// see runs.ts) starts a new piece, and the last one finishes while the new one is drawn. The frame
// loop is plain TypeScript; it is the hot path.
//   bun worker.ts '<job json>'

const started = performance.now();
const say = (r: WorkerReport) => console.log(formatReport(r));
const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e));
// A failure is reported before the worker exits, with the frame when one was being drawn, so the
// render can say what broke.
let drawing: number | null = null;
const fail = (frame: number | null, message: string): never => {
  say({ kind: "failed", frame, message });
  process.exit(1);
};
const failed = (e: unknown): never => fail(drawing, messageOf(e));
process.on("uncaughtException", failed);
process.on("unhandledRejection", failed);

/** The frames drawn since the worker last jumped, going to one encoder and one file. */
interface Piece {
  readonly encoder: Encoder;
  readonly out: string;
  readonly from: number;
  to: number;
}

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

  const startPiece = (from: number): Piece => {
    const out = join(job.work, `piece-${String(from).padStart(6, "0")}.mp4`);
    return { encoder: openEncoder({ ffmpeg: job.ffmpeg, ffprobe: job.ffprobe }, spec, { width, height, fps: plan.fps, out }), out, from, to: from };
  };
  /** The encoder's last frames and its file, then the piece is reported. */
  const finishPiece = (piece: Piece): Promise<void> => piece.encoder.finish().then(
    () => say({ kind: "piece", from: piece.from, to: piece.to, out: piece.out }),
    (e) => fail(null, `Encoding frames ${piece.from}–${piece.to}: ${messageOf(e)}`),
  );

  // Where the worker's time goes, reported when it is done (the render's profile adds them up).
  const clock = new Stopwatch();
  let frames = 0;
  const finishing: Array<Promise<void>> = [];
  let piece: Piece | null = null;
  for await (const line of console) {
    if (!line.trim()) continue;
    const segment = parseSegment(line);
    const t0 = performance.now();
    if (piece && piece.to !== segment.from) {
      finishing.push(finishPiece(piece));
      piece = null;
    }
    piece ??= startPiece(segment.from);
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
      await piece.encoder.write(frame);
      clock.lap("encode", at);
      piece.to = f + 1;
      const done = f - segment.from + 1;
      if (done % 4 === 0 && f < segment.to - 1) say({ kind: "progress", id: segment.id, frames: done });
    }
    frames += segment.to - segment.from;
    say({ kind: "drawn", id: segment.id, ms: performance.now() - t0 });
  }
  const waiting = performance.now();
  if (piece) finishing.push(finishPiece(piece));
  await Promise.all(finishing);
  clock.lap("finish", waiting);
  say({ kind: "stats", stats: { frames, times: clock.take(), decoderStarts: video.counts.starts, framesSkipped: video.counts.skipped } });
  await video.close();
  backend.dispose();
} catch (e) {
  failed(e);
}
