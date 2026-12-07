/// <reference path="./signalsmith-stretch.d.ts" />
import type { MixResult } from "./pool.ts";
import type { StretchNode } from "signalsmith-stretch";

// The soundtrack, a chunk at a time. Chunks are a fixed number of frames on a grid (chunk k is
// frames [k·n, (k+1)·n)), mixed by the soundtrack's worker a few ahead of the playhead and kept
// for a while, so an hour-long film never has its whole mix in memory. While playing, each chunk
// is scheduled on the Web Audio clock where it belongs; the video keeps time with that clock when
// it is running, so picture and sound stay together however long the film is.

export interface SoundtrackOptions {
  readonly fps: number;
  /** The film's length in frames. */
  readonly length: number;
  /** Mixes frames [from, to). */
  readonly mix: (from: number, to: number, signal: AbortSignal) => Promise<MixResult>;
  /** Frames per chunk (default 5 seconds). */
  readonly chunk?: number;
  /** Chunks kept mixed ahead of the playhead (default 3). */
  readonly ahead?: number;
}

/** Chunks kept around (about a minute at 5 s each), the most recently used. */
const KEPT = 12;
/** Seconds between asking to start and the first sample, so the start is never late. */
export const AUDIO_START_LEAD = 0.05;
/** How far ahead of the audio clock sound is put on it, in chunks: later chunks wait for later ticks
 *  (and are mixed only as they near). */
const HORIZON_CHUNKS = 1.5;
const STRETCH_INIT_MS = 2500;
// Short windows reduce the smearing of consonants and other transients at preview speeds.
const PREVIEW_STRETCH = { blockMs: 48, intervalMs: 12, splitComputation: true };

type Stretch = { readonly node: StretchNode; readonly latency: number };
type StretchState = { readonly kind: "idle" | "loading" | "unavailable" } | { readonly kind: "ready"; readonly stretch: Stretch };

interface Playback {
  readonly frame: number;
  readonly time: number;
  readonly rate: number;
  readonly sources: Set<AudioBufferSourceNode>;
  stretch: { readonly stretch: Stretch; readonly gate: GainNode; readonly origin: number; dropped: number } | null;
  next: number;
}

/** A chunk to put on the audio clock: when it starts, and how far into it (the chunk playback started in starts part way). */
export interface DueChunk {
  readonly chunk: number;
  readonly when: number;
  readonly offset: number;
}

export interface DueOptions {
  /** The first chunk not yet on the clock. */
  readonly next: number;
  /** Frames per chunk, frames a second, and the film's length in frames. */
  readonly size: number;
  readonly fps: number;
  readonly length: number;
  /** Playback started at this frame, at this time on the audio clock. */
  readonly startFrame: number;
  readonly startTime: number;
  /** The audio clock now, and how far ahead of it (seconds) sound may be put. */
  readonly now: number;
  readonly horizon: number;
  readonly rate?: number;
  readonly mixed: (chunk: number) => boolean;
}

/**
 * The chunks to put on the audio clock now, in order from `next`: each one mixed, starting no further
 * than `horizon` seconds ahead of the clock. It stops at the first chunk still being mixed (it is on
 * its way) or too far ahead (a later tick takes it), and at the end of the film. Pure.
 */
export function dueChunks(o: DueOptions): ReadonlyArray<DueChunk> {
  const due: Array<DueChunk> = [];
  for (let chunk = o.next; chunk * o.size < o.length && o.mixed(chunk); chunk++) {
    // Seconds after the start frame this chunk begins (negative for the chunk the start is in).
    const at = (chunk * o.size - o.startFrame) / o.fps;
    const when = o.startTime + Math.max(0, at) / (o.rate ?? 1);
    if (when - o.now > o.horizon) break;
    due.push({ chunk, when, offset: Math.max(0, -at) });
  }
  return due;
}

export class Soundtrack {
  private context: AudioContext | null = null;
  private readonly chunks = new Map<number, AudioBuffer>();
  private readonly mixing = new Map<number, Promise<AudioBuffer | null>>();
  private readonly controllers = new Map<number, AbortController>();
  private playing: Playback | null = null;
  private stretchState: StretchState = { kind: "idle" };
  private stretchTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly size: number;
  private readonly ahead: number;
  private volume = 1;
  private gain: GainNode | null = null;
  private generation = 0;

  constructor(private readonly options: SoundtrackOptions) {
    this.size = Math.max(1, Math.round(options.chunk ?? options.fps * 5));
    this.ahead = Math.max(1, options.ahead ?? 3);
  }

  /** The audio clock in seconds, when it is running (it runs only after a user gesture). */
  clock(): number | null {
    const ctx = this.context;
    return ctx && ctx.state === "running" ? ctx.currentTime : null;
  }

  /** Creates or resumes the audio context; call it from a click or key press. */
  wake(): void {
    if (!this.context) {
      this.context = new AudioContext({ sampleRate: 48000, latencyHint: "interactive" });
      this.gain = this.context.createGain();
      this.gain.gain.value = this.volume;
      this.gain.connect(this.context.destination);
    }
    if (this.context.state === "suspended") void this.context.resume();
  }

