import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { sizeAtScale, type FrameSize } from "@tongue-core/engine";
import { Cause, Deferred, Effect, Fiber, FileSystem, Queue, Stream } from "effect";
import { ChildProcess, ChildProcessSpawner } from "effect/process";
import {
  AUTO_ENCODERS, DEFAULT_SETTINGS, encoderSpec, encoderWorks, EncoderError,
  type EncoderName, type EncoderSettings,
} from "../encode/encoders.ts";
import { BackendUnavailable, InvalidRequest, messageOf, RenderFailure } from "../errors.ts";
import { autoRaster, rasterPlugin, type RasterName, type RasterPlugin } from "../raster/rasters.ts";
import { defaultVideoOut, type OpenFilm } from "../project.ts";
import { plan as planSound, type SoundRule } from "../sound/Sound.ts";
import { renderSoundtrack } from "../sound/soundtrack.ts";
import { ffmpegPath, ffprobePath, runTool } from "../tools.ts";
import { entry } from "./entries.ts";
import { STAGES, type RenderEvent, type RenderProfile, type RenderStart, type VideoResult } from "./events.ts";
import { checkVideoInputs } from "./inputs.ts";
import { parseReport, planSegments, type Segment, type SegmentStats, type WorkerJob } from "./protocol.ts";
import { noTimes } from "./stopwatch.ts";

export type { RenderEvent, RenderProfile, RenderStart, SoundReport, Stage, VideoResult } from "./events.ts";

/** What the coordinator hears from a worker as it goes: frames drawn of a segment, and a segment's
 *  stats when it is done. */
interface WorkerHooks {
  readonly frames: (segment: number, frames: number) => Effect.Effect<void>;
  readonly stats: (stats: SegmentStats) => void;
}

// Rendering a film to video. A pool of warm worker processes (one per physical core) pulls short
// segments of frames from a queue, each segment its own closed-GOP encode; a separate process mixes
// and encodes the soundtrack meanwhile; then the segments are joined and the audio added without
// re-encoding. The measurements behind every default are in docs/render-pipeline.md.
//
//   coordinator ──segments──▶ worker 1: frames ─▶ raster ─▶ encoder ─▶ seg-0000.mp4
//               ◀─progress──  worker 2 …                              seg-0001.mp4
//               soundtrack:   sounds + audio clips ─▶ mix ─▶ AAC        audio.m4a
//               join:         concat + audio ─(stream copy)─▶ film.mp4

export interface VideoOptions {
  /** The MP4 to write (default: out/<name>.mp4 under the film's root, see defaultVideoOut). */
  readonly out?: string;
  /** Of the film's size (default 1). */
  readonly scale?: number;
  /** Frames [from, to) of the film (default: all of it). */
  readonly from?: number;
  readonly to?: number;
  readonly raster?: "auto" | RasterName;
  readonly encoder?: "auto" | EncoderName;
  readonly settings?: Partial<EncoderSettings>;
  /** Render processes (default: one per physical core). */
  readonly workers?: number;
  /** Segment length bounds in frames (default one to two seconds). */
  readonly segment?: { readonly min: number; readonly max: number };
  readonly audioBitrate?: string;
  /** Sound processing: stems of selected clips, and the whole mix, through processors, in order
   *  (see Sound and AudioProcessor). Default: none, and the soundtrack is mixed as it always is. */
  readonly sound?: ReadonlyArray<SoundRule>;
  /** Once the request is checked and the raster and encoder are chosen, before any frame is drawn. */
  readonly onStart?: (start: RenderStart) => void;
  readonly onProgress?: (progress: { readonly frames: number; readonly total: number; readonly fps: number }) => void;
}

/** One worker per physical core: each draws on one thread while its encoder uses the other. */
export const defaultWorkers = (): number => Math.max(1, Math.round(availableParallelism() / 2));

