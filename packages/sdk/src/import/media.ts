import { MediaPreparation } from "./preparation.ts";
import { demuxMp4, encodeQoi, PROXY_KEYFRAME_SECONDS, PROXY_SEGMENT_SECONDS, type ProxyInfo, type VideoAlpha, type RgbaImage } from "@tongue-core/engine";
import { Effect, Schema } from "effect";
import { AssetFailure, messageOf } from "../errors.ts";
import { ffmpegPath, probeJson, runTool, runToolBytes } from "../tools.ts";
import { fitEven } from "./convert.ts";

// Media that needs ffmpeg: audio decoded to WAV, video probed and given a poster frame and a proxy,
// and image formats the engine doesn't read itself (WebP, AVIF, HEIC…).

const Stream = Schema.Struct({
  codec_name: Schema.optional(Schema.String),
  pix_fmt: Schema.optional(Schema.String),
  tags: Schema.optional(Schema.Record(Schema.String, Schema.String)),
  codec_type: Schema.optional(Schema.String),
  width: Schema.optional(Schema.Number),
  height: Schema.optional(Schema.Number),
  r_frame_rate: Schema.optional(Schema.String),
  nb_frames: Schema.optional(Schema.String),
  duration: Schema.optional(Schema.String),
});
const Probe = Schema.Struct({
  streams: Schema.Array(Stream),
  format: Schema.optional(Schema.Struct({ duration: Schema.optional(Schema.String) })),
});
const decodeProbe = Schema.decodeUnknownEffect(Probe);

export interface MediaFacts {
  /** Seconds. */
  readonly duration: number;
  readonly video: { readonly alpha?: VideoAlpha; readonly width: number; readonly height: number; readonly fps: number; readonly frames: number } | null;
}

const ratio = (text: string | undefined): number => {
  const [n = "0", d = "1"] = (text ?? "0/1").split("/");
  const value = Number(n) / Number(d);
  return Number.isFinite(value) ? value : 0;
};

const readProbe = Effect.fn("readProbe")(function* (asset: string, file: string) {
  const json = yield* probeJson(file);
  return yield* decodeProbe(json).pipe(Effect.mapError((e) => new AssetFailure({ asset, message: `ffprobe's answer for ${file} was unexpected: ${e.message}` })));
});

function alphaEncoding(stream: typeof Stream.Type): VideoAlpha | undefined {
  const tagged = Object.entries(stream.tags ?? {}).some(([key, v]) => key.toLowerCase() === "alpha_mode" && v === "1");
  if (!tagged && !/^(?:yuva|gbrap|rgba|bgra|argb|abgr|ya[0-9]|ayuv)/.test(stream.pix_fmt ?? "")) return undefined;
  return stream.codec_name === "vp8" || stream.codec_name === "vp9" ? stream.codec_name : "native";
}

/** libavcodec's native VP8/9 decoders discard the WebM auxiliary alpha stream. */
export function alphaDecoder(alpha?: VideoAlpha): string[] {
  return alpha === "vp9" ? ["-c:v", "libvpx-vp9"] : alpha === "vp8" ? ["-c:v", "libvpx"] : [];
}

/** What ffprobe says about a media file. */
export const probeMedia = Effect.fn("probeMedia")(function* (asset: string, file: string) {
  const provider = yield* MediaPreparation;
  if (provider) return yield* provider.inspect(file);
  const probe = yield* readProbe(asset, file);
  const video = probe.streams.find((s) => s.codec_type === "video");
  const duration = Number(probe.format?.duration ?? video?.duration ?? Number.NaN);
  if (!(duration > 0)) return yield* new AssetFailure({ asset, message: `${file} has no length ffprobe can read.` });
  const facts: MediaFacts = {
    duration,
    video: video && video.width && video.height
      ? (() => {
          const fps = ratio(video.r_frame_rate) || 30;
          const frames = Number(video.nb_frames) > 0 ? Number(video.nb_frames) : Math.round(duration * fps);
          const alpha = alphaEncoding(video);
          return { ...(alpha ? { alpha } : {}), width: video.width, height: video.height, fps, frames };
        })()
      : null,
  };
  return facts;
});

/** Decodes a file's audio to a 48 kHz stereo WAV. */
export const audioToWav = Effect.fn("audioToWav")(function* (file: string) {
  const provider = yield* MediaPreparation;
  if (provider) return yield* new AssetFailure({ asset: file, message: "Use the selected renderer to prepare audio." });
  const ffmpeg = yield* ffmpegPath;
  return yield* runToolBytes(ffmpeg, ["-v", "error", "-i", file, "-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", "-f", "wav", "-"]);
});

