import { encodeQoi, type VideoFrameRequest, type VideoFrameSource, type VideoInfo } from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";

// Video frames on a server: ffmpeg decodes each video in order, frame after frame, the way a render
// walks through a film; jumping (a new segment, a reversed clip) restarts its decoder at the new
// place. Frames are kept as QOI for the raster. Plain TypeScript: this runs in the render loop.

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

class Decoder {
  /** Bytes read past the end of the last frame (the start of the next one). */
  private leftover: Uint8Array = new Uint8Array(0);
  /** The index of the frame the next read returns. */
  next: number;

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

  /** The next frame's RGBA, or null when the file has ended. Chunks are copied once, into place. */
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
    this.next++;
    return frame;
  }

  close(): void {
    if (this.proc.exitCode === null) this.proc.kill();
  }
}

export class FfmpegVideoFrames implements VideoFrameSource {
  private readonly decoders = new Map<string, Decoder>();
  private readonly frames = new Map<string, Map<number, Uint8Array>>();

  constructor(private readonly ffmpeg: string, private readonly fileOf: (asset: VideoAsset) => VideoFile | null) {}

  /** Decodes the frames a film frame needs; call before rendering it. */
  async prefetch(requests: ReadonlyArray<VideoFrameRequest>): Promise<void> {
    for (const r of requests) await this.decode(r.asset, r.frame);
  }

  frame(asset: VideoAsset, index: number): Uint8Array | null {
    return this.frames.get(asset.name)?.get(index) ?? null;
  }

  private async decode(asset: VideoAsset, index: number): Promise<void> {
    const kept = this.frames.get(asset.name) ?? new Map<number, Uint8Array>();
    this.frames.set(asset.name, kept);
    if (kept.has(index)) return;
    const file = this.fileOf(asset);
    if (!file) return;
    let decoder = this.decoders.get(asset.name);
    if (!decoder || index < decoder.next || index > decoder.next + MAX_SKIP) {
      decoder?.close();
      decoder = Decoder.start(this.ffmpeg, file, index);
      this.decoders.set(asset.name, decoder);
    }
    while (decoder.next <= index) {
      const at = decoder.next;
      const rgba = await decoder.read();
      if (!rgba) break;
      if (at === index) {
        kept.set(at, encodeQoi({ width: file.info.width, height: file.info.height, data: rgba }));
        for (const old of kept.keys()) if (kept.size > KEEP) kept.delete(old);
      }
    }
  }

  close(): void {
    for (const d of this.decoders.values()) d.close();
    this.decoders.clear();
  }
}