  setVolume(volume: number): void {
    this.volume = Math.max(0, Math.min(1, volume));
    if (this.gain) this.gain.gain.value = this.volume;
  }

  /** Whether the chunk under `frame` is mixed (playback waits for it when there is a clock). */
  ready(frame: number): boolean {
    return this.chunks.has(this.chunkOf(frame));
  }

  readyThrough(from: number, to: number): boolean {
    for (let k = this.chunkOf(from); k <= this.chunkOf(to); k++) {
      if (!this.chunks.has(k)) return false;
    }
    return true;
  }

  /** Let the pitch processor read and pre-roll before either clock starts. */
  startDelay(rate: number): number {
    const stretch = this.stretchAt(rate);
    return stretch ? AUDIO_START_LEAD + stretch.latency : AUDIO_START_LEAD;
  }

  readAhead(rate: number): number {
    return Math.ceil((this.stretchAt(rate)?.latency ?? 0) * this.options.fps * rate);
  }

  /** Audio needed to restart the clock, including the pitch processor's pre-roll. */
  startAhead(rate: number): number {
    return Math.ceil(this.options.fps * rate) + this.readAhead(rate);
  }

  canStart(rate: number): boolean {
    return rate === 1 || this.stretchState.kind === "ready" || this.stretchState.kind === "unavailable";
  }

  /** Mixes the chunks from `frame` on that aren't mixed yet. */
  prepare(frame: number, rate = 1): void {
    if (rate !== 1 && this.context && this.stretchState.kind === "idle") this.initStretch(this.context);
    const first = this.chunkOf(frame);
    const count = Math.min(KEPT - 1, this.ahead + Math.max(0, Math.ceil(rate - 1)));
    // A small media window can fit just one chunk. Near its end the clock already
    // needs the next one, including when a seek lands immediately before the boundary.
    const last = Math.max(first + count - 1, this.chunkOf(frame + this.startAhead(rate)));
    for (let k = first; k <= last && k * this.size < this.options.length; k++) void this.load(k);
  }

  /** Starts sound at `frame`, at audio time `time` (from clock()). */
  start(frame: number, time: number, rate = 1): void {
    this.stop();
    const ctx = this.context, gain = this.gain;
    if (!ctx || !gain || ctx.state !== "running") return;
    const chunk = this.chunkOf(frame);
    const start = time + this.startDelay(rate);
    const stretch = this.stretchAt(rate);
    const gate = stretch ? ctx.createGain() : null;
    this.playing = { frame, time: start, rate, sources: new Set(), next: chunk,
      stretch: stretch && gate ? { stretch, gate, origin: chunk, dropped: chunk } : null };
    if (stretch && gate) {
      gate.gain.setValueAtTime(0, ctx.currentTime);
      gate.gain.setValueAtTime(1, start);
      stretch.node.connect(gate).connect(gain);
    }
    this.schedule();
    if (stretch) this.send(stretch, stretch.node.schedule({ active: true, output: start, input: (frame - chunk * this.size) / this.options.fps, rate, semitones: 0 }));
  }

  /** Schedules the chunks that are mixed and due (`dueChunks`); call it every tick while playing. */
  schedule(): void {
    const p = this.playing, ctx = this.context, gain = this.gain;
    if (!p || !ctx || !gain) return;
    const frame = p.frame + Math.max(0, ctx.currentTime - p.time) * this.options.fps * p.rate;
    if (p.stretch) {
      if (this.stretchAt(p.rate) === p.stretch.stretch) return this.stream(p, p.stretch, frame);
      p.stretch.gate.disconnect();
      p.stretch = null;
      p.next = this.chunkOf(frame);
    }
    const due = dueChunks({
      next: p.next, size: this.size, fps: this.options.fps, length: this.options.length, startFrame: p.frame, startTime: p.time,
      now: ctx.currentTime, horizon: (this.size / this.options.fps) * HORIZON_CHUNKS, rate: p.rate, mixed: (chunk) => this.chunks.has(chunk),
    });
    for (const { chunk, when, offset } of due) {
      const buffer = this.chunks.get(chunk);
      if (!buffer) return;
      p.next = chunk + 1;
      const at = ctx.currentTime;
      const skip = offset + Math.max(0, at - when) * p.rate;
      if (skip >= buffer.duration) continue;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.playbackRate.value = p.rate;
      source.connect(gain);
      source.onended = () => { p.sources.delete(source); source.disconnect(); };
      p.sources.add(source);
      source.start(Math.max(when, at), skip);
    }
  }

  stop(): void {
    if (!this.playing) return;
    const active = this.playing.stretch;
    if (active) {
      active.gate.disconnect();
      const { stretch } = active;
      if (this.stretchAt(this.playing.rate) === stretch) {
        stretch.node.disconnect();
        this.send(stretch, stretch.node.schedule({ active: false }));
        this.send(stretch, stretch.node.dropBuffers());
      }
    }
    for (const s of this.playing.sources) {
      s.onended = null;
      try { s.stop(); } catch { /* never started */ }
      s.disconnect();
    }
    this.playing = null;
  }