/** One frame of a video at `seconds`, scaled to `width`×`height`, as RGBA. */
export const videoFrameAt = Effect.fn("videoFrameAt")(function* (file: string, seconds: number, width: number, height: number, alpha?: VideoAlpha) {
  const provider = yield* MediaPreparation;
  if (provider) return yield* provider.poster(file, seconds, width, height, alpha);
  const ffmpeg = yield* ffmpegPath;
  const data = yield* runToolBytes(ffmpeg, ["-v", "error", "-ss", seconds.toFixed(3), ...alphaDecoder(alpha), "-i", file, "-map", "0:v:0", "-frames:v", "1", "-vf", `scale=${width}:${height}:flags=lanczos`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
  const image: RgbaImage = { width, height, data };
  return image;
});

/** A video's facts for the engine (`video/<name>/info.json`) and its poster, a frame from its middle. */
export const importVideo = Effect.fn("importVideo")(function* (asset: string, file: string, maxSize: number) {
  const facts = yield* probeMedia(asset, file);
  if (!facts.video) return yield* new AssetFailure({ asset, message: `${file} has no video stream.` });
  const size = fitEven(facts.video.width, facts.video.height, maxSize);
  const poster = yield* videoFrameAt(file, facts.duration / 2, size.width, size.height, facts.video.alpha);
  if (poster.data.length !== size.width * size.height * 4) return yield* new AssetFailure({ asset, message: `No poster frame returned for ${file}.` });
  const info = { ...(facts.video.alpha ? { alpha: facts.video.alpha } : {}), width: size.width, height: size.height, fps: facts.video.fps, frames: facts.video.frames, duration: facts.duration };
  return { info, poster: encodeQoi(poster), duration: facts.duration };
});

/** The longest side of a proxy, in pixels. */
const PROXY_SIZE = 1280;

/** ffmpeg's arguments for a video's proxy: what a player decodes while you scrub and play. H.264
 *  (BT.709, limited range, the colours the player converts back from), no bigger than 1280 on its
 *  longer side, a keyframe every half second and no B-frames (so a frame decodes from at most half
 *  a second before it, in order), cut into MP4 segments of four seconds, each starting on a keyframe.
 *  Segments are written into `dir` as 00000.mp4, 00001.mp4… */
export function proxyArgs(file: string, video: { readonly width: number; readonly height: number; readonly fps: number; readonly alpha?: VideoAlpha }, dir: string): ReadonlyArray<string> {
  const size = fitEven(video.width, video.height, PROXY_SIZE);
  const gop = Math.max(1, Math.round(video.fps * PROXY_KEYFRAME_SECONDS));
  const scale = `fps=${video.fps},scale=${size.width}:${size.height}:flags=bicubic:out_color_matrix=bt709:out_range=tv`;
  const filters = video.alpha
    ? ["-filter_complex", `[0:v:0]${scale},format=yuva420p,split[c][a];[c]format=yuv420p[color];[a]alphaextract,scale=in_range=pc:out_range=tv,format=yuv420p[mask];[color][mask]vstack[packed]`, "-map", "[packed]"]
    : ["-map", "0:v:0", "-vf", scale + ",format=yuv420p"];
  return [
    "-v", "error", "-y", ...alphaDecoder(video.alpha), "-i", file, ...filters, "-an", "-sn", "-dn",
    "-c:v", "libx264", "-preset", "veryfast", "-crf", video.alpha ? "18" : "26", "-profile:v", "high", "-bf", "0",
    "-g", String(gop), "-keyint_min", String(gop), "-sc_threshold", "0", "-force_key_frames", `expr:gte(t,n_forced*${PROXY_KEYFRAME_SECONDS})`,
    "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
    "-f", "segment", "-segment_time", String(PROXY_SEGMENT_SECONDS), "-segment_format", "mp4", "-reset_timestamps", "1",
    `${dir}/%05d.mp4`,
  ];
}

/** Makes a video's proxy into `dir` (which must be empty). */
export const makeProxy = Effect.fn("makeProxy")(function* (file: string, video: { readonly width: number; readonly height: number; readonly fps: number; readonly alpha?: VideoAlpha }, dir: string) {
  const provider = yield* MediaPreparation;
  if (provider) return yield* provider.proxy(file, video, dir);
  const ffmpeg = yield* ffmpegPath;
  yield* runTool(ffmpeg, proxyArgs(file, video, dir));
});

/** What info.json records about a proxy, from its segments (in order): the codec, the size, and
 *  which frames each segment holds. Every segment must start on a keyframe. */
export const proxyInfo = (asset: string, segments: Iterable<Uint8Array> | AsyncIterable<Uint8Array>): Effect.Effect<ProxyInfo, AssetFailure> => Effect.tryPromise({
  try: async (signal) => {
    let first = 0, codec = "", width = 0, height = 0;
    const out: Array<{ readonly first: number; readonly frames: number }> = [];
    for await (const bytes of segments) {
      signal.throwIfAborted();
      const k = out.length;
      const video = demuxMp4(bytes);
      if (!video.samples[0]?.key) throw new Error(`proxy segment ${k} doesn't start on a keyframe`);
      if (k === 0) ({ codec, width, height } = video);
      out.push({ first, frames: video.samples.length });
      first += video.samples.length;
    }
    if (out.length === 0) throw new Error("No proxy segments were written");
    const info: ProxyInfo = { codec, width, height, segments: out };
    return info;
  },
  catch: (e) => new AssetFailure({ asset, message: `video "${asset}": its proxy is unreadable: ${messageOf(e)}` }),
});

/** An image format the engine can't decode, decoded by ffmpeg. */
export const imageViaFfmpeg = Effect.fn("imageViaFfmpeg")(function* (asset: string, file: string) {
  const provider = yield* MediaPreparation;
  if (provider) return yield* new AssetFailure({ asset, message: "Image format unsupported by the selected renderer." });
  const probe = yield* readProbe(asset, file);
  const picture = probe.streams.find((s) => s.codec_type === "video");
  if (!picture?.width || !picture.height) return yield* new AssetFailure({ asset, message: `${file} is not an image ffmpeg can read.` });
  return yield* videoFrameAt(file, 0, picture.width, picture.height);
});
