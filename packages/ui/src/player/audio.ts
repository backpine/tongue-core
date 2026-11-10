import type { MixResult } from "./pool.ts";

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
const LEAD = 0.05;
/** How far ahead of the audio clock sound is put on it, in chunks: later chunks wait for later ticks
 *  (and are mixed only as they near). */
const HORIZON_CHUNKS = 1.5;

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
    const when = o.startTime + Math.max(0, at);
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
  private playing: { readonly frame: number; readonly time: number; readonly sources: Array<AudioBufferSourceNode>; next: number } | null = null;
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

  /** Mixes the chunks from `frame` on that aren't mixed yet. */
  prepare(frame: number): void {
    const first = this.chunkOf(frame);
    for (let k = first; k < first + this.ahead && k * this.size < this.options.length; k++) void this.load(k);
  }

  /** Starts sound at `frame`, at audio time `time` (from clock()). */
  start(frame: number, time: number): void {
    this.stop();
    const ctx = this.context;
    if (!ctx || ctx.state !== "running") return;
    this.playing = { frame, time: time + LEAD, sources: [], next: this.chunkOf(frame) };
    this.schedule();
  }

  /** Schedules the chunks that are mixed and due (`dueChunks`); call it every tick while playing. */
  schedule(): void {
    const p = this.playing, ctx = this.context, gain = this.gain;
    if (!p || !ctx || !gain) return;
    this.prepare(p.next * this.size);
    const due = dueChunks({
      next: p.next, size: this.size, fps: this.options.fps, length: this.options.length, startFrame: p.frame, startTime: p.time,
      now: ctx.currentTime, horizon: (this.size / this.options.fps) * HORIZON_CHUNKS, mixed: (chunk) => this.chunks.has(chunk),
    });
    for (const { chunk, when, offset } of due) {
      const buffer = this.chunks.get(chunk);
      if (!buffer) return;
      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(gain);
      if (offset < buffer.duration) source.start(Math.max(when, ctx.currentTime), offset);
      p.sources.push(source);
      p.next = chunk + 1;
    }
  }

  stop(): void {
    if (!this.playing) return;
    for (const s of this.playing.sources) {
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
    void this.context?.close();
    this.context = null;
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
