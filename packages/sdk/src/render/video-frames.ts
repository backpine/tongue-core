import { join } from "node:path";
import { writeYuvHeader, YUV_HEADER, yuvSize, type VideoFrameRequest, type VideoFrameSource, type VideoInfo } from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";
import { alphaDecoder } from "../import/media.ts";
import { FramePipe } from "./frame-pipe.ts";

// Video frames on a server: ffmpeg decodes each video in order, frame after frame, the way a render
// walks through a film, into a FIFO this process reads (frame-pipe.ts). Each decoder reads a few
// frames ahead while the current one is drawn; a jump restarts it at the new place, a clip playing
// backwards is decoded a window at a time, and a decoder nothing has asked for in a while is closed.
// Decoded frames are kept a few per video, least recently used first out, except that no frame the
// film frame being drawn uses is let go before that film frame is done: one film frame can show
// several frames of one file (two <video>s of it in a scene, one holding its last frame while the
// other plays on, say), and each of them is needed again when the frame is built a second time.
// Frames stay as ffmpeg decodes them, 4:2:0 YUV, read straight in behind the raster's I420 header: the
// raster converts them to RGB itself (the BT.709 arithmetic the player uses), so nothing here touches
// a pixel. Plain TypeScript: this runs in the render loop.
//
// A frame that can't be decoded is never left for the engine to stand a poster in for: the decoder
// says why (ffmpeg's exit and its last words, or where the file ended), and the render fails with
// that (frame.ts). Posters are for the player, while frames are on their way.

export interface VideoFile {
  /** The source file. */
  readonly path: string;
  /** The imported facts: the size frames are decoded at, the frame rate, the frame count. */
  readonly info: VideoInfo;
}

/** Restart instead of reading forward when a jump is longer than this many frames. */
const MAX_SKIP = 90;
/** Frames a video keeps between film frames, the least recently used going first. While a film frame
 *  is drawn every frame it uses stays, however many: it is asked for again by the second
 *  display-list pass (frame.ts). */
const KEEP = 4;
/** Frames a decoder reads ahead of what has been asked for: enough for ffmpeg to work while a frame
 *  is drawn, few enough that a decoder holds little. */
const AHEAD = 3;
/** ffmpeg's threads per decoder. Its default (one per core, each holding frames) makes a 3K screen
 *  recording's decoder a gigabyte or more; two keep it a few hundred megabytes and still decode well
 *  ahead of drawing. */
const DECODER_THREADS = 2;
/** Decoders per video: two, so a transition between two clips of the same file doesn't restart one
 *  decoder back and forth on every frame. */
const LANES = 2;
/** A decoder unused for this many film frames is closed: a video that has left the screen (after a
 *  transition, say) shouldn't keep ffmpeg running. */
const IDLE_FRAMES = 30;
/** Frames decoded at once for a clip playing backwards. Decoding only runs forward, so reverse
 *  playback decodes a window ending at the frame asked for and keeps it all, instead of seeking back
 *  to a keyframe for every frame. */
const REVERSE_WINDOW = 30;
/** A file whose decoding ends cleanly this many frames or fewer before the frame asked for holds
 *  its last frame there: frame counts from probing a variable-rate file can be off by one or two
 *  from what decoding at a fixed rate yields. Further than that, the file is shorter than its
 *  import said, and the render fails. */
const HOLD_LAST = 2;

/** How a decoder's stream ended. */
type Ended = { readonly kind: "clean"; readonly at: number } | { readonly kind: "failed"; readonly code: number; readonly stderr: string };

/** One ffmpeg decoding one video from one place, its frames read ahead into a short queue. */
class Decoder {
  /** The index of the frame `take` returns next. */
  next: number;
  /** The last frame taken, for holding at the very end of a file. */
  last: { readonly index: number; readonly frame: Uint8Array } | null = null;
  /** The film frame (the source's clock) it last served. */
  usedAt: number;
  private readonly ahead: Array<Uint8Array> = [];
  private finished = false;
  private closed = false;
  private wake: (() => void) | null = null;
  private room: (() => void) | null = null;