const resolveRaster = (choice: "auto" | RasterName): Effect.Effect<RasterPlugin, BackendUnavailable> => {
  if (choice === "auto") return Effect.succeed(autoRaster());
  const plugin = rasterPlugin(choice);
  return plugin.available() ? Effect.succeed(plugin) : Effect.fail(new BackendUnavailable({ backend: choice, message: `The ${choice} raster isn't available on this machine: it needs ${plugin.needs}. Leave out --raster to use the fastest exact one here.` }));
};

const resolveEncoder = Effect.fn("resolveEncoder")(function* (choice: "auto" | EncoderName, settings: EncoderSettings, fps: number, size: FrameSize, ffmpeg: string) {
  const names = choice === "auto" ? AUTO_ENCODERS : [choice];
  for (const name of names) {
    const spec = yield* Effect.try({ try: () => encoderSpec(name, settings, fps), catch: (e) => new InvalidRequest({ message: messageOf(e) }) });
    if (yield* Effect.promise(() => encoderWorks(ffmpeg, spec, size))) return { name, spec };
    if (choice !== "auto") return yield* new BackendUnavailable({ backend: name, message: `The ${name} encoder doesn't work on this machine at ${size.width}×${size.height} (a short test encode through ffmpeg failed). Leave out --encoder to use the first one that works here.` });
  }
  return yield* new BackendUnavailable({ backend: "encoder", message: "No video encoder works on this machine: is ffmpeg installed with libx264?" });
});

/** Runs one worker process: it pulls segments from `queue` until the queue is done. */
const runWorker = Effect.fn("runWorker")(function* (index: number, job: WorkerJob, cwd: string, queue: Queue.Dequeue<Segment, Cause.Done>, hooks: WorkerHooks, segments: ReadonlyArray<Segment>) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const mine = yield* Queue.unbounded<Segment, Cause.Done>();
  const fail = (message: string) => new RenderFailure({ message: `Render worker ${index + 1}: ${message}` });
  const handle = yield* spawner.spawn(ChildProcess.make(process.execPath, [entry("worker"), JSON.stringify(job)], {
    cwd,
    stdin: Stream.fromQueue(mine).pipe(Stream.map((s) => `${JSON.stringify(s)}\n`), Stream.encodeText),
    forceKillAfter: "2 seconds",
  })).pipe(Effect.mapError((e) => fail(e.message)));
  const stderr = yield* handle.stderr.pipe(Stream.decodeText(), Stream.mkString, Effect.forkScoped);
  const next = Effect.gen(function* () {
    const segment = yield* Queue.take(queue).pipe(Effect.option);
    if (segment._tag === "None") return yield* Queue.end(mine);
    return yield* Queue.offer(mine, segment.value);
  });
  const ready = yield* Deferred.make<void>();
  const reported: { last: { readonly frame: number | null; readonly message: string } | null } = { last: null };
  yield* handle.stdout.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) => {
      const report = parseReport(line);
      if (!report) return Effect.void;
      if (report.kind === "failed") return Effect.sync(() => { reported.last = report; });
      if (report.kind === "ready") return Deferred.succeed(ready, undefined).pipe(Effect.andThen(next));
      if (report.kind === "stats") return Effect.sync(() => hooks.stats(report.stats));
      const segment = segments[report.id];
      if (report.kind === "progress") return hooks.frames(report.id, report.frames);
      return hooks.frames(report.id, segment ? segment.to - segment.from : 0).pipe(Effect.andThen(next));
    }),
    Effect.mapError((e) => fail(e.message)),
  );
  const code = yield* handle.exitCode.pipe(Effect.mapError((e) => fail(e.message)));
  if (code !== 0) {
    // What the film did wrong, as stills says it; otherwise the worker's own last words.
    const last = reported.last;
    if (last) return yield* new RenderFailure({ message: last.frame === null ? `A render worker failed: ${last.message}` : `Frame ${last.frame}: ${last.message}` });
    const errors = yield* Fiber.join(stderr).pipe(Effect.orElseSucceed(() => ""));
    return yield* fail(`exited with ${code}: ${errors.trim().split("\n").slice(-12).join("\n")}`);
  }
}, Effect.scoped);