  /** The film changed: forget every chunk. */
  reset(): void {
    this.stop();
    this.chunks.clear();
    this.mixing.clear();
    for (const controller of this.controllers.values()) controller.abort();
    this.controllers.clear();
    this.generation++;
  }

  dispose(): void {
    this.reset();
    if (this.stretchTimeout !== null) clearTimeout(this.stretchTimeout);
    if (this.stretchState.kind === "ready") this.stretchState.stretch.node.port.close();
    this.stretchState = { kind: "unavailable" };
    void this.context?.close();
    this.context = null;
  }

  private stretchAt(rate: number): Stretch | null {
    return rate !== 1 && this.stretchState.kind === "ready" ? this.stretchState.stretch : null;
  }

  private initStretch(context: AudioContext): void {
    this.stretchState = { kind: "loading" };
    this.stretchTimeout = setTimeout(() => { this.stretchState = { kind: "unavailable" }; }, STRETCH_INIT_MS);
    void import("signalsmith-stretch").then(async ({ default: createStretch }) => {
      const node = await createStretch(context);
      if (this.stretchState.kind !== "loading") return node.port.close();
      await node.configure(PREVIEW_STRETCH);
      const stretch = { node, latency: await node.latency() };
      if (this.stretchState.kind !== "loading") return node.port.close();
      if (this.stretchTimeout !== null) clearTimeout(this.stretchTimeout);
      this.stretchTimeout = null;
      node.addEventListener("processorerror", () => this.loseStretch(stretch));
      this.stretchState = { kind: "ready", stretch };
    }).catch(() => {
      if (this.stretchTimeout !== null) clearTimeout(this.stretchTimeout);
      this.stretchTimeout = null;
      this.stretchState = { kind: "unavailable" };
    });
  }

  private loseStretch(stretch: Stretch): void {
    if (this.stretchState.kind !== "ready" || this.stretchState.stretch !== stretch) return;
    this.stretchState = { kind: "unavailable" };
    stretch.node.disconnect();
    stretch.node.port.close();
  }

  private send(stretch: Stretch, request: Promise<unknown>): void {
    void request.catch(() => this.loseStretch(stretch));
  }

  private stream(p: Playback, active: NonNullable<Playback["stretch"]>, frame: number): void {
    const { stretch, origin } = active;
    const chunk = this.chunkOf(frame);
    const until = this.chunkOf(frame + this.options.fps * p.rate * 1.5);
    while (p.next <= until) {
      const buffer = this.chunks.get(p.next);
      if (!buffer) break;
      const left = own(buffer.getChannelData(0)), right = own(buffer.getChannelData(1));
      this.send(stretch, stretch.node.addBuffers([left, right], [left.buffer, right.buffer]));
      p.next++;
    }
    const keep = Math.max(origin, chunk - 1);
    if (keep > active.dropped) {
      active.dropped = keep;
      this.send(stretch, stretch.node.dropBuffers((keep - origin) * this.size / this.options.fps));
    }
  }

  private chunkOf(frame: number): number {
    return Math.max(0, Math.floor(frame / this.size));
  }

  private load(k: number): Promise<AudioBuffer | null> {
    const known = this.chunks.get(k);
    if (known) {
      // Most recently used goes last, so the oldest is dropped first.
      this.chunks.delete(k);
      this.chunks.set(k, known);
      return Promise.resolve(known);
    }
    const pending = this.mixing.get(k);
    if (pending) return pending;
    const generation = this.generation;
    const from = k * this.size, to = Math.min(this.options.length, from + this.size);
    const controller = new AbortController();
    this.controllers.set(k, controller);
    const job = this.options.mix(from, to, controller.signal).then(
      (mixed) => {
        if (generation !== this.generation) return null;
        this.mixing.delete(k); this.controllers.delete(k);
        const buffer = new AudioBuffer({ numberOfChannels: 2, length: Math.max(1, mixed.left.length), sampleRate: mixed.sampleRate });
        buffer.copyToChannel(own(mixed.left), 0);
        buffer.copyToChannel(own(mixed.right), 1);
        this.chunks.set(k, buffer);
        while (this.chunks.size > KEPT) {
          const oldest = this.chunks.keys().next();
          if (oldest.done) break;
          this.chunks.delete(oldest.value);
        }
        return buffer;
      },
      () => {
        if (generation === this.generation) { this.mixing.delete(k); this.controllers.delete(k); }
        return null;
      },
    );
    this.mixing.set(k, job);
    return job;
  }
}

/** copyToChannel wants an ArrayBuffer-backed array. */
function own(data: Float32Array): Float32Array<ArrayBuffer> {
  const copy = new Float32Array(data.length);
  copy.set(data);
  return copy;
}
