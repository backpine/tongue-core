import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { PROXY_SEGMENT_SECONDS, type VideoAlpha } from "@tongue-core/engine";
import { AssetFailure, RenderFailure } from "@tongue-core/sdk";
import { fitEven, type MediaFacts, type Preparation, type ProxyInput } from "@tongue-core/sdk/renderer";
import { backends } from "../backends/definitions.ts";
import { MEDIA_PROTOCOL, type makeMedia } from "../index.ts";
import type { Backend, EncodeLimit } from "./protocol.ts";
import { segmentName } from "../mp4.ts";
import { supportedRate, frameSize, minimumSize } from "../gpu/output.ts";
import type { runWorker } from "./run.ts";

export type Media = Effect.Success<ReturnType<typeof makeMedia>>;
// Preserve supported integral source clocks. Other or variable rates use
// the same timestamp sampling grid as earlier native projects.
function sourceRate(rate: string | undefined, frames: string | undefined, seconds: number) {
  const [n, d] = (rate ?? "").split("/").map(Number);
  const fps = n && d ? n / d : 0;
  return supportedRate(fps) && Math.round(seconds * fps) === Number(frames) ? fps : 30;
}
const error = (asset: string, message: string) => new AssetFailure({ asset, message });
const assetError = (cause: { readonly message: string }, file: string) =>
  new AssetFailure({ asset: file, message: cause.message, deviceFailure: cause instanceof RenderFailure });

// Packed VP9 alpha doubles the encoded height. An extreme aspect ratio
// can require a longer proxy to keep the short dimension encodable.
export function proxySize(video: ProxyInput, backend: Backend = "cpu", limits?: EncodeLimit) {
  const max = video.alpha ? 1080 : 1280;
  const fit = fitEven(video.width, video.height, max);
  if (backend !== "cpu") {
    const { width: minWidth, height: minHeight } = minimumSize(limits);
    if (fit.width >= minWidth && fit.height >= minHeight) return fit;
    const scale = Math.max(minWidth / video.width, minHeight / video.height);
    const width = Math.min(4096, 2 * Math.round(video.width * scale / 2));
    const height = Math.min(video.alpha ? 2048 : 4096, 2 * Math.round(video.height * scale / 2));
    return { width, height };
  }
  const ratio = fit.width / fit.height;
  const width = Math.max(128, Math.floor(fit.width / 16) * 16, Math.ceil(8 * ratio) * 16);
  const height = 2 * Math.round(width / ratio / 2);
  return width <= 1920 && height >= 128 && height <= max ? { width, height } : undefined;
}

export function prepareMedia(
  media: Media, device: string, revision: string, backend: Backend, worker: typeof runWorker,
  limits?: EncodeLimit, strict = false, vp9?: EncodeLimit,
): Preparation {
  // A 4K VP9 preview can have two independent NVDEC picture buffers.
  const preview = { backend, device, hardwareDecode: strict, budgetMiB: backends[backend].previewMiB };
  const inspect = Effect.fn("NativeVideo.inspect")(function* (file: string) {
    const index = yield* media.inspect(file);
    const duration = Number(index.format.duration);
    if (!(duration > 0 && duration <= 7200)) return yield* error(file, "Unsupported media duration");
    const track = index.streams.find(stream => stream.codec_type === "video");
    if (!track) return { duration, video: null };
    const { codec_name, width, height, masks, time_base, duration_ts } = track;
    if (!width || !height || !frameSize(width, height) || (backend === "cpu" && height > 2160) || track.full_range ||
        !["h264", "hevc", "vp9"].includes(codec_name) || (codec_name === "vp9" ? !masks || masks !== Number(track.nb_frames) : !!masks))
      return yield* error(file, "Expected an even-sized, limited-range AVC, HEVC or VP9 video with complete alpha pairs");
    if (strict && masks && backends[backend].softwareVp9 && (!vp9 || width < (vp9.minWidth ?? 0) ||
        height < (vp9.minHeight ?? 0) || width > vp9.width || height > vp9.height))
      return yield* error(file, "Hardware VP9 decode is unavailable for " + width + "×" + height);
    const [n, d] = time_base.split("/").map(Number);
    if (!n || !d) return yield* error(file, "Missing video clock");
    const fps = backend !== "cpu" ? sourceRate(track.r_frame_rate, track.nb_frames, duration_ts * n / d) : 30;
    const frames = Math.round(duration_ts * n * fps / d);
    if (frames < 1) return yield* error(file, "Video shorter than one frame");
    const facts: MediaFacts = { duration, video: { width, height, fps, frames, ...(masks ? { alpha: "vp9" } : {}) } };
    return facts;
  }, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));

  const audio = Effect.fn("NativeVideo.audio")(function* (file: string, output: string, segments?: string) {
    const fs = yield* FileSystem.FileSystem;
    const { path } = yield* media.prepare(file);
    // The native cache contains canonical stereo, 16-bit, 48 kHz WAV.
    const header = Buffer.from(yield* media.readRange(path, 0, 44));
    const size = header.readUInt32LE(40);
    if (header.toString("ascii", 36, 40) !== "data" || size % 4 || size < 4)
      return yield* error(file, "Invalid PCM cache entry");
    yield* fs.copyFile(path, output);
    if (segments) {
      yield* fs.makeDirectory(segments, { recursive: true });
      const block = 4 * 48000 * 4;
      for (let offset = 0; offset < size; offset += block) {
        const bytes = yield* media.readRange(path, 44 + offset, Math.min(size - offset, block));
        header.writeUInt32LE(36 + bytes.length, 4);
        header.writeUInt32LE(bytes.length, 40);
        yield* fs.writeFile(join(segments, segmentName(offset / block) + ".wav"), Buffer.concat([header, bytes]));
      }
    }
    return size / (4 * 48000);
  }, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));

  const poster = Effect.fn("NativeVideo.poster")(function* (file: string, seconds: number, width: number, height: number, alpha?: VideoAlpha) {
    const fs = yield* FileSystem.FileSystem;
    const out = join(yield* fs.makeTempDirectoryScoped(), "poster");
    const fps = backend !== "cpu" ? (yield* inspect(file)).video?.fps ?? 30 : 30;
    yield* worker({ ...preview, protocol: MEDIA_PROTOCOL, kind: "poster", codec: "h264", file, width, height,
      alpha: !!alpha, fps, segment: PROXY_SEGMENT_SECONDS * fps, frame: Math.round(seconds * fps), out });
    const data = yield* fs.readFile(out);
    if (data.length !== width * height * 4) return yield* error(file, "Incomplete poster");
    return { width, height, data };
  }, Effect.scoped, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));

  const proxy = Effect.fn("NativeVideo.proxy")(function* (file: string, video: ProxyInput, dir: string) {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* fs.makeTempDirectoryScoped();
    const size = proxySize(video, backend, limits);
    if (!size) return yield* error(file, "Unsupported proxy aspect ratio");
    const { width, height } = size;
    const fps = backend !== "cpu" && supportedRate(video.fps) ? video.fps : 30;
    const segment = PROXY_SEGMENT_SECONDS * fps;
    const { metrics } = yield* worker({ ...preview, fps, segment, protocol: MEDIA_PROTOCOL, kind: "proxy", codec: "h264", file, width, height,
      alpha: !!video.alpha, frame: 0, out });
    yield* media.packageProxy({ input: out, fps, frames: metrics.encoded, segment, width, height: video.alpha ? 2 * height : height }, dir);
  }, Effect.scoped, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));
  return { revision, inspect, audio, poster, proxy };
}