/** Renders a film to video, telling `emit` how it goes. */
const render = Effect.fn("renderVideo")(function* (film: OpenFilm, options: VideoOptions, emit: (event: RenderEvent) => Effect.Effect<void>) {
  const fs = yield* FileSystem.FileSystem;
  const started = performance.now();
  const plan = film.plan;
  const scale = options.scale ?? 1;
  const from = options.from ?? 0;
  const to = options.to ?? plan.length;
  const out = options.out ?? defaultVideoOut(film);
  if (!(scale > 0 && scale <= 4)) return yield* new InvalidRequest({ message: `scale must be above 0 and at most 4, not ${scale}.` });
  if (!(Number.isInteger(from) && Number.isInteger(to))) return yield* new InvalidRequest({ message: `The range ${from}–${to} has to be whole frames.` });
  if (to <= from) return yield* new InvalidRequest({ message: `The range ${from}–${to} is empty: it has to end after it starts.` });
  if (from < 0 || to > plan.length) return yield* new InvalidRequest({ message: `The range ${from}–${to} isn't inside the film (frames 0–${plan.length}).` });
  if (options.workers !== undefined && !(Number.isInteger(options.workers) && options.workers >= 1)) {
    return yield* new InvalidRequest({ message: `workers must be a whole number, at least 1, not ${options.workers}.` });
  }
  const sound = yield* planSound(plan, options.sound ?? []);
  // Every video's original file, before a frame is drawn (and not a poster standing in for one).
  const videos = Object.fromEntries(yield* checkVideoInputs(film));
  const ffmpeg = yield* ffmpegPath;
  const ffprobe = yield* ffprobePath;
  const raster = yield* resolveRaster(options.raster ?? "auto");
  const settings: EncoderSettings = { ...DEFAULT_SETTINGS, ...options.settings };
  const size = sizeAtScale(plan, scale);
  const encoder = yield* resolveEncoder(options.encoder ?? "auto", settings, plan.fps, size, ffmpeg);

  // Each render works in its own folder (removed when it ends), so renders can run side by side.
  const renders = join(film.project.workDir, "render");
  yield* fs.makeDirectory(renders, { recursive: true });
  const work = yield* fs.makeTempDirectoryScoped({ directory: renders, prefix: "render-" });
  yield* fs.makeDirectory(dirname(out), { recursive: true });

  const wanted = Math.max(1, Math.min(options.workers ?? defaultWorkers(), raster.maxWorkers ?? Infinity));
  const segmentSize = options.segment ?? { min: Math.round(plan.fps), max: Math.round(plan.fps * 2) };
  const segments: ReadonlyArray<Segment> = planSegments(from, to, wanted, segmentSize).map((s, id) => ({ id, ...s, out: join(work, `seg-${String(id).padStart(4, "0")}.mp4`) }));
  const workers = Math.min(wanted, segments.length);
  yield* emit({ _tag: "Started", start: { frames: to - from, width: size.width, height: size.height, raster: raster.name, encoder: encoder.spec.name, workers } });
  const job: WorkerJob = {
    source: film.source, work, videos, assetsDir: film.project.assetsDir, scale,
    raster: raster.name, encoder: encoder.name, settings, ffmpeg, ffprobe,
  };

  // The soundtrack, alongside the video (and its sound processing, if any).
  const soundtrack = yield* renderSoundtrack(film, { sound, from, to, work, bitrate: options.audioBitrate ?? "320k", ffmpeg, emit }).pipe(Effect.forkScoped);

  // The pool. Progress is reported at most twice a second, and once when every frame is drawn.
  const total = to - from;
  const done = new Map<number, number>();
  let lastReport = 0;
  const frames = () => [...done.values()].reduce((a, b) => a + b, 0);
  const progress = (frames: number): RenderEvent => ({ _tag: "Frames", frames, total, fps: frames / Math.max(0.001, (performance.now() - started) / 1000) });
  const onFrames = (segment: number, count: number) => Effect.suspend(() => {
    done.set(segment, count);
    const now = performance.now();
    if (now - lastReport < 500) return Effect.void;
    lastReport = now;
    return emit(progress(frames()));
  });
  const queue = yield* Queue.unbounded<Segment, Cause.Done>();
  yield* Queue.offerAll(queue, segments);
  yield* Queue.end(queue);
  // What every worker reported, added up: the render's profile.
  const stages = noTimes();
  const decoders = { starts: 0, skipped: 0 };
  const hooks: WorkerHooks = {
    frames: onFrames,
    stats: (stats) => {
      for (const stage of STAGES) stages[stage] += stats.times[stage];
      decoders.starts += stats.decoderStarts;
      decoders.skipped += stats.framesSkipped;
    },
  };
  const drawingFrom = performance.now();
  yield* Effect.forEach(Array.from({ length: workers }, (_, i) => i), (i) => runWorker(i, job, film.project.root, queue, hooks, segments), { concurrency: "unbounded" });
  yield* emit(progress(total));
  const drawn = performance.now();
  const { audio, sound: processed } = yield* Fiber.join(soundtrack);
  const soundReady = performance.now();

  // Join without re-encoding, then check what came out.
  yield* emit({ _tag: "Joining" });
  const list = join(work, "segments.txt");
  yield* fs.writeFileString(list, segments.map((s) => `file '${s.out}'`).join("\n") + "\n");
  yield* runTool(ffmpeg, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-i", audio, "-map", "0:v", "-map", "1:a", "-c", "copy", "-movflags", "+faststart", out]);
  const { stdout } = yield* runTool(ffprobe, ["-v", "error", "-count_packets", "-select_streams", "v", "-show_entries", "stream=width,height,nb_read_packets", "-of", "csv=p=0", out]);
  const [width = 0, height = 0, count = 0] = stdout.trim().split(",").map(Number);
  if (count !== total) return yield* new RenderFailure({ message: `Expected ${total} frames in ${out}, found ${count}.` });
  if (width !== size.width || height !== size.height) return yield* new RenderFailure({ message: `${out} came out ${width}×${height}, not ${size.width}×${size.height} (the ${encoder.spec.name} encoder).` });
  const seconds = (performance.now() - started) / 1000;
  const profile: RenderProfile = {
    stages, decoders,
    wall: { setup: (drawingFrom - started) / 1000, drawing: (drawn - drawingFrom) / 1000, soundtrack: (soundReady - drawn) / 1000, join: (performance.now() - soundReady) / 1000 },
  };
  const result: VideoResult = { out, width, height, frames: count, duration: total / plan.fps, raster: raster.name, encoder: encoder.spec.name, workers, seconds, fps: total / seconds, sound: processed, profile };
  return result;
}, Effect.scoped);

/** Renders a film (or a range of it) to an MP4 with its sound. `onStart` and `onProgress` hear how
 *  it goes; renderVideoEvents streams everything that happens instead. */
export const renderVideo = (film: OpenFilm, options: VideoOptions = {}) =>
  render(film, options, (event) => Effect.sync(() => {
    if (event._tag === "Started") options.onStart?.(event.start);
    else if (event._tag === "Frames") options.onProgress?.({ frames: event.frames, total: event.total, fps: event.fps });
  }));

/** renderVideo as a stream of what happens: Started, Frames, Sound (each processor's progress),
 *  Joining, and Done with the result, last. The render runs while the stream is pulled, and stops
 *  if the stream is. A failed render fails the stream. */
export const renderVideoEvents = (film: OpenFilm, options: VideoOptions = {}) =>
  Stream.callback<RenderEvent, Effect.Error<ReturnType<typeof renderVideo>>, Effect.Services<ReturnType<typeof renderVideo>>>((queue) =>
    render(film, options, (event) => Queue.offer(queue, event).pipe(Effect.asVoid)).pipe(
      Effect.flatMap((result) => Queue.offer(queue, { _tag: "Done", result })),
      Effect.andThen(Queue.end(queue)),
    ));

export { EncoderError };
