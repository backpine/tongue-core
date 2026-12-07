import { demuxMp4, encodeQoi, packedPlanes, sampleData, writeYuvHeader, YUV_HEADER, yuvImageLayout, yuvSize, type Mp4Video, type ProxyInfo } from "@tongue-core/engine";
import { CANCELLED_PREVIEW, type Epoch } from "./protocol.ts";

// Video frames from proxies, decoded with WebCodecs: one decoder per video, used by every frame
// worker, so playback decodes each frame once and in order. A frame comes from the keyframe before
// it (at most a second's decoding), or, when it follows the last one asked for, by decoding on from
// there. Decoded planes are copied straight into a YUV image (the raster converts it, with the same
// integer arithmetic everywhere), and the newest are kept in a ring while the playhead is near them.

export interface DecodedFrame {
  readonly width: number;
  readonly height: number;
  /** A YUV image (encodeYuvImage's layout), or QOI for frames a browser gives in another format. */
  readonly image: Uint8Array;
}

/** Bytes of decoded frames kept per video (about a dozen 720p frames). */
const RING_BYTES = 48 * 1024 * 1024;
/** Decode on from the last frame, rather than from a keyframe, when the next is this close ahead. */
const FORWARD = 45;
/** Decoding on, the frames passed on the way are kept too, up to these many before the one asked
 *  for (frame workers drawing playback ask for neighbouring frames in any order). After a jump only
 *  the frame itself is kept: the ones before it would only delay it. */
const KEEP_BEHIND = 8;
/** How long to wait for a segment the player hasn't sent yet, and for a frame to come out. */
const SEGMENT_WAIT_MS = 120_000;
const OUTPUT_WAIT_MS = 40;

export class VideoError extends Error {
  override readonly name = "VideoError";
}

// The proxy encodes its grayscale matte as BT.709 limited-range luma.
const opacity = Uint8Array.from({ length: 256 }, (_, y) => Math.max(0, Math.min(255, Math.round((y - 16) * 255 / 219))));

/** Recover the visible I420 image and its full-range alpha from the two halves of one sample. */
export function unpackAlphaProxy(format: "I420" | "NV12", width: number, rows: number, packed: Uint8Array): DecodedFrame {
  const area = rows * width, quarter = area / 4;
  const image = new Uint8Array(YUV_HEADER + yuvSize(width, rows) + area);
  writeYuvHeader(image, "I420A", width, rows);
  const planes = image.subarray(YUV_HEADER);
  planes.set(packed.subarray(0, area));
  const chroma = packed.subarray(area * 2);
  if (format === "I420") {
    planes.set(chroma.subarray(0, quarter), area);
    planes.set(chroma.subarray(quarter * 2, quarter * 3), area + quarter);
  } else {
    for (let i = 0; i < quarter; i++) {
      planes[area + i] = chroma[i * 2] ?? 128;
      planes[area + quarter + i] = chroma[i * 2 + 1] ?? 128;
    }
  }
  const alpha = planes.subarray(area + quarter * 2);
  for (let i = 0; i < area; i++) alpha[i] = opacity[packed[area + i] ?? 16] ?? 0;
  return { width, height: rows, image };
}

/** A decoded frame as an image for the raster: its planes copied straight into a YUV image. */
async function imageOf(frame: VideoFrame, alphaLayout?: "below"): Promise<DecodedFrame> {
  const rect = frame.visibleRect ?? { x: 0, y: 0, width: frame.codedWidth, height: frame.codedHeight };
  const width = rect.width, height = rect.height;
  const box = { x: rect.x, y: rect.y, width, height };
  const format = frame.format;
  if (alphaLayout && (format === "I420" || format === "NV12")) {
    const packed = new Uint8Array(yuvSize(width, height));
    await frame.copyTo(packed, { rect: box, layout: [...packedPlanes(format, width, height)] });
    return unpackAlphaProxy(format, width, height / 2, packed);
  }
  if (format === "I420" || format === "NV12") {
    const image = new Uint8Array(YUV_HEADER + yuvSize(width, height));
    writeYuvHeader(image, format, width, height);
    await frame.copyTo(image, { rect: box, layout: [...yuvImageLayout(format, width, height)] });
    return { width, height, image };
  }
  // Anything else (a hardware frame): the browser converts it.
  const rgba = new Uint8Array(width * height * 4);
  await frame.copyTo(rgba, { rect: box, format: "RGBA" });
  const rows = alphaLayout ? height / 2 : height;
  const color = rgba.subarray(0, width * rows * 4);
  if (alphaLayout) for (let i = 0; i < color.length; i += 4) color[i + 3] = rgba[color.length + i] ?? 0;
  return { width, height: rows, image: encodeQoi({ width, height: rows, data: color }) };
}

