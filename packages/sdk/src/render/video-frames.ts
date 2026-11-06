import { encodeQoi, type VideoFrameRequest, type VideoFrameSource, type VideoInfo } from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";

// Video frames on a server: ffmpeg decodes each video in order, frame after frame, the way a render
// walks through a film; jumping (a new segment, a reversed clip) restarts its decoder at the new
// place. Frames are kept as QOI for the raster. Plain TypeScript: this runs in the render loop.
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
/** Frames kept per video. */
const KEEP = 12;
/** A file whose decoding ends cleanly this many frames or fewer before the frame asked for holds
 *  its last frame there: frame counts from probing a variable-rate file can be off by one or two
 *  from what decoding at a fixed rate yields. Further than that, the file is shorter than its
 *  import said, and the render fails. */
const HOLD_LAST = 2;

/** How a decoder's stream ended. */
type Ended = { readonly kind: "clean"; readonly at: number } | { readonly kind: "failed"; readonly code: number; readonly stderr: string };

class Decoder {
  /** Bytes read past the end of the last frame (the start of the next one). */
  private leftover: Uint8Array = new Uint8Array(0);
  /** The index of the frame the next read returns. */
  next: number;
  /** The last frame read, for holding at the very end of a file. */
  last: { readonly index: number; readonly rgba: Uint8Array } | null = null;

  private constructor(
    private readonly proc: Bun.Subprocess<"ignore", "pipe", "pipe">,
    private readonly reader: ReadableStreamDefaultReader<Uint8Array>,
    private readonly frameBytes: number,
    start: number,
  ) {
    this.next = start;
  }

  static start(ffmpeg: string, file: VideoFile, from: number): Decoder {
    const { width, height, fps } = file.info;
    const proc = Bun.spawn([
      ffmpeg, "-v", "error", "-ss", (from / fps).toFixed(6), "-i", file.path,
      "-an", "-vf", `scale=${width}:${height}:flags=bicubic,fps=${fps}`, "-f", "rawvideo", "-pix_fmt", "rgba", "-",
    ], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
    return new Decoder(proc, proc.stdout.getReader(), width * height * 4, from);
  }

  /** The next frame's RGBA, or null when the stream has ended (`ended` says how). Chunks are
   *  copied once, into place. */
  async read(): Promise<Uint8Array | null> {
    const frame = new Uint8Array(this.frameBytes);
    let filled = Math.min(this.leftover.length, this.frameBytes);
    frame.set(this.leftover.subarray(0, filled));
    this.leftover = this.leftover.subarray(filled);
    while (filled < this.frameBytes) {
      const { done, value } = await this.reader.read();
      if (done) return null;
      const n = Math.min(value.length, this.frameBytes - filled);
      frame.set(value.subarray(0, n), filled);
      filled += n;
      if (n < value.length) this.leftover = value.subarray(n);
    }
    this.last = { index: this.next, rgba: frame };
    this.next++;
    return frame;
  }

  /** Once `read` has returned null: whether ffmpeg finished the file or failed. ffmpeg runs with
   *  `-v error`, so its stderr is short and only read here, after the end. */
  async ended(): Promise<Ended> {
    const [code, stderr] = await Promise.all([this.proc.exited, new Response(this.proc.stderr).text()]);
    return code === 0 ? { kind: "clean", at: this.next } : { kind: "failed", code, stderr };
  }

  close(): void {
    if (this.proc.exitCode === null) this.proc.kill();
  }
}

/** The end of ffmpeg's stderr, on one line. */
const lastWords = (stderr: string): string => stderr.trim().split("\n").slice(-4).join(" | ") || "it printed nothing";

export class FfmpegVideoFrames implements VideoFrameSource {
  private readonly decoders = new Map<string, Decoder>();
  private readonly frames = new Map<string, Map<number, Uint8Array>>();
  /** Why a video's frames stopped coming, by asset name. */
  private readonly problems = new Map<string, string>();
  /** Where a video's decoding ended cleanly: the first frame past its end, and its last frame. */
  private readonly ends = new Map<string, { readonly at: number; readonly last: { readonly index: number; readonly rgba: Uint8Array } | null }>();

  constructor(private readonly ffmpeg: string, private readonly fileOf: (asset: VideoAsset) => VideoFile | null) {}

  /** Decodes the frames a film frame needs; call before rendering it. */
  async prefetch(requests: ReadonlyArray<VideoFrameRequest>): Promise<void> {
    for (const r of requests) await this.decode(r.asset, r.frame);
  }

  frame(asset: VideoAsset, index: number): Uint8Array | null {
    return this.frames.get(asset.name)?.get(index) ?? null;
  }

  /** Why frame `index` of `asset` couldn't be decoded, after a prefetch left it missing. */
  explain(asset: VideoAsset, index: number): string {
    return this.problems.get(asset.name) ?? `Video "${asset.name}": frame ${index} wasn't decoded.`;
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
    const keep = (at: number, rgba: Uint8Array) => {
      kept.set(at, encodeQoi({ width: file.info.width, height: file.info.height, data: rgba }));
      for (const old of kept.keys()) if (kept.size > KEEP) kept.delete(old);
    };
    // Past where the file was found to end: hold its last frame just past it, or say it's short.
    const end = this.ends.get(asset.name);
    if (end && index >= end.at) {
      if (end.last && index - end.last.index <= HOLD_LAST) keep(index, end.last.rgba);
      else this.problems.set(asset.name, `Video "${asset.name}": ${file.path} has no frame ${index}: it ends ${end.last ? `after frame ${end.last.index}` : `before frame ${end.at}`}, though its import counted ${file.info.frames} frames at ${file.info.fps} fps. Was the file replaced or cut short since it was imported?`);
      return;
    }
    let decoder = this.decoders.get(asset.name);
    if (!decoder || index < decoder.next || index > decoder.next + MAX_SKIP) {
      decoder?.close();
      decoder = Decoder.start(this.ffmpeg, file, index);
      this.decoders.set(asset.name, decoder);
    }
    while (decoder.next <= index) {
      const at = decoder.next;
      const rgba = await decoder.read();
      if (rgba) {
        if (at === index) keep(at, rgba);
        continue;
      }
      const ended = await decoder.ended();
      // The decoder is spent either way; a later request starts a new one.
      this.decoders.delete(asset.name);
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

  close(): void {
    for (const d of this.decoders.values()) d.close();
    this.decoders.clear();
  }
}
