import type { PlanSummary } from "@tongue/film";
import { FrameCache } from "./cache.ts";
import { parseFromWorker, type ToWorker } from "./protocol.ts";
import { bufferedAhead, clampFrame, clockFrame, shownFrame, staleFrames, startBuffer, wantedFrames } from "./schedule.ts";

// The embeddable player. A pool of Web Workers renders frames ahead of the playhead with the same
// engine the CLI uses; the soundtrack (mixed by one of the workers) is the clock while playing.
// The host app owns the playhead: it loads a film, seeks, plays, pauses and sets ranges, and hears
// back through events. Its own UI is its own business (the ready-made page in page.ts is one).

export interface PlayerOptions {
  /** Where frames are drawn. Its size in pixels becomes the film's. */
  readonly canvas: HTMLCanvasElement;
  /** The worker script: @tongue/player/worker, bundled together with the film (see README). */
  readonly workerUrl: string | URL;
  /** Frame workers (default: cores − 1, from 2 to 8). */
  readonly workers?: number;
  /** Render scale while playing (default 1); paused frames always render at full size. */
  readonly scale?: number;
}

export interface FilmSource {
  /** URL of the film module (default export: <Film>). */
  readonly film: string;
  /** Base URL of the film's imported assets. */
  readonly assets: string;
  /** A worker script for this film, when it differs from the player's (a new build). */
  readonly worker?: string | URL;
}

export interface PlayerEvents {
  /** The playhead moved. */
  readonly frame: { readonly frame: number };
  readonly load: { readonly info: PlanSummary };
  readonly error: { readonly message: string };
  /** Playback reached the end of the film or of the range. */
  readonly ended: { readonly frame: number };
}

export type PlayerEvent = keyof PlayerEvents;

export interface Pixels {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
}

export interface Player {
  /** Loads a film (again, for live edits: the playhead and range are kept). */
  load(source: FilmSource): Promise<PlanSummary>;
  /** Loads the current film again, bypassing caches. */
  reload(): Promise<PlanSummary>;
  seek(frame: number): void;
  seekSeconds(seconds: number): void;
  play(): void;
  pause(): void;
  /** Playback stays within [from, to] (frames, inclusive). */
  setRange(from: number, to: number): void;
  clearRange(): void;
  setScale(scale: number): void;
  /** One frame's pixels, rendered by a worker (thumbnails, checks). */
  pixels(frame: number, scale?: number): Promise<Pixels>;
  on<E extends PlayerEvent>(event: E, listener: (payload: PlayerEvents[E]) => void): () => void;
  dispose(): void;
  readonly frame: number;
  readonly playing: boolean;
  readonly scale: number;
  readonly info: PlanSummary | null;
  readonly range: { readonly from: number; readonly to: number } | null;
}

interface Slot {
  readonly worker: Worker;
  readonly port: MessagePort;
  ready: boolean;
  busy: boolean;
}

interface Request {
  readonly id: number;
  readonly frame: number;
  readonly scale: number;
  readonly resolve: (pixels: Pixels) => void;
  readonly reject: (error: Error) => void;
}

const defaultWorkers = () => Math.max(2, Math.min(8, (typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 4 : 4) - 1));