/** One video's proxy and its decoder. */
class ProxyVideo {
  private readonly failures = new Map<number, string>();
  private readonly segments = new Map<number, Uint8Array>();
  private readonly demuxed = new Map<number, Mp4Video>();
  private readonly arrivals = new Map<number, Array<() => void>>();
  private readonly ring = new Map<number, DecodedFrame>();
  private ringBytes = 0;
  private decoder: VideoDecoder | null = null;
  /** The frame the decoder takes next in order; -1 when it must start again from a keyframe. */
  private next = -1;
  /** Frames to keep as they come out, the frames that have come out, and who waits for which. */
  private readonly keep = new Set<number>();
  private readonly out = new Set<number>();
  private readonly waiting = new Map<number, Array<(frame: DecodedFrame | null) => void>>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly total: number;

  constructor(readonly name: string, private readonly info: ProxyInfo, private readonly need: (path: string) => void) {
    const last = info.segments[info.segments.length - 1];
    this.total = last ? last.first + last.frames : 0;
  }

  addSegment(index: number, bytes: Uint8Array): void {
    this.failures.delete(index);
    this.segments.set(index, bytes);
    for (const arrived of this.arrivals.get(index) ?? []) arrived();
    this.arrivals.delete(index);
  }

  fail(index: number, message: string): void {
    this.failures.set(index, message);
    for (const arrived of this.arrivals.get(index) ?? []) arrived();
    this.arrivals.delete(index);
  }

  forget(index: number): void {
    this.segments.delete(index); this.demuxed.delete(index);
    const segment = this.info.segments[index];
    if (segment) for (const [frame, data] of this.ring) if (frame >= segment.first && frame < segment.first + segment.frames) { this.ring.delete(frame); this.ringBytes -= data.image.length; }
    if (this.segments.size === 0) this.closeDecoder();
  }

  get bytes(): number { return this.ringBytes; }
  trim(bytes: number): void {
    while (this.ringBytes > bytes && this.ring.size > 0) {
      const first = this.ring.entries().next();
      if (first.done) break;
      this.ring.delete(first.value[0]); this.ringBytes -= first.value[1].image.length;
    }
  }

  /**
   * A frame by the video's own numbering (clamped to the proxy's frames). Its segment is waited for
   * first, on its own: a request waiting on the network never holds up another whose segment is here
   * (playback behind a far-away thumbnail). Decoding then runs one request at a time, in the order the
   * segments came; one `superseded` by its turn is skipped, not decoded.
   */
  frame(index: number, superseded: () => boolean = () => false): Promise<DecodedFrame> {
    if (superseded()) return Promise.reject(new VideoError(CANCELLED_PREVIEW));
    const target = Math.max(0, Math.min(this.total - 1, Math.round(index)));
    const k = this.locate(target).segment;
    const here = this.segments.has(k) ? Promise.resolve() : this.arrival(k);
    return here.then(() => this.serially(() => {
      if (superseded()) throw new VideoError(CANCELLED_PREVIEW);
      return this.decodeTo(target);
    }));
  }

  /** Runs decoding work one job at a time, in the order it was handed over. */
  private serially<A>(work: () => Promise<A>): Promise<A> {
    const job = this.queue.then(work);
    this.queue = job.catch(() => {});
    return job;
  }

  close(): void {
    this.closeDecoder();
    for (const [index, listeners] of this.arrivals) {
      this.failures.set(index, CANCELLED_PREVIEW);
      for (const arrived of listeners) arrived();
    }
    this.arrivals.clear();
  }

  private closeDecoder(): void {
    if (this.decoder && this.decoder.state !== "closed") this.decoder.close();
    this.decoder = null;
    this.next = -1;
    this.keep.clear();
    for (const list of this.waiting.values()) for (const w of list) w(null);
    this.waiting.clear();
  }

