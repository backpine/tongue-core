import { writeMp4 } from "./mp4.ts";
import { accumulate, emptySurfaceStats } from "./surfaces.ts";
import { dirname, join } from "node:path";
import { sizeAtScale, type FrameSize } from "@tongue-core/engine";
import { Cause, Deferred, Effect, Fiber, FileSystem, Queue, Stream, Schema } from "effect";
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
import { availableMemory, budget, encoderFrames, logicalCores, videoSize } from "./budget.ts";
import { STAGES, type RenderEvent, type RenderProfile, type RenderStart, type VideoResult } from "./events.ts";
import { checkVideoInputs } from "./inputs.ts";
import { parseReport, planSegments, type Segment, type WorkerJob, type WorkerStats } from "./protocol.ts";
import { contiguousRuns, Runs } from "./runs.ts";
import { noTimes } from "./stopwatch.ts";

export type { RenderEvent, RenderProfile, RenderStart, SoundReport, Stage, VideoResult } from "./events.ts";

/** What the coordinator hears from a worker as it goes: frames drawn of a segment, each piece it
 *  encoded, and its stats when it is done. */
interface WorkerHooks {
  readonly frames: (segment: number, frames: number) => Effect.Effect<void>;
  readonly piece: (piece: Piece) => void;
  readonly stats: (stats: WorkerStats) => void;
}

/** Frames [from, to) of the video, encoded on their own (closed GOP) into `out`. */
interface Piece {
  readonly from: number;
  readonly to: number;
  readonly out: string;
}

// Rendering a film to video. A pool of warm worker processes (one per physical core) draws the
// film in short segments: each worker starts on its own contiguous run of them and, when it is done,
// takes over half of what is left of the longest run (runs.ts). Each contiguous stretch a worker
// draws goes to one encoder as one closed-GOP piece. A separate process mixes and encodes the
// soundtrack meanwhile; then the pieces are joined and the audio added without re-encoding. The
// measurements behind the defaults are in docs/render-performance.md.
//
//   coordinator ──segments──▶ worker 1: frames ─▶ raster ─▶ encoder ─▶ piece-000000.mp4
//               ◀─progress──  worker 2 …                              piece-000280.mp4
//               soundtrack:   sounds + audio clips ─▶ mix ─▶ AAC        audio.m4a
//               join:         concat + audio ─(stream copy)─▶ film.mp4

export interface VideoOptions {
  readonly resident?: boolean;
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
  /** Segment length bounds in frames: how much a worker is given to draw at a time (default a
   *  quarter to half a second). Smaller segments share the work out more evenly at the end. */
  readonly segment?: { readonly min: number; readonly max: number };
  readonly audioBitrate?: string;
  /** Sound processing: stems of selected clips, and the whole mix, through processors, in order
   *  (see Sound and AudioProcessor). Default: none, and the soundtrack is mixed as it always is. */
  readonly sound?: ReadonlyArray<SoundRule>;
  /** Once the request is checked and the raster and encoder are chosen, before any frame is drawn. */
  readonly onStart?: (start: RenderStart) => void;
  readonly onProgress?: (progress: { readonly frames: number; readonly total: number; readonly fps: number }) => void;
}

/** One worker per physical core: each draws on one thread while its encoder uses the other. (A
 *  render runs fewer when the machine hasn't the memory for them; see budget.ts.) */
export const defaultWorkers = (): number => Math.max(1, Math.round(logicalCores() / 2));

/** Each video's decoded size, from its imported facts; its longest side square where they can't
 *  be read (an overestimate, which is what a memory budget wants). */
const videoSizes = Effect.fn("videoSizes")(function* (film: OpenFilm) {
  const fs = yield* FileSystem.FileSystem;
  const sizes: Array<{ readonly width: number; readonly height: number }> = [];
  for (const asset of film.assets) {
    if (asset.kind !== "video") continue;
    const text = yield* fs.readFileString(join(film.project.assetsDir, "video", asset.name, "info.json")).pipe(Effect.orElseSucceed(() => ""));
    sizes.push(videoSize(text) ?? { width: asset.maxSize, height: asset.maxSize });
  }
  return sizes;
});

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