  private constructor(
    private readonly pipe: FramePipe,
    private readonly proc: Bun.Subprocess<"ignore", "ignore", "pipe">,
    private readonly info: VideoInfo,
    start: number,
    now: number,
  ) {
    this.next = start;
    this.usedAt = now;
    void this.pump();
  }

  static async start(ffmpeg: string, file: VideoFile, from: number, fifo: string, now: number): Promise<Decoder> {
    const { width, height, fps } = file.info;
    const { pipe, proc } = await FramePipe.connect(fifo, (path) => Bun.spawn([
      ffmpeg, "-v", "error", "-threads", String(DECODER_THREADS), "-ss", (from / fps).toFixed(6), ...alphaDecoder(file.info.alpha), "-i", file.path,
      "-map", "0:v:0", "-an", "-vf", `scale=${width}:${height}:flags=bicubic,fps=${fps}`, "-f", "rawvideo", "-pix_fmt", file.info.alpha ? "yuva420p" : "yuv420p", "-y", path,
    ], { stdin: "ignore", stdout: "ignore", stderr: "pipe" }));
    return new Decoder(pipe, proc, file.info, from, now);
  }

  /** Reads frames into the queue while it has room, until the pipe ends. */
  private async pump(): Promise<void> {
    while (!this.closed) {
      if (this.ahead.length >= AHEAD) {
        await new Promise<void>((resolve) => { this.room = resolve; });
        continue;
      }
      // The I420 header, then the planes as ffmpeg writes them: the frame the raster takes.
      const { width, height, alpha } = this.info;
      const frame = new Uint8Array(YUV_HEADER + yuvSize(width, height) + (alpha ? width * height : 0));
      writeYuvHeader(frame, alpha ? "I420A" : "I420", width, height);
      const ok = await this.pipe.read(frame.subarray(YUV_HEADER)).catch(() => false);
      if (!ok || this.closed) break;
      this.ahead.push(frame);
      this.signal("wake");
    }
    this.finished = true;
    this.signal("wake");
  }

  private signal(which: "wake" | "room"): void {
    const resolve = which === "wake" ? this.wake : this.room;
    if (which === "wake") this.wake = null;
    else this.room = null;
    resolve?.();
  }

  /** The next frame (an I420 image), or null when the stream has ended (`ended` says how). */
  async take(): Promise<Uint8Array | null> {
    while (this.ahead.length === 0 && !this.finished) await new Promise<void>((resolve) => { this.wake = resolve; });
    const frame = this.ahead.shift();
    this.signal("room");
    if (!frame) return null;
    this.last = { index: this.next, frame };
    this.next++;
    return frame;
  }

  /** Once `take` has returned null: whether ffmpeg finished the file or failed. ffmpeg runs with
   *  `-v error`, so its stderr is short and only read here, after the end. */
  async ended(): Promise<Ended> {
    const [code, stderr] = await Promise.all([this.proc.exited, new Response(this.proc.stderr).text()]);
    return code === 0 ? { kind: "clean", at: this.next } : { kind: "failed", code, stderr };
  }

  async close(): Promise<void> {
    this.closed = true;
    if (this.proc.exitCode === null) this.proc.kill("SIGKILL");
    this.signal("room");
    await this.pipe.close();
    await this.proc.exited.catch(() => undefined);
  }
}

/** The end of ffmpeg's stderr, on one line. */
const lastWords = (stderr: string): string => stderr.trim().split(/\r?\n/).slice(-4).join(" | ") || "it printed nothing";