export function createPlayer(options: PlayerOptions): Player {
  const canvas = options.canvas;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("The player needs a canvas with a 2D context.");
  const count = Math.max(1, options.workers ?? defaultWorkers());

  const listeners: { readonly [E in PlayerEvent]: Set<(payload: PlayerEvents[E]) => void> } = {
    frame: new Set(), load: new Set(), error: new Set(), ended: new Set(),
  };
  const emit = <E extends PlayerEvent>(event: E, payload: PlayerEvents[E]) => {
    for (const listener of listeners[event]) listener(payload);
  };

  let source: FilmSource | null = null;
  let workerUrl: string | URL = options.workerUrl;
  let info: PlanSummary | null = null;
  let slots: Array<Slot> = [];
  let generation = 0;
  const cache = new FrameCache<ImageBitmap>();
  const inflight = new Map<number, number>();
  const requests: Array<Request> = [];
  const waiting = new Map<number, Request>();
  let nextId = 1;

  let playhead = 0;
  /** What is on the canvas: "frame@scale", so a sharper copy of the same frame is drawn too. */
  let shown = "";
  let playing = false;
  let buffering = false;
  let scale = options.scale ?? 1;
  let range: { from: number; to: number } | null = null;

  // Audio and the clock.
  let audio: AudioBuffer | null = null;
  let audioNeeded = false;
  let mixAsked = false;
  let mixFailed = false;
  let actx: AudioContext | null = null;
  let voice: AudioBufferSourceNode | null = null;
  let clockStart = 0;
  let clockFrom = 0;
  let clockIsAudio = false;
  let raf = 0;

  const fps = () => info?.fps ?? 30;
  const first = () => range?.from ?? 0;
  const last = () => (info ? Math.min(info.length - 1, range?.to ?? info.length - 1) : 0);

  // --- workers ------------------------------------------------------------------------------

  function stopWorkers() {
    for (const slot of slots) {
      slot.port.close();
      slot.worker.terminate();
    }
    slots = [];
    inflight.clear();
    for (const r of waiting.values()) requests.unshift(r);
    waiting.clear();
  }

  function send(slot: Slot, msg: ToWorker) {
    slot.port.postMessage(msg);
  }

  function startWorkers(src: FilmSource, url: string | URL): Promise<PlanSummary> {
    stopWorkers();
    const gen = ++generation;
    return new Promise<PlanSummary>((resolve, reject) => {
      let settled = false;
      for (let i = 0; i < count; i++) {
        const worker = new Worker(url, { type: "module" });
        const channel = new MessageChannel();
        const slot: Slot = { worker, port: channel.port1, ready: false, busy: false };
        slots.push(slot);
        worker.postMessage(null, [channel.port2]);
        worker.addEventListener("error", (e) => {
          if (gen !== generation) return;
          const text = `A frame worker failed to start: ${e.message || "check the worker URL"}`;
          if (!settled) { settled = true; reject(new Error(text)); }
          emit("error", { message: text });
        });
        slot.port.onmessage = (e: MessageEvent) => {
          if (gen !== generation) return;
          const msg = parseFromWorker(e.data);
          if (!msg) return;
          switch (msg.kind) {
            case "ready":
              slot.ready = true;
              if (!settled) { settled = true; resolve(msg.info); }
              pump();
              return;
            case "error": {
              slot.busy = false;
              const request = msg.id === null ? undefined : waiting.get(msg.id);
              if (request) { waiting.delete(request.id); request.reject(new Error(msg.message)); }
              for (const [frame, id] of inflight) if (id === msg.id) inflight.delete(frame);
              if (msg.id === null && !settled) { settled = true; reject(new Error(msg.message)); }
              if (msg.id === null && settled && mixAsked && !audio) {
                // The soundtrack failed: play without it rather than wait for it.
                mixFailed = true;
                if (playing && buffering) tryStart();
              }
              emit("error", { message: msg.message });
              pump();
              return;
            }
            case "mix": {
              slot.busy = false;
              const ac = context();
              if (ac) {
                const buffer = ac.createBuffer(2, Math.max(1, msg.left.length), msg.sampleRate);
                buffer.copyToChannel(new Float32Array(msg.left), 0);
                buffer.copyToChannel(new Float32Array(msg.right), 1);
                audio = buffer;
              }
              if (playing && buffering) tryStart();
              pump();
              return;
            }
            case "frame": {
              slot.busy = false;
              inflight.delete(msg.frame);
              const pixels: Pixels = { width: msg.width, height: msg.height, rgba: msg.rgba };
              const request = waiting.get(msg.id);
              if (request) { waiting.delete(msg.id); request.resolve(pixels); }
              void toBitmap(pixels).then((bitmap) => {
                if (gen !== generation) { bitmap.close(); return; }
                cache.put(msg.frame, bitmap, msg.scale);
                if (playing && buffering) tryStart();
              });
              pump();
              return;
            }
          }
        };
        send(slot, { kind: "init", film: src.film, assets: src.assets });
      }
    });
  }

  function toBitmap(p: Pixels): Promise<ImageBitmap> {
    const buffer = p.rgba.buffer;
    const data = buffer instanceof ArrayBuffer ? new Uint8ClampedArray(buffer, p.rgba.byteOffset, p.rgba.byteLength) : Uint8ClampedArray.from(p.rgba);
    return createImageBitmap(new ImageData(data, p.width, p.height));
  }

  function freeSlot(): Slot | undefined {
    return slots.find((s) => s.ready && !s.busy);
  }

  /** Hands work to idle workers: explicit pixel requests first, then the frames around the playhead. */
  function pump() {
    if (!info) return;
    for (const f of staleFrames(cache.keys(), playhead, fps())) cache.drop(f);
    for (let slot = freeSlot(); slot && requests.length > 0; slot = freeSlot()) {
      const request = requests.shift();
      if (!request) break;
      slot.busy = true;
      waiting.set(request.id, request);
      send(slot, { kind: "frame", id: request.id, frame: request.frame, scale: request.scale });
    }
    if (audioNeeded && !audio && !mixAsked) {
      const slot = freeSlot();
      if (slot) {
        mixAsked = true;
        slot.busy = true;
        send(slot, { kind: "mix" });
      }
    }
    const wants = wantedFrames({ playhead, playing, last: last(), fps: fps(), scale: playing ? scale : 1, ahead: 4 });
    for (const want of wants) {
      if (cache.has(want.frame, want.scale) || inflight.has(want.frame)) continue;
      const slot = freeSlot();
      if (!slot) return;
      slot.busy = true;
      const id = nextId++;
      inflight.set(want.frame, id);
      send(slot, { kind: "frame", id, frame: want.frame, scale: want.scale });
    }
  }

  // --- audio and playback --------------------------------------------------------------------

  function context(): AudioContext | null {
    if (actx) return actx;
    if (typeof AudioContext === "undefined") return null;
    actx = new AudioContext();
    return actx;
  }

  const hasAudioTracks = () => info?.tracks.some((t) => t.kind === "audio" && t.clips.length > 0) ?? false;

  function stopVoice() {
    if (voice) {
      voice.stop();
      voice.disconnect();
      voice = null;
    }
  }

  function now(): number {
    return clockIsAudio && actx ? actx.currentTime : performance.now() / 1000;
  }

  /** Starts the clock once a second or so of frames is ready (and the soundtrack, if the film has one). */
  function tryStart() {
    const ready = bufferedAhead((f) => cache.has(f), playhead, last());
    const needAudio = hasAudioTracks() && !audio && !mixFailed;
    if (needAudio || ready < startBuffer(playhead, last(), fps())) {
      buffering = true;
      return;
    }
    buffering = false;
    const ac = audio ? context() : null;
    clockIsAudio = false;
    if (ac && audio && ac.state !== "closed") {
      void ac.resume();
      voice = ac.createBufferSource();
      voice.buffer = audio;
      voice.connect(ac.destination);
      voice.start(0, playhead / fps());
      clockIsAudio = ac.state === "running";
      if (!clockIsAudio) { stopVoice(); }
    }
    clockFrom = playhead;
    clockStart = now();
  }

  function setPlayhead(frame: number) {
    if (frame === playhead) return;
    playhead = frame;
    emit("frame", { frame });
  }

  function tick() {
    raf = requestAnimationFrame(tick);
    if (!info) return;
    if (playing && !buffering) {
      const f = clockFrame(clockFrom, now() - clockStart, fps());
      if (f >= last()) {
        setPlayhead(last());
        pause();
        emit("ended", { frame: playhead });
      } else if (f !== playhead) {
        setPlayhead(f);
        if (bufferedAhead((x) => cache.has(x), playhead, last()) === 0) {
          stopVoice();
          buffering = true;
        }
        pump();
      }
    } else if (playing && buffering) tryStart();
    const frame = shownFrame((f) => cache.has(f), playhead);
    const entry = frame === null ? undefined : cache.get(frame);
    if (entry && `${frame}@${entry.scale}` !== shown) {
      ctx?.drawImage(entry.value, 0, 0, canvas.width, canvas.height);
      shown = `${frame}@${entry.scale}`;
    }
  }

  function play() {
    if (playing || !info) return;
    if (playhead >= last()) setPlayhead(first());
    playing = true;
    audioNeeded = hasAudioTracks();
    void context()?.resume();
    buffering = true;
    tryStart();
    pump();
  }

  function pause() {
    if (!playing) return;
    playing = false;
    buffering = false;
    stopVoice();
    pump();
  }

  function seek(frame: number) {
    if (!info) { playhead = Math.max(0, Math.round(frame)); return; }
    const was = playing;
    if (was) pause();
    setPlayhead(clampFrame(frame, first(), last()));
    pump();
    if (was) play();
  }

  async function load(src: FilmSource): Promise<PlanSummary> {
    const was = playing;
    pause();
    source = src;
    if (src.worker !== undefined) workerUrl = src.worker;
    cache.clear();
    audio = null;
    mixAsked = false;
    mixFailed = false;
    info = null;
    try {
      const loaded = await startWorkers(src, workerUrl);
      info = loaded;
      if (canvas.width !== loaded.width || canvas.height !== loaded.height) {
        canvas.width = loaded.width;
        canvas.height = loaded.height;
      }
      if (range) range = { from: clampFrame(range.from, 0, loaded.length - 1), to: clampFrame(range.to, 0, loaded.length - 1) };
      playhead = clampFrame(playhead, first(), last());
      shown = "";
      audioNeeded = hasAudioTracks();
      emit("load", { info: loaded });
      pump();
      if (was) play();
      return loaded;
    } catch (e: unknown) {
      const err = e instanceof Error ? e : new Error(String(e));
      emit("error", { message: err.message });
      throw err;
    }
  }

  raf = requestAnimationFrame(tick);

  return {
    load,
    reload() {
      if (!source) return Promise.reject(new Error("Nothing is loaded yet."));
      const bust = `v=${Date.now()}`;
      return load({ ...source, film: `${source.film}${source.film.includes("?") ? "&" : "?"}${bust}` });
    },
    seek,
    seekSeconds: (seconds) => seek(seconds * fps()),
    play,
    pause,
    setRange(from, to) {
      const a = Math.round(Math.min(from, to)), b = Math.round(Math.max(from, to));
      range = { from: Math.max(0, a), to: b };
      seek(playhead);
    },
    clearRange() {
      range = null;
    },
    setScale(next) {
      if (!(next > 0)) return;
      scale = next;
      cache.clear();
      shown = "";
      pump();
    },
    pixels(frame, at = 1) {
      return new Promise<Pixels>((resolve, reject) => {
        requests.push({ id: nextId++, frame: Math.round(frame), scale: at, resolve, reject });
        pump();
      });
    },
    on(event, listener) {
      listeners[event].add(listener);
      return () => { listeners[event].delete(listener); };
    },
    dispose() {
      cancelAnimationFrame(raf);
      pause();
      generation++;
      stopWorkers();
      for (const r of requests) r.reject(new Error("The player was disposed."));
      requests.length = 0;
      cache.clear();
      void actx?.close();
      actx = null;
      for (const set of Object.values(listeners)) set.clear();
    },
    get frame() { return playhead; },
    get playing() { return playing; },
    get scale() { return scale; },
    get info() { return info; },
    get range() { return range; },
  };
}

export { FrameCache } from "./cache.ts";
export { parseFromWorker, parseToWorker, parsePlanSummary, type FromWorker, type ToWorker } from "./protocol.ts";