/** Runs one worker process: it draws the segments `runs` gives it until there are none left. */
const runWorker = Effect.fn("runWorker")(function* (index: number, job: WorkerJob, cwd: string, runs: Runs, hooks: WorkerHooks, segments: ReadonlyArray<Segment>, resident: boolean) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const mine = yield* Queue.unbounded<Segment, Cause.Done>();
  const fail = (message: string) => new RenderFailure({ message: `Render worker ${index + 1}: ${message}` });
  const handle = yield* spawner.spawn(ChildProcess.make(process.execPath, [entry(resident ? "resident-worker" : "worker"), JSON.stringify(job), String(index)], {
    cwd,
    stdin: Stream.fromQueue(mine).pipe(Stream.map((s) => `${JSON.stringify(s)}\n`), Stream.encodeText),
    forceKillAfter: "2 seconds",
  })).pipe(Effect.mapError((e) => fail(e.message)));
  const stderr = yield* handle.stderr.pipe(Stream.decodeText(), Stream.mkString, Effect.forkScoped);
  const next = Effect.suspend(() => {
    const segment = runs.next(index);
    return segment ? Queue.offer(mine, segment) : Queue.end(mine);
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
      if (report.kind === "piece") return Effect.sync(() => hooks.piece(report));
      if (report.kind === "progress") return hooks.frames(report.id, report.frames);
      const segment = segments[report.id];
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

/** The pieces in order, if they cover [from, to) exactly; a gap or an overlap is a worker's bug. */
const inOrder = (pieces: ReadonlyArray<Piece>, from: number, to: number): Effect.Effect<ReadonlyArray<Piece>, RenderFailure> => {
  const ordered = [...pieces].sort((a, b) => a.from - b.from);
  let at = from;
  for (const piece of ordered) {
    if (piece.from !== at) return Effect.fail(new RenderFailure({ message: `The encoded pieces don't fit together: one starts at frame ${piece.from}, where frame ${at} was expected.` }));
    at = piece.to;
  }
  if (at !== to) return Effect.fail(new RenderFailure({ message: `The encoded pieces end at frame ${at}, not ${to}.` }));
  return Effect.succeed(ordered);
};

const collectSurfaces = Effect.fn("collectSurfaces")(function* (pieces: ReadonlyArray<Piece>, total: number, workers: number) {
  if (pieces.length !== workers) return yield* new RenderFailure({ message: "Expected one piece per GPU worker" });
  const fs = yield* FileSystem.FileSystem;
  const parse = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
    alphaDecoded: Schema.Int, alphaImports: Schema.Int,
    decoded: Schema.Int, seeks: Schema.Int, cacheHits: Schema.Int, holds: Schema.Int, resized: Schema.Int,
    starts: Schema.Int, imports: Schema.Int, outputs: Schema.Int, skipped: Schema.Int, rewinds: Schema.Int,
  })));
  const sum = emptySurfaceStats();
  for (const piece of pieces) {
    const entry = yield* parse(yield* fs.readFileString(piece.out + ".json")).pipe(
      Effect.mapError((e) => new RenderFailure({ message: e.message })),
    );
    if (entry.outputs !== piece.to - piece.from) {
      return yield* new RenderFailure({ message: "Worker output count does not match its assigned range" });
    }
    accumulate(sum, entry);
  }
  if (sum.outputs !== total) return yield* new RenderFailure({ message: "Missing GPU frames" });
  return sum;
});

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
  const resident = options.resident === true;
  const direct = process.env["TONGUE_DIRECT_VA"] === "1";
  if (direct && (!resident || process.env["TONGUE_NATIVE_AV"] !== "1")) {
    return yield* new InvalidRequest({ message: "Direct VA requires --resident and TONGUE_NATIVE_AV=1." });
  }
  const requested = options.settings;
  if (resident && ((options.workers ?? 1) > 4 ||
      (options.raster && !["gpu", "auto"].includes(options.raster)) ||
      (options.encoder && !["vaapi-h264", "vaapi-hevc", "auto"].includes(options.encoder)) ||
      requested?.crf !== undefined || requested?.preset !== undefined || requested?.gop != null || requested?.x264Params)) {
    return yield* new InvalidRequest({ message: "Resident supports 1–4 GPU workers with vaapi-h264 or vaapi-hevc. Use --qp for quality." });
  }
  if (resident && requested?.qp != null &&
      (!Number.isInteger(requested.qp) || requested.qp < 1 || requested.qp > 51)) {
    return yield* new InvalidRequest({ message: "Resident VAAPI requires an integer QP in [1, 51]." });
  }
  const raster = yield* resolveRaster(resident ? "gpu" : options.raster ?? "auto");
  const settings: EncoderSettings = { ...DEFAULT_SETTINGS, ...requested, ...(resident ? { qp: requested?.qp ?? 8 } : {}) };
  const size = sizeAtScale(plan, scale);
  if (direct && (size.width !== 1920 || size.height !== 1080 || plan.fps !== 30)) {
    return yield* new InvalidRequest({ message: "Direct VA currently supports 1920×1080 at 30 fps." });
  }
  const gpuName: EncoderName = options.encoder === "vaapi-hevc" ? "vaapi-hevc" : "vaapi-h264";
  const encoder = resident
    ? { name: gpuName, spec: encoderSpec(gpuName, settings, plan.fps) }
    : yield* resolveEncoder(options.encoder ?? "auto", settings, plan.fps, size, ffmpeg);

  // Each render works in its own folder (removed when it ends), so renders can run side by side.
  const renders = join(film.project.workDir, "render");
  yield* fs.makeDirectory(renders, { recursive: true });
  const work = yield* fs.makeTempDirectoryScoped({ directory: renders, prefix: "render-" });
  yield* fs.makeDirectory(dirname(out), { recursive: true });

  // Keep a single worker as the default. Independent devices and encoder
  // pools are expensive and not every film benefits from parallel rendering.
  const most = raster.maxWorkers ?? Infinity;
  const requestedWorkers = options.workers ?? (resident ? 1 : undefined);
  const segmentSize = options.segment ?? { min: Math.max(1, Math.round(plan.fps / 4)), max: Math.max(1, Math.round(plan.fps / 2)) };
  const split = planSegments(from, to, Math.min(requestedWorkers ?? defaultWorkers(), most), segmentSize);
  const planned = budget({ requested: requestedWorkers, most, segments: resident ? to - from : split.length, frame: size, videos: yield* videoSizes(film), encoder: encoderFrames(encoder.name, settings.preset), available: availableMemory(), cores: logicalCores() });
  const workers = planned.workers;
  const segments: ReadonlyArray<Segment> = resident
    ? contiguousRuns(from, to, workers, segmentSize.max)
    : split.map((s, id) => ({ id, ...s }));
  yield* emit({ _tag: "Started", start: { frames: to - from, width: size.width, height: size.height, raster: raster.name, encoder: encoder.spec.name, workers, budget: { limit: planned.limit, perWorker: planned.perWorker, available: planned.available } } });
  const job: WorkerJob = {
    source: film.source, work, videos, assetsDir: film.project.assetsDir, scale,
    raster: raster.name, encoder: encoder.name, settings, ffmpeg, ffprobe,
  };

  // The soundtrack, alongside the video (and its sound processing, if any).
  if (!resident && process.env["TONGUE_NATIVE_AV"] === "1") return yield* new RenderFailure({ message: "Native AV requires --resident" });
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
  const runs = new Runs(segments, workers, !resident);
  // What every worker reported, added up: the render's profile, and the pieces to join.
  const stages = noTimes();
  const decoders = { starts: 0, skipped: 0 };
  const pieces: Array<Piece> = [];
  const hooks: WorkerHooks = {
    frames: onFrames,
    piece: (piece) => pieces.push(piece),
    stats: (stats) => {
      for (const stage of STAGES) stages[stage] += stats.times[stage];
      decoders.starts += stats.decoderStarts;
      decoders.skipped += stats.framesSkipped;
    },
  };
  const drawingFrom = performance.now();
  yield* Effect.forEach(Array.from({ length: workers }, (_, i) => i), (i) => runWorker(i, job, film.project.root, runs, hooks, segments, resident), { concurrency: "unbounded" });
  yield* emit(progress(total));
  const drawn = performance.now();
  const { audio, sound: processed } = yield* Fiber.join(soundtrack);
  const soundReady = performance.now();

  // Join without re-encoding, then check what came out.
  yield* emit({ _tag: "Joining" });
  const ordered = yield* inOrder(pieces, from, to);
  let width = size.width, height = size.height, count = total;
  if (resident && process.env["TONGUE_NATIVE_AV"] === "1") {
    yield* Effect.try({
      try: () => writeMp4(ordered.map(p => p.out), audio, out, width, height, plan.fps, total, encoder.name === "vaapi-hevc"),
      catch: e => new RenderFailure({ message: String(e) }),
    });
  } else {
    const list = join(work, "pieces.txt");
    yield* fs.writeFileString(list, ordered.map((p) => `file '${p.out}'`).join("\n") + "\n");
    // HEVC Annex B lacks container PTS. Rebuild one continuous clock across
    // pieces from frame indices. Resident encoders never reorder frames.
    const timing = resident && (encoder.name === "vaapi-hevc" || workers > 1)
      ? ["-bsf:v", `setts=pts=N:dts=N:duration=1:time_base=1/${plan.fps}`]
      : [];
    yield* runTool(ffmpeg, ["-y", "-v", "error", "-f", "concat", "-safe", "0", "-i", list, "-i", audio, "-map", "0:v", "-map", "1:a", "-c", "copy", ...timing, "-movflags", "+faststart", out]);
    const { stdout } = yield* runTool(ffprobe, ["-v", "error", "-count_packets", "-select_streams", "v", "-show_entries", "stream=width,height,nb_read_packets", "-of", "csv=p=0", out]);
    [width = 0, height = 0, count = 0] = stdout.trim().split(",").map(Number);
    if (count !== total) return yield* new RenderFailure({ message: `Expected ${total} frames in ${out}, found ${count}.` });
    if (width !== size.width || height !== size.height) return yield* new RenderFailure({ message: `${out} came out ${width}×${height}, not ${size.width}×${size.height} (the ${encoder.spec.name} encoder).` });
  }
  const seconds = (performance.now() - started) / 1000;
  const surfaces = resident ? yield* collectSurfaces(ordered, total, workers) : undefined;
  const profile: RenderProfile = {
    ...(surfaces ? { surfaces } : {}),
    stages, decoders, pieces: ordered.length,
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