export class FfmpegVideoFrames implements VideoFrameSource {
  /** Decoders started (one per video per seek), and frames decoded only to reach another. */
  readonly counts = { starts: 0, skipped: 0 };
  private readonly decoders = new Map<string, Array<Decoder>>();
  /** Decoded frames by asset name, then by index, each video's least recently used first. */
  private readonly frames = new Map<string, Map<number, Uint8Array>>();
  /** How many frames each video keeps: KEEP, or a reverse window while one plays backwards. */
  private readonly capacity = new Map<string, number>();
  /** The frames the film frame being drawn has asked for or read, by asset name: none of them is
   *  let go before `tick()`. */
  private readonly inUse = new Map<string, Set<number>>();
  /** Why a video's frames stopped coming, by asset name. */
  private readonly problems = new Map<string, string>();
  /** Where a video's decoding ended cleanly: the first frame past its end, and its last frame. */
  private readonly ends = new Map<string, { readonly at: number; readonly last: { readonly index: number; readonly frame: Uint8Array } | null }>();
  /** Film frames drawn: what idle decoders are measured against. */
  private now = 0;
  private fifos = 0;

  /** `dir` is where the decoders' FIFOs go (the render's work folder). */
  constructor(private readonly ffmpeg: string, private readonly dir: string, private readonly fileOf: (asset: VideoAsset) => VideoFile | null) {}

  /** Decodes the frames a film frame needs; call before rendering it. They stay until `tick()`. */
  async prefetch(requests: ReadonlyArray<VideoFrameRequest>): Promise<void> {
    // All of them are in use before any is decoded, so decoding one never lets another go.
    for (const r of requests) this.use(r.asset.name, r.frame);
    for (const r of requests) await this.decode(r.asset, r.frame);
  }

  /** A decoded frame, or null. A frame read here is in use by the film frame being drawn. */
  frame(asset: VideoAsset, index: number): Uint8Array | null {
    const frame = this.frames.get(asset.name)?.get(index) ?? null;
    if (frame) this.use(asset.name, index);
    return frame;
  }

  /** Why frame `index` of `asset` couldn't be decoded, after a prefetch left it missing. */
  explain(asset: VideoAsset, index: number): string {
    return this.problems.get(asset.name) ?? `Video "${asset.name}": frame ${index} wasn't decoded.`;
  }

  /** Decoders running now, across every video. */
  active(): number {
    let n = 0;
    for (const lanes of this.decoders.values()) n += lanes.length;
    return n;
  }

  /** A film frame is done: the frames it used may go again, each video back to what it keeps, and
   *  decoders no frame has used for a while are closed. */
  async tick(): Promise<void> {
    this.now++;
    this.inUse.clear();
    for (const name of this.frames.keys()) this.trim(name);
    for (const [name, lanes] of this.decoders) {
      const idle = lanes.filter((d) => this.now - d.usedAt > IDLE_FRAMES);
      if (idle.length === 0) continue;
      this.decoders.set(name, lanes.filter((d) => !idle.includes(d)));
      await Promise.all(idle.map((d) => d.close()));
    }
  }