  private locate(index: number): { readonly segment: number; readonly sample: number } {
    const segments = this.info.segments;
    let lo = 0, hi = segments.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((segments[mid]?.first ?? 0) <= index) lo = mid;
      else hi = mid - 1;
    }
    return { segment: lo, sample: index - (segments[lo]?.first ?? 0) };
  }

  /** A segment's bytes once the player sends them (it is asked for them now), or why they won't come. */
  private async arrival(k: number): Promise<Uint8Array> {
    await new Promise<void>((resolve, reject) => {
      const arrived = () => { clearTimeout(timer); resolve(); };
      const timer = setTimeout(() => {
        const pending = this.arrivals.get(k)?.filter((listener) => listener !== arrived) ?? [];
        if (pending.length === 0) this.arrivals.delete(k); else this.arrivals.set(k, pending);
        reject(new VideoError(`video "${this.name}": proxy segment ${k} never arrived`));
      }, SEGMENT_WAIT_MS);
      const list = this.arrivals.get(k) ?? [];
      list.push(arrived);
      this.arrivals.set(k, list);
      this.need(`video/${this.name}/proxy/${String(k).padStart(5, "0")}.mp4`);
    });
    const bytes = this.segments.get(k);
    if (!bytes) throw new VideoError(this.failures.get(k) ?? `video "${this.name}": proxy segment ${k} is missing`);
    return bytes;
  }

  private async segment(k: number): Promise<{ readonly bytes: Uint8Array; readonly video: Mp4Video }> {
    // Waited for before decoding began (`frame`); asked for again only if it was evicted meanwhile.
    const bytes = this.segments.get(k) ?? await this.arrival(k);
    let video = this.demuxed.get(k);
    if (!video) {
      video = demuxMp4(bytes);
      this.demuxed.set(k, video);
    }
    return { bytes, video };
  }

  /** The decoder, reset and configured to start from a keyframe. */
  private fresh(video: Mp4Video): VideoDecoder {
    const decoder = this.decoder && this.decoder.state !== "closed" ? this.decoder : new VideoDecoder({
      output: (frame) => this.output(frame),
      error: () => {
        this.next = -1;
        for (const list of this.waiting.values()) for (const w of list) w(null);
        this.waiting.clear();
      },
    });
    if (decoder.state === "configured") decoder.reset();
    // Software decoding: bit-exact, and planes the integer conversion reads (I420).
    decoder.configure({ codec: video.codec, description: video.description, codedWidth: video.width, codedHeight: video.height, optimizeForLatency: true, hardwareAcceleration: "prefer-software" });
    this.decoder = decoder;
    return decoder;
  }

  private output(frame: VideoFrame): void {
    const index = frame.timestamp;
    this.out.add(index);
    const wanted = this.keep.has(index) || this.waiting.has(index);
    if (!wanted) return frame.close();
    this.keep.delete(index);
    void imageOf(frame, this.info.alphaLayout).then(
      (decoded) => {
        this.remember(index, decoded);
        for (const w of this.waiting.get(index) ?? []) w(decoded);
        this.waiting.delete(index);
      },
      () => {
        for (const w of this.waiting.get(index) ?? []) w(null);
        this.waiting.delete(index);
      },
    ).finally(() => frame.close());
  }

  private remember(index: number, frame: DecodedFrame): void {
    this.ring.delete(index);
    this.ring.set(index, frame);
    this.ringBytes += frame.image.length;
    while (this.ringBytes > RING_BYTES && this.ring.size > 1) {
      const oldest = this.ring.keys().next();
      if (oldest.done) break;
      this.ringBytes -= this.ring.get(oldest.value)?.image.length ?? 0;
      this.ring.delete(oldest.value);
    }
  }

  private async decodeTo(index: number): Promise<DecodedFrame> {
    const known = this.ring.get(index);
    if (known) return known;
    const at = this.locate(index);
    const target = await this.segment(at.segment);
    // On from the last frame when it is just behind; else from the keyframe at or before this one.
    // From the keyframe at or before it, or on from the last frame decoded: whichever is fewer frames.
    let key = at.sample;
    while (key > 0 && !target.video.samples[key]?.key) key--;
    const fromKey = index - (at.sample - key);
    const onward = this.decoder !== null && this.next >= fromKey && this.next <= index && index - this.next <= FORWARD;
    const start = onward ? this.next : fromKey;
    if (!onward) this.fresh(target.video);
    const decoder = this.decoder;
    if (!decoder) throw new VideoError(`video "${this.name}": no decoder`);
    if (onward) for (let f = Math.max(start, index - KEEP_BEHIND); f < index; f++) if (!this.ring.has(f)) this.keep.add(f);
    this.out.clear();
    const result = new Promise<DecodedFrame | null>((resolve) => {
      const list = this.waiting.get(index) ?? [];
      list.push(resolve);
      this.waiting.set(index, list);
    });
    for (let f = start; f <= index; f++) {
      const where = this.locate(f);
      const { bytes, video } = where.segment === at.segment ? target : await this.segment(where.segment);
      const sample = video.samples[where.sample];
      if (!sample) throw new VideoError(`video "${this.name}": frame ${f} isn't in its proxy`);
      decoder.decode(new EncodedVideoChunk({ type: sample.key ? "key" : "delta", timestamp: f, duration: 1, data: sampleData(bytes, sample) }));
    }
    this.next = index + 1;
    // A decoder may hold the last frame until more input comes; flushing gets it out (and means
    // the next frame starts from a keyframe again).
    const timer = setTimeout(() => {
      if (this.out.has(index) || decoder.state !== "configured") return;
      this.next = -1;
      void decoder.flush().catch(() => {});
    }, OUTPUT_WAIT_MS);
    const decoded = await result;
    clearTimeout(timer);
    if (!decoded) throw new VideoError(decoder.state === "closed" ? CANCELLED_PREVIEW : `video "${this.name}": frame ${index} didn't decode`);
    return decoded;
  }
}

