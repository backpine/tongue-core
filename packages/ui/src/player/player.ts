import { sizeAtScale } from "@tongue-core/engine";
import type { PlanSummary } from "@tongue-core/film";
import type { BuildDoc, FilmDoc } from "@tongue-core/project/doc";
import { BUDGETS } from "../budgets.ts";
import { AssetLoader, type AssetFailureInfo, type AssetProgress } from "./assets.ts";
import { Soundtrack } from "./audio.ts";
import { FrameCache } from "./frames.ts";
import { FilmNeeds, type Range } from "./needs.ts";
import { Cancelled, WorkerPool, type FileFor } from "./pool.ts";
import { bufferedAhead, clampFrame, playbackBuffer, startBuffer, wantedFrames, type PlaybackBuffer, type Scales } from "./schedule.ts";
import { openFilm, type FilmSource, type OpenedBuild } from "./source.ts";
import { Transport, type PlayState } from "./transport.ts";
import { CANCELLED_PREVIEW } from "./protocol.ts";

// The player: a build, played on a canvas. What it does, in the order it matters:
//   - every frame on screen is exact: a frame is drawn only once every file it needs is loaded,
//     and a frame that isn't there yet leaves the last one up rather than drawing something else
//   - a jump answers at once: a small draft of the frame first, then the sharp one
//   - playing keeps the next second drawn ahead (no more than the frame cache holds at the playback
//     scale, so it can always start again); the soundtrack is the clock when it can be
//   - files are fetched in the order frames need them, from wherever the build is served
// The host owns the playhead (seek, play, pause, ranges) and hears back through events; the UI
// around the canvas is its own.

export interface PlayerOptions {
  /** Compressed media retained by the page; workers discard evicted segments too. Default 64 MiB. */
  readonly mediaCacheBytes?: number;
  /** Seconds of preview media to fetch ahead. Default 15. */
  readonly mediaAhead?: number;
  /** Where frames are drawn. Its pixel size follows the film's size at the still scale. */
  readonly canvas: HTMLCanvasElement;
  /** The worker script: @tongue-core/ui/player/worker, bundled. */
  readonly workerUrl: string | URL;
  /** Frame workers (default: cores − 1, from 2 to 8). */
  readonly workers?: number;
  /** Render scales (default: still 1, play 1, draft 0.25). `fit` sets them from a view's width. */
  readonly scales?: Partial<Scales>;
  /** Bytes of drawn frames to keep (default BUDGETS.frameCacheBytes). */
  readonly frameCacheBytes?: number;
  /** Seconds of frames to keep drawn ahead while playing (default 1). */
  readonly ahead?: number;
}

export interface Readiness {
  readonly mediaBytes?: number;
  /** Stretches of the film whose frames can all be drawn now. */
  readonly ranges: ReadonlyArray<Range>;
  readonly progress: AssetProgress;
  /** Files that couldn't be loaded, and why. */
  readonly failed: ReadonlyArray<{ readonly path: string } & AssetFailureInfo>;
}

/** What is on the canvas: which frame, how sharp, and whether it is the playhead's, sharp. */
export interface Shown {
  readonly frame: number;
  readonly scale: number;
  readonly exact: boolean;
}

export interface LoadedFilm {
  readonly doc: FilmDoc;
  readonly build: BuildDoc;
  readonly info: PlanSummary;
}

export interface PlayerEvents {
  /** The playhead moved. */
  readonly frame: { readonly frame: number };
  readonly state: { readonly state: PlayState };
  readonly playbackRate: { readonly rate: number };
  readonly shown: Shown;
  readonly load: LoadedFilm;
  readonly readiness: Readiness;
  readonly error: { readonly message: string };
  /** Playback reached the end of the film or the range. */
  readonly ended: { readonly frame: number };
}

export type PlayerEvent = keyof PlayerEvents;

export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

