import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { PROXY_SEGMENT_SECONDS, type VideoAlpha } from "@tongue-core/engine";
import { AssetFailure } from "@tongue-core/sdk";
import { fitEven, type MediaFacts, type Preparation, type ProxyInput } from "@tongue-core/sdk/renderer";
import { MEDIA_PROTOCOL, type makeMedia } from "../index.ts";
import type { Backend } from "./protocol.ts";
import { runWorker } from "./run.ts";

export type Media = Effect.Success<ReturnType<typeof makeMedia>>;
const segment = PROXY_SEGMENT_SECONDS * 30;
const name = (i: number) => String(i).padStart(5, "0");
const error = (asset: string, message: string) => new AssetFailure({ asset, message });
const assetError = (cause: { readonly message: string }, file: string) => error(file, cause.message);

// Packed VP9 alpha doubles the encoded height. Round width down before
// deriving height so a square 1080 source never requests a 2176-line encoder.
export function proxySize(video: ProxyInput) {
  const max = video.alpha ? 1080 : 1280;
  const fit = fitEven(video.width, video.height, max);
  const ratio = fit.width / fit.height;
  const width = Math.max(128, Math.floor(fit.width / 16) * 16, Math.ceil(8 * ratio) * 16);
  const height = 2 * Math.round(width / ratio / 2);
  return width <= 1920 && height >= 128 && height <= max ? { width, height } : undefined;
}

export function prepareMedia(media: Media, device: string, revision: string, backend: Backend, worker: typeof runWorker): Preparation {
  const preview = { backend, device, segment, budgetMiB: 256 };
  const inspect = Effect.fn("NativeVideo.inspect")(function* (file: string) {
    const index = yield* media.inspect(file);
    const duration = Number(index.format.duration);
    if (!(duration > 0 && duration <= 7200)) return yield* error(file, "Unsupported media duration");
    const track = index.streams.find(stream => stream.codec_type === "video");
    if (!track) return { duration, video: null };
    const { codec_name, width, height, masks, time_base, duration_ts } = track;
    if (!width || !height || width > 4096 || height > 2160 || width % 2 || height % 2 || track.full_range ||
        !["h264", "hevc", "vp9"].includes(codec_name) || (codec_name === "vp9" ? !masks || masks !== Number(track.nb_frames) : !!masks))
      return yield* error(file, "Expected an even-sized, limited-range AVC, HEVC or VP9 video with complete alpha pairs");
    const [n, d] = time_base.split("/").map(Number);
    if (!n || !d) return yield* error(file, "Missing video clock");
    const frames = Math.round(duration_ts * n * 30 / d);
    if (frames < 1) return yield* error(file, "Video shorter than one frame");
    const facts: MediaFacts = { duration, video: { width, height, fps: 30, frames, ...(masks ? { alpha: "vp9" } : {}) } };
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
        yield* fs.writeFile(join(segments, name(offset / block) + ".wav"), Buffer.concat([header, bytes]));
      }
    }
    return size / (4 * 48000);
  }, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));

  const poster = Effect.fn("NativeVideo.poster")(function* (file: string, seconds: number, width: number, height: number, alpha?: VideoAlpha) {
    const fs = yield* FileSystem.FileSystem;
    const out = join(yield* fs.makeTempDirectoryScoped(), "poster");
    yield* worker({ ...preview, protocol: MEDIA_PROTOCOL, kind: "poster", codec: "h264", file, width, height, alpha: !!alpha, frame: Math.round(seconds * 30), out });
    const data = yield* fs.readFile(out);
    if (data.length !== width * height * 4) return yield* error(file, "Incomplete poster");
    return { width, height, data };
  }, Effect.scoped, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));

  const proxy = Effect.fn("NativeVideo.proxy")(function* (file: string, video: ProxyInput, dir: string) {
    const fs = yield* FileSystem.FileSystem;
    const out = yield* fs.makeTempDirectoryScoped();
    const size = proxySize(video);
    if (!size) return yield* error(file, "Unsupported proxy aspect ratio");
    const { width, height } = size;
    const { metrics } = yield* worker({ ...preview, protocol: MEDIA_PROTOCOL, kind: "proxy", codec: "h264", file, width, height,
      alpha: !!video.alpha, frame: 0, out });
    for (let i = 0; i * segment < metrics.encoded; i++) {
      yield* media.packageMovie({ video: [join(out, name(i) + ".bin")], audio: null,
        width, height: video.alpha ? 2 * height : height, fps: 30,
        frames: Math.min(metrics.encoded - i * segment, segment), codec: "h264" }, join(dir, name(i) + ".mp4"));
    }
  }, Effect.scoped, (effect, file) => Effect.mapError(effect, cause => assetError(cause, file)));
  return { revision, inspect, audio, poster, proxy };
}