/** Every video's proxy, by name. Files arrive from the player: info.json first, then segments. */
export class ProxyVideos {
  constructor(private readonly need: (path: string) => void = () => {}) {}
  private readonly videos = new Map<string, ProxyVideo>();
  private readonly early = new Map<string, Map<number, Uint8Array>>();
  /** Playback's latest epoch (`Epoch`): queued decodes from earlier ones are skipped. */
  private epoch = 0;

  /** Takes a file the player sent: a video's info.json (with its proxy facts) or a segment. */
  file(path: string, bytes: Uint8Array, proxyOf: (bytes: Uint8Array) => ProxyInfo | null): void {
    const info = /^video\/([^/]+)\/info\.json$/.exec(path);
    if (info?.[1] !== undefined) {
      const proxy = proxyOf(bytes);
      if (!proxy) return;
      this.videos.get(info[1])?.close();
      const video = new ProxyVideo(info[1], proxy, this.need);
      this.videos.set(info[1], video);
      for (const [k, segment] of this.early.get(info[1]) ?? []) video.addSegment(k, segment);
      this.early.delete(info[1]);
      return;
    }
    const segment = /^video\/([^/]+)\/proxy\/(\d+)\.mp4$/.exec(path);
    const name = segment?.[1], k = Number(segment?.[2]);
    if (name === undefined || !Number.isInteger(k)) return;
    const video = this.videos.get(name);
    if (video) video.addSegment(k, bytes);
    else {
      const list = this.early.get(name) ?? new Map<number, Uint8Array>();
      list.set(k, bytes);
      this.early.set(name, list);
    }
  }

  has(name: string): boolean {
    return this.videos.has(name);
  }

  forget(path: string): void {
    const match = /^video\/([^/]+)\/proxy\/(\d+)\.mp4$/.exec(path);
    if (match?.[1] !== undefined) { this.videos.get(match[1])?.forget(Number(match[2])); this.early.get(match[1])?.delete(Number(match[2])); }
  }

  fail(path: string, message: string): void {
    const match = /^video\/([^/]+)\/proxy\/(\d+)\.mp4$/.exec(path);
    if (match?.[1] !== undefined) this.videos.get(match[1])?.fail(Number(match[2]), message);
  }

  /** Playback jumped to `epoch`: its decodes from earlier epochs still queued won't be run. */
  supersede(epoch: number): void {
    this.epoch = Math.max(this.epoch, epoch);
  }

  /** A video's frame, for a request made in `epoch` (null: no seek supersedes it). */
  async frame(name: string, index: number, epoch: Epoch = null): Promise<DecodedFrame> {
    const video = this.videos.get(name);
    if (!video) return Promise.reject(new VideoError(`video "${name}" has no proxy here`));
    const frame = await video.frame(index, () => epoch !== null && epoch < this.epoch);
    let bytes = [...this.videos.values()].reduce((total, item) => total + item.bytes, 0);
    for (const item of this.videos.values()) {
      if (bytes <= 64 * 1024 * 1024) break;
      if (item === video) continue;
      const held = item.bytes; item.trim(0); bytes -= held;
    }
    return frame;
  }

  reset(): void {
    for (const v of this.videos.values()) v.close();
    this.videos.clear();
    this.early.clear();
  }
}