/** Stereo samples. */
export interface Mix {
  readonly sampleRate: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export interface Player {
  /** Loads a build, served as files (`{ build }`) or read a file at a time (`{ read }`); again after a
   *  rebuild or for another version: the playhead and range are kept, unchanged files aren't read again. */
  load(source: FilmSource): Promise<LoadedFilm>;
  /** Loads the current build again. */
  reload(): Promise<LoadedFilm>;
  /** Retries failed media after the host has restored access. */
  retry(): void;
  seek(frame: number): void;
  play(): void;
  pause(): void;
  toggle(): void;
  /** Preview speed, rounded to tenths between 0.5× and 4×. */
  setPlaybackRate(rate: number): void;
  /** Playback stays within frames [from, to] (inclusive). */
  setRange(from: number, to: number): void;
  clearRange(): void;
  /** Sets the render scales for a view `width` CSS pixels wide (at the device's pixel ratio). */
  fit(width: number, pixelRatio?: number): void;
  setVolume(volume: number): void;
  /** One frame as an ImageBitmap `width` pixels wide, drawn when the workers are free (thumbnails,
   *  scrub previews). The caller closes it. Rejects with Cancelled if `signal` aborts first. */
  preview(frame: number, width: number, signal?: AbortSignal): Promise<ImageBitmap>;
  /** One frame's pixels (checks, exports). */
  pixels(frame: number, scale?: number): Promise<Pixels>;
  /** The soundtrack between two frames, exactly as the player plays it (checks, exports). */
  mix(from: number, to: number): Promise<Mix>;
  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEvents[E]) => void): () => void;
  dispose(): void;
  readonly frame: number;
  readonly state: PlayState;
  readonly playbackRate: number;
  readonly shown: Shown | null;
  readonly film: LoadedFilm | null;
  readonly readiness: Readiness | null;
  readonly range: Range | null;
  readonly scales: Scales;
}

interface Session {
  readonly bounded: boolean;
  readonly demand: Map<string, number>;
  readonly requested: Map<string, number>;
  readonly dynamicVideo: boolean;
  readonly blocked: Set<number>;
  readonly generation: number;
  readonly source: OpenedBuild;
  readonly needs: FilmNeeds;
  readonly loader: AssetLoader;
  readonly film: LoadedFilm;
  readonly fps: number;
  readonly length: number;
}

/** Which workers use a file: audio the soundtrack's, proxy segments the video worker, a video's
 *  facts both (frames lay out with them; the decoder reads its proxy from them), the rest frames. */
function fileFor(path: string, audio: ReadonlySet<string>): FileFor {
  if (audio.has(path)) return "audio";
  if (/^video\/[^/]+\/proxy\//.test(path)) return "video";
  if (/^video\/[^/]+\/info\.json$/.test(path)) return "frames+video";
  return "frames";
}

const defaultWorkers = () => Math.max(2, Math.min(8, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4) - 1));
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
/** Scales come in eighths, so frames drawn for one view size are reused at nearby ones. */
const eighths = (v: number) => Math.max(0.125, Math.min(1, Math.ceil(v * 8) / 8));
/** How often readiness is reported while files arrive. */
const READINESS_MS = 120;
/** Moves this close together are a drag (a hand moves the playhead every display frame)… */
const DRAG_GAP_MS = 50;
/** …and a drag has settled once the playhead has stayed put this long. */
const SETTLE_MS = 90;