  private async decode(asset: VideoAsset, index: number): Promise<void> {
    const kept = this.frames.get(asset.name) ?? new Map<number, Uint8Array>();
    this.frames.set(asset.name, kept);
    if (kept.has(index)) return;
    const file = this.fileOf(asset);
    if (!file) {
      this.problems.set(asset.name, `Video "${asset.name}" has no imported facts (its info.json) or no file to decode.`);
      return;
    }
    const keep = (at: number, frame: Uint8Array) => {
      kept.set(at, frame);
      this.trim(asset.name);
    };
    // Past where the file was found to end: hold its last frame just past it, or say it's short.
    const end = this.ends.get(asset.name);
    if (end && index >= end.at) {
      if (end.last && index - end.last.index <= HOLD_LAST) keep(index, end.last.frame);
      else this.problems.set(asset.name, `Video "${asset.name}": ${file.path} has no frame ${index}: it ends ${end.last ? `after frame ${end.last.index}` : `before frame ${end.at}`}, though its import counted ${file.info.frames} frames at ${file.info.fps} fps. Was the file replaced or cut short since it was imported?`);
      return;
    }
    // A clip playing backwards asked for the frame after this one last: decode a window up to here.
    const backwards = kept.has(index + 1);
    const from = backwards ? Math.max(0, index - REVERSE_WINDOW + 1) : index;
    const decoder = await this.decoderFor(asset.name, file, from, index);
    const windowFrom = backwards ? Math.max(from, decoder.next) : null;
    this.capacity.set(asset.name, windowFrom === null ? KEEP : Math.max(KEEP, REVERSE_WINDOW));
    while (decoder.next <= index) {
      const at = decoder.next;
      const frame = await decoder.take();
      if (frame) {
        if (at === index || (windowFrom !== null && at >= windowFrom)) keep(at, frame);
        else this.counts.skipped++;
        continue;
      }
      const ended = await decoder.ended();
      // The decoder is spent either way; a later request starts a new one.
      await this.retire(asset.name, decoder);
      if (ended.kind === "failed") {
        this.problems.set(asset.name, `Video "${asset.name}": ffmpeg couldn't decode ${file.path} (exit ${ended.code}): ${lastWords(ended.stderr)}`);
        return;
      }
      // A decoder started past the end reads nothing: what an earlier one found still holds.
      const known = this.ends.get(asset.name);
      if (!known || ended.at < known.at || (decoder.last && !known.last)) this.ends.set(asset.name, { at: ended.at, last: decoder.last });
      return this.decode(asset, index);
    }
  }

  /** Marks a frame in use by the film frame being drawn, and, if it is decoded, its video's most
   *  recently used. */
  private use(name: string, index: number): void {
    const inUse = this.inUse.get(name) ?? new Set<number>();
    this.inUse.set(name, inUse.add(index));
    const kept = this.frames.get(name);
    const frame = kept?.get(index);
    if (!kept || !frame) return;
    kept.delete(index);
    kept.set(index, frame);
  }

  /** Lets a video's least recently used frames go while it holds more than it keeps, passing over
   *  any the film frame being drawn uses: for one film frame a video can hold more. */
  private trim(name: string): void {
    const kept = this.frames.get(name);
    if (!kept) return;
    const cap = this.capacity.get(name) ?? KEEP;
    const inUse = this.inUse.get(name);
    for (const index of kept.keys()) {
      if (kept.size <= cap) return;
      if (!inUse?.has(index)) kept.delete(index);
    }
  }

  /** The decoder to read `index` from: the lane positioned before it (within MAX_SKIP), or a new one
   *  started at `from`, replacing the lane used least recently when both are taken. */
  private async decoderFor(name: string, file: VideoFile, from: number, index: number): Promise<Decoder> {
    const lanes = this.decoders.get(name) ?? [];
    const ready = lanes
      .filter((d) => d.next <= index && index <= d.next + MAX_SKIP && (from === index || d.next <= from))
      .sort((a, b) => b.next - a.next)[0];
    if (ready) {
      ready.usedAt = this.now;
      return ready;
    }
    if (lanes.length >= LANES) {
      const oldest = [...lanes].sort((a, b) => a.usedAt - b.usedAt)[0];
      if (oldest) await this.retire(name, oldest);
    }
    const started = await Decoder.start(this.ffmpeg, file, from, join(this.dir, `video-${process.pid}-${this.fifos++}.fifo`), this.now);
    this.decoders.set(name, [...(this.decoders.get(name) ?? []), started]);
    this.counts.starts++;
    return started;
  }

  private async retire(name: string, decoder: Decoder): Promise<void> {
    this.decoders.set(name, (this.decoders.get(name) ?? []).filter((d) => d !== decoder));
    await decoder.close();
  }

  async close(): Promise<void> {
    const all = [...this.decoders.values()].flat();
    this.decoders.clear();
    await Promise.all(all.map((d) => d.close()));
  }
}