export function createPlayer(options: PlayerOptions): Player {
  const canvas = options.canvas;
  const ctx = canvas.getContext("2d");
  // The picture keeps the film's shape in whatever box the page gives the canvas: letterboxed,
  // never stretched. A page that sets its own object-fit keeps it.
  if (canvas.style.objectFit === "") canvas.style.objectFit = "contain";
  if (!ctx) throw new Error("The player needs a canvas with a 2D context.");
  const pool = new WorkerPool({ workerUrl: options.workerUrl, workers: options.workers ?? defaultWorkers() });
  const cache = new FrameCache<ImageBitmap>(options.frameCacheBytes ?? BUDGETS.frameCacheBytes);
  const ahead = options.ahead ?? 1;
  let scales: Scales = { still: 1, play: 1, draft: 0.25, ...options.scales };

  const listeners: { readonly [E in PlayerEvent]: Set<(payload: PlayerEvents[E]) => void> } = {
    frame: new Set(), state: new Set(), playbackRate: new Set(), shown: new Set(), load: new Set(), readiness: new Set(), error: new Set(), ended: new Set(),
  };
  const emit = <E extends PlayerEvent>(event: E, payload: PlayerEvents[E]) => {
    for (const listener of listeners[event]) listener(payload);
  };

  let session: Session | null = null;
  let lastSource: FilmSource | null = null;
  /** A seek asked for before the first film loaded: where that film starts. */
  let seekOnLoad: number | null = null;
  let generation = 0;
  let transport = new Transport(30);
  let soundtrack: Soundtrack | null = null;
  let range: Range | null = null;
  let shown: Shown | null = null;
  let shownKey = "";
  let readinessDirty = false;
  let readinessAt = 0;
  let reportedFrame = -1;
  let reportedState: PlayState = "paused";
  /** The clock the current stretch of playback keeps time with. */
  let clockKind: "audio" | "system" = "system";
  let tickQueued = false;
  /** When seeks last moved the playhead, and the time before (performance.now()). A drag is moves
   *  in quick succession; one jump on its own isn't, so it gets its sharp frame at once. */
  let movedAt = -Infinity;
  let movedBefore = -Infinity;
  const moving = () => performance.now() - movedAt < SETTLE_MS && movedAt - movedBefore < DRAG_GAP_MS;
  /** The view `fit` was last given, applied again to each film loaded. */
  let view: { readonly width: number; readonly ratio: number } | null = null;
  let disposed = false;
  const reportedErrors = new Set<string>();

  pool.onProblem = (text) => report(text);

  function report(text: string): void {
    if (reportedErrors.has(text)) return;
    reportedErrors.add(text);
    emit("error", { message: text });
  }

  const bounds = (s: Session) => ({ first: range?.from ?? 0, last: Math.min(s.length - 1, range?.to ?? s.length - 1) });
  const frameReady = (s: Session) => (frame: number) => !s.blocked.has(frame) && s.needs.pathsAt(frame).every(s.loader.isReady);
  pool.onMediaNeed = (paths) => {
    const s = session;
    if (!s) return;
    for (const path of paths) {
      s.demand.set(path, transport.playhead);
      if (s.loader.status(path) === null) s.loader.failMissing(path);
      if (s.loader.status(path) === "failed") pool.mediaFailed(path, s.loader.error(path) ?? "Media failed");
      if (s.loader.isReady(path)) deliverTo(s, path);
    }
    s.loader.want(paths, 0);
  };

  function requestTick(): void {
    if (tickQueued || disposed) return;
    tickQueued = true;
    requestAnimationFrame(tick);
  }

  function now(): number {
    if (clockKind === "audio") {
      const audio = soundtrack?.clock();
      if (audio !== null && audio !== undefined) return audio;
    }
    return performance.now() / 1000;
  }

  function draw(frame: number, scale: number, bitmap: ImageBitmap, whole: boolean): void {
    const key = `${frame}@${scale}`;
    if (key !== shownKey) {
      ctx?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      shownKey = key;
    }
    const sharp = transport.state === "paused" ? scales.still : scales.play;
    const next: Shown = { frame, scale, exact: whole && frame === transport.playhead && scale >= sharp };
    if (!shown || shown.frame !== next.frame || shown.scale !== next.scale || shown.exact !== next.exact) {
      shown = next;
      emit("shown", next);
    }
  }

  /** The playhead's frame if it is drawn. While the playhead is dragged (or waits), the drawn frame
   *  nearest it, marked not exact: a hand moving faster than frames are drawn still sees the film. */
  function show(s: Session): void {
    const hit = cache.get(transport.playhead);
    if (hit) return draw(transport.playhead, hit.scale, hit.value, hit.exact);
    const near = moving() || transport.state === "buffering" ? cache.nearest(transport.playhead, Math.round(s.fps)) : null;
    const nearHit = near === null ? undefined : cache.get(near);
    if (near !== null && nearHit) return draw(near, nearHit.scale, nearHit.value, nearHit.exact);
    if (shown?.exact) {
      shown = { ...shown, exact: false };
      emit("shown", shown);
    }
  }

  /** How playback buffers now: `ahead` seconds of frames, no more than the frame cache keeps at the playback scale. */
  function bufferOf(s: Session): PlaybackBuffer {
    const size = sizeAtScale(s.film.doc.film, scales.play);
    return playbackBuffer(s.fps * transport.playbackRate / transport.step, ahead, cache.capacity(size.width * size.height * 4));
  }

  function schedule(s: Session, buffer: PlaybackBuffer): void {
    const { first, last } = bounds(s);
    const playing = transport.state !== "paused";
    const wants = wantedFrames({
      playhead: transport.playhead, playing, moving: !playing && moving(), first, last, fps: s.fps, scales, window: buffer.window, step: transport.step,
      cachedScale: (f) => { const value = cache.get(f); return value && (value.exact || !s.bounded) ? value.scale : null; },
      rendering: () => false,
      ready: frameReady(s),
    });
    const wanted = new Set(wants.map((w) => `${w.frame}@${w.scale}`));
    // Requests nobody wants any more (the playhead moved on) are dropped before they start.
    pool.cancelWhere((frame, scale) => !wanted.has(`${frame}@${scale}`));
    wants.forEach((want, i) => {
      if (pool.wants(want.frame, want.scale)) return;
      pool.frame(want.frame, want.scale, { output: "bitmap", priority: i, playback: true }).then(
        (result) => {
          if (result.pixels.kind !== "bitmap") return;
          if (session !== s) return result.pixels.bitmap.close();
          cache.put(result.frame, result.pixels.bitmap, result.scale, result.width * result.height * 4, !result.standIn);
          if (s.bounded) readinessDirty = true;
          requestTick();
        },
        (e: unknown) => {
          if (!(e instanceof Cancelled) && session === s) { s.blocked.add(want.frame); report(message(e)); }
        },
      );
    });
    // Files: what the next few seconds need, now; the rest of the film was asked for at load.
    const rate = playing ? transport.playbackRate : 1;
    const seconds = Math.max(2, s.bounded ? options.mediaAhead ?? 15 : ahead * 2);
    const window = Math.max(buffer.window * transport.step, Math.round(s.fps * Math.min(seconds * Math.max(1, rate), Math.max(30, seconds))));
    const end = Math.min(last + 1, transport.playhead + window);
    const headPaths = s.needs.pathsAt(transport.playhead);
    const paths = [...headPaths, ...s.needs.pathsIn(Math.max(0, transport.playhead - s.fps), end), ...s.needs.audioPathsIn(transport.playhead, end)];
    if (s.bounded) {
      for (const [path, frame] of s.demand) if (Math.abs(frame - transport.playhead) > s.fps * 5) s.demand.delete(path);
      paths.push(...s.demand.keys());
      paths.push(...s.requested.keys());
      s.loader.retain(paths);
    }
    s.loader.want(headPaths, 0);
    if (playing) soundtrack?.prepare(transport.playhead, rate);
    s.loader.want(paths, 10);
  }

  /** What is ready now (cheap: one pass over the spans). */
  function readinessOf(s: Session): Readiness {
    const failed = s.loader.failures();
    // Dynamic scene video can choose arbitrary source times. Report cached exact frames
    // conservatively until those dependencies have actually been evaluated.
    return { ranges: s.dynamicVideo ? cache.exactRanges() : s.needs.readyRanges(s.loader.isReady), progress: s.loader.progress(s.bounded), failed, mediaBytes: s.loader.heldBytes };
  }

  /** Reports readiness while files arrive, a few times a second at most. */
  function reportReadiness(s: Session, force = false): void {
    const t = performance.now();
    if (!force && (!readinessDirty || t - readinessAt < READINESS_MS)) return;
    readinessDirty = false;
    readinessAt = t;
    emit("readiness", readinessOf(s));
  }

  function tick(): void {
    tickQueued = false;
    const s = session;
    if (!s || disposed) return;
    const { first, last } = bounds(s);
    // Each stretch of playback keeps one clock: the soundtrack's when it is running.
    const audioClock = soundtrack?.clock() ?? null;
    if (transport.state === "playing" && (clockKind === "audio") !== (audioClock !== null)) {
      soundtrack?.stop();
      transport.seek(transport.playhead, first, last);
    }
    if (transport.state === "buffering") clockKind = audioClock !== null ? "audio" : "system";
    const audible = clockKind === "audio";
    const tickTime = now();
    const rate = transport.playbackRate;
    const step = transport.step;
    const buffer = bufferOf(s);
    const readAhead = soundtrack?.readAhead(rate) ?? 0;
    const result = transport.tick({
      now: tickTime, first, last, startDelay: audible ? soundtrack?.startDelay(rate) ?? 0 : 0,
      showable: (f) => cache.has(f, scales.play) && (!s.bounded || cache.get(f)?.exact === true) && (!audible || soundtrack?.readyThrough(f, Math.min(last, f + readAhead)) === true),
      canStart: (f) => bufferedAhead((g) => { const value = cache.get(g); return value && (value.exact || !s.bounded) ? value.scale : null; }, f, last, scales.play, step)
        >= startBuffer(f, last, buffer.start, step) && (!audible || (soundtrack?.canStart(rate) === true && soundtrack.readyThrough(f, Math.min(last, f + soundtrack.startAhead(rate))))),
    });
    if (result.started && audible) soundtrack?.start(result.frame, tickTime, rate);
    if (result.stopped) soundtrack?.stop();
    if (transport.state === "playing") soundtrack?.schedule();
    // Playing, what has been played goes first: the frames to start again with always stay.
    cache.setFocus(transport.playhead, transport.state === "paused" ? "around" : "ahead", step, last);
    show(s);
    schedule(s, buffer);
    reportReadiness(s);
    if (transport.playhead !== reportedFrame) {
      reportedFrame = transport.playhead;
      emit("frame", { frame: reportedFrame });
    }
    if (transport.state !== reportedState) {
      reportedState = transport.state;
      emit("state", { state: reportedState });
    }
    if (result.ended) emit("ended", { frame: transport.playhead });
    // Ticks continue while anything can change what is shown: playback, files, frames on their way,
    // and a playhead that is still settling (the sharp frame is asked for once it has).
    if (transport.state !== "paused" || readinessDirty || pool.drawing().length > 0 || moving()) requestTick();
  }

  async function load(source: FilmSource): Promise<LoadedFilm> {
    const mine = ++generation;
    lastSource = source;
    const opened = await openFilm(source, typeof location !== "undefined" ? location.href : "http://localhost/");
    if (mine !== generation) throw new Cancelled();
    const doc = opened.doc;
    const bounded = opened.assets.some((file) => file.url !== undefined);
    const needs = FilmNeeds.of(doc, opened.assets.map((a) => a.path), { demandVideo: bounded });
    const loader = new AssetLoader(opened.assets, opened.fetchAsset, 6, bounded ? options.mediaCacheBytes ?? 64 * 1024 * 1024 : Infinity);
    loader.onEvict = (path) => pool.forget(path);
    loader.onCancel = (path) => pool.mediaFailed(path, CANCELLED_PREVIEW);
    const previous = session;
    const carried = previous ? loader.carryOver(previous.loader) : [];
    const info = await pool.open(opened.manifest, opened.files).catch(async (e: unknown) => {
      // The workers couldn't open it: put the film that was playing back in them, so it still plays.
      if (previous && mine === generation) {
        await pool.open(previous.source.manifest, previous.source.files).catch(() => undefined);
        for (const a of previous.source.assets) if (previous.loader.isReady(a.path)) deliverTo(previous, a.path);
      }
      throw e;
    });
    if (mine !== generation) throw new Cancelled();
    previous?.loader.dispose();

    const keep = previous ? transport.playhead : (seekOnLoad ?? 0);
    seekOnLoad = null;
    const wasPlaying = previous !== null && transport.state !== "paused";
    transport.pause();
    transport = new Transport(doc.film.fps, transport.playbackRate);
    soundtrack?.dispose();
    // Scenes can synthesize sounds such as keystrokes and clicks without any audio files.
    soundtrack = new Soundtrack({ fps: doc.film.fps, length: doc.film.length, ahead: bounded ? Math.max(1, Math.ceil((options.mediaAhead ?? 15) / 5)) : 3, mix: async (from, to, signal) => {
      const s = session;
      if (!s) throw new Cancelled();
      await filesFor(s, s.needs.audioPathsIn(from, to), 1, signal);
      return pool.mix(from, to, 5);
    } });
    cache.clear();
    shownKey = "";
    shown = null;
    if (range && (range.from >= doc.film.length || range.to >= doc.film.length)) range = null;

    const videoScenes = new Set(doc.scenes.filter((scene) => scene.assets.some((asset) => asset.kind === "video")).map((scene) => scene.id));
    const dynamicVideo = bounded && doc.tracks.some((track) => track.clips.some((clip) => clip.kind === "scene" && videoScenes.has(clip.scene)));
    const s: Session = { generation: mine, source: opened, needs, loader, bounded, dynamicVideo, blocked: new Set(), demand: new Map(), requested: new Map(), film: { doc, build: opened.build, info }, fps: doc.film.fps, length: doc.film.length };
    session = s;
    const deliver = (path: string) => deliverTo(s, path);
    for (const path of carried) deliver(path);
    loader.onChange((path) => {
      if (session !== s) return;
      if (loader.isReady(path)) { s.blocked.clear(); deliver(path); }
      if (loader.status(path) === "failed") pool.mediaFailed(path, loader.error(path) ?? "Media failed");
      readinessDirty = true;
      requestTick();
    });
    if (view) applyView(view.width, view.ratio, s);
    resize(s);
    transport.seek(keep, 0, s.length - 1);
    if (wasPlaying) transport.play(0, s.length - 1);
    // The playhead's files first, then the rest of the film in the order it needs them.
    loader.want(needs.pathsAt(transport.playhead), 0);
    if (!bounded) for (const [path, at] of needs.firstNeeded()) loader.want([path], 10 + at / s.fps);
    reportReadiness(s, true);
    emit("load", s.film);
    requestTick();
    return s.film;
  }

  function applyView(width: number, ratio: number, s: Session | null): void {
    view = { width, ratio };
    const still = eighths((width * ratio) / (s?.film.doc.film.width ?? 1920));
    scales = { still, play: still, draft: Math.max(0.125, eighths(still / 4)) };
  }

  /** Sends a loaded file to the workers that use it. */
  function deliverTo(s: Session, path: string): void {
    const data = s.loader.data(path);
    const audio = new Set(s.needs.audio);
    if (data) pool.file(path, data, fileFor(path, audio));
    // Chunks mixed before an audio file arrived are silent where it plays: mix them again.
    if (audio.has(path) && !s.bounded) soundtrack?.reset();
  }

  function resize(s: Session): void {
    const width = Math.max(2, Math.round((s.film.doc.film.width * scales.still) / 2) * 2);
    const height = Math.max(2, Math.round((s.film.doc.film.height * scales.still) / 2) * 2);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
      shownKey = "";
    }
  }

  /** Resolves once every file of `paths` is loaded; rejects with the first that failed, or with
   *  Cancelled when `signal` aborts first. */
  function filesFor(s: Session, paths: ReadonlyArray<string>, priority: number, signal?: AbortSignal): Promise<void> {
    for (const path of paths) s.requested.set(path, (s.requested.get(path) ?? 0) + 1);
    s.loader.want(paths, priority);
    const failed = () => paths.find((p) => s.loader.status(p) === "failed");
    const done = () => failed() !== undefined || paths.every(s.loader.isReady);
    const settle = (resolve: () => void, reject: (e: Error) => void) => {
      const bad = failed();
      if (bad) reject(new Error(`${bad} couldn't be loaded: ${s.loader.error(bad) ?? "failed"}`));
      else resolve();
    };
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) return reject(new Cancelled());
      if (done()) return settle(resolve, reject);
      const finish = () => {
        stop();
        signal?.removeEventListener("abort", abort);
      };
      const abort = () => { finish(); reject(new Cancelled()); };
      const stop = s.loader.onChange(() => {
        if (!done()) return;
        finish();
        settle(resolve, reject);
      });
      signal?.addEventListener("abort", abort, { once: true });
    }).finally(() => {
      for (const path of paths) { const count = s.requested.get(path) ?? 0; if (count <= 1) s.requested.delete(path); else s.requested.set(path, count - 1); }
    });
  }

  const player: Player = {
    retry() { reportedErrors.clear(); session?.blocked.clear(); session?.loader.retry(); requestTick(); },
    load,
    reload: () => {
      if (!lastSource) return Promise.reject(new Error("Nothing is loaded yet."));
      return load(lastSource);
    },
    seek(frame) {
      const s = session;
      if (!s) {
        seekOnLoad = frame;
        return;
      }
      const { first, last } = bounds(s);
      if (s.bounded && Math.round(frame) !== transport.playhead) soundtrack?.reset();
      else soundtrack?.stop();
      if (Math.round(frame) !== transport.playhead) {
        movedBefore = movedAt;
        movedAt = performance.now();
        // A jump supersedes what playback asked of the video worker for where it was: skipped, not
        // decoded. A drag doesn't: the frames it passes are what shows while the hand moves.
        if (!moving()) pool.supersede();
      }
      transport.seek(frame, first, last);
      requestTick();
    },
    play() {
      const s = session;
      if (!s) return;
      soundtrack?.wake();
      const { first, last } = bounds(s);
      transport.play(first, last);
      requestTick();
    },
    pause() {
      transport.pause();
      soundtrack?.stop();
      requestTick();
    },
    toggle() {
      if (transport.state === "paused") player.play();
      else player.pause();
    },
    setPlaybackRate(rate) {
      if (!transport.setPlaybackRate(rate)) return;
      soundtrack?.stop();
      pool.cancelWhere(() => true);
      pool.supersede();
      emit("playbackRate", { rate: transport.playbackRate });
      requestTick();
    },
    setRange(from, to) {
      const s = session;
      if (!s) return;
      const a = clampFrame(Math.min(from, to), 0, s.length - 1), b = clampFrame(Math.max(from, to), 0, s.length - 1);
      range = { from: a, to: b };
      if (transport.playhead < a || transport.playhead > b) player.seek(a);
      requestTick();
    },
    clearRange() {
      range = null;
      requestTick();
    },
    fit(width, pixelRatio = typeof devicePixelRatio === "number" ? devicePixelRatio : 1) {
      applyView(width, pixelRatio, session);
      if (session) resize(session);
      requestTick();
    },
    setVolume(volume) {
      soundtrack?.setVolume(volume);
    },
    async preview(frame, width, signal) {
      const s = session;
      if (!s) throw new Error("Nothing is loaded yet.");
      const f = clampFrame(frame, 0, s.length - 1);
      await filesFor(s, s.needs.pathsAt(f), 20, signal);
      const result = await pool.frame(f, Math.min(1, width / s.film.doc.film.width), { output: "bitmap", priority: 1000, signal });
      if (result.pixels.kind !== "bitmap") throw new Error("The worker sent bytes for a preview.");
      if (result.standIn) { result.pixels.bitmap.close(); throw new Error("The requested video preview is unavailable."); }
      return result.pixels.bitmap;
    },
    async pixels(frame, scale = 1) {
      const s = session;
      if (!s) throw new Error("Nothing is loaded yet.");
      const f = clampFrame(frame, 0, s.length - 1);
      await filesFor(s, s.needs.pathsAt(f), 1);
      const result = await pool.frame(f, scale, { output: "rgba", priority: 100 });
      if (result.pixels.kind !== "rgba") throw new Error("The worker sent a bitmap for pixels.");
      if (result.standIn) throw new Error("The requested frame contains unavailable video.");
      return { width: result.width, height: result.height, rgba: result.pixels.rgba };
    },
    async mix(from, to) {
      const s = session;
      if (!s) throw new Error("Nothing is loaded yet.");
      const a = clampFrame(Math.min(from, to), 0, s.length), b = clampFrame(Math.max(from, to), 0, s.length);
      if (b <= a) return { sampleRate: 48000, left: new Float32Array(0), right: new Float32Array(0) };
      await filesFor(s, s.needs.audioPathsIn(from, to), 1);
      return pool.mix(a, b, 50);
    },
    on(event, listener) {
      listeners[event].add(listener);
      return () => { listeners[event].delete(listener); };
    },
    dispose() {
      disposed = true;
      generation++;
      session?.loader.dispose();
      session = null;
      soundtrack?.dispose();
      pool.dispose();
      cache.clear();
    },
    get frame() { return transport.playhead; },
    get state() { return transport.state; },
    get playbackRate() { return transport.playbackRate; },
    get shown() { return shown; },
    get film() { return session?.film ?? null; },
    get readiness() { return session ? readinessOf(session) : null; },
    get range() { return range; },
    get scales() { return scales; },
  };
  return player;
}
