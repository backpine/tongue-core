import { encodeQoi, type RgbaImage } from "@tongue/engine";
import { Effect, Schema } from "effect";
import { AssetFailure } from "../errors.ts";
import { ffmpegPath, probeJson, runToolBytes } from "../tools.ts";
import { fitEven } from "./convert.ts";

// Media that needs ffmpeg: audio decoded to WAV, video probed and given a poster frame, and image
// formats the engine doesn't read itself (WebP, AVIF, HEIC…).

const Stream = Schema.Struct({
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
  readonly video: { readonly width: number; readonly height: number; readonly fps: number; readonly frames: number } | null;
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

/** What ffprobe says about a media file. */
export const probeMedia = Effect.fn("probeMedia")(function* (asset: string, file: string) {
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
          return { width: video.width, height: video.height, fps, frames };
        })()
      : null,
  };
  return facts;
});

/** Decodes a file's audio to a 48 kHz stereo WAV. */
export const audioToWav = Effect.fn("audioToWav")(function* (file: string) {
  const ffmpeg = yield* ffmpegPath;
  return yield* runToolBytes(ffmpeg, ["-v", "error", "-i", file, "-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", "-f", "wav", "-"]);
});

/** One frame of a video at `seconds`, scaled to `width`×`height`, as RGBA. */
export const videoFrameAt = Effect.fn("videoFrameAt")(function* (file: string, seconds: number, width: number, height: number) {
  const ffmpeg = yield* ffmpegPath;
  const data = yield* runToolBytes(ffmpeg, ["-v", "error", "-ss", seconds.toFixed(3), "-i", file, "-frames:v", "1", "-vf", `scale=${width}:${height}:flags=lanczos`, "-f", "rawvideo", "-pix_fmt", "rgba", "-"]);
  const image: RgbaImage = { width, height, data };
  return image;
});

/** A video's facts for the engine (`video/<name>/info.json`) and its poster, a frame from its middle. */
export const importVideo = Effect.fn("importVideo")(function* (asset: string, file: string, maxSize: number) {
  const facts = yield* probeMedia(asset, file);
  if (!facts.video) return yield* new AssetFailure({ asset, message: `${file} has no video stream.` });
  const size = fitEven(facts.video.width, facts.video.height, maxSize);
  const poster = yield* videoFrameAt(file, facts.duration / 2, size.width, size.height);
  if (poster.data.length !== size.width * size.height * 4) return yield* new AssetFailure({ asset, message: `ffmpeg returned no poster frame for ${file}.` });
  const info = { width: size.width, height: size.height, fps: facts.video.fps, frames: facts.video.frames, duration: facts.duration };
  return { info, poster: encodeQoi(poster), duration: facts.duration };
});

/** An image format the engine can't decode, decoded by ffmpeg. */
export const imageViaFfmpeg = Effect.fn("imageViaFfmpeg")(function* (asset: string, file: string) {
  const probe = yield* readProbe(asset, file);
  const picture = probe.streams.find((s) => s.codec_type === "video");
  if (!picture?.width || !picture.height) return yield* new AssetFailure({ asset, message: `${file} is not an image ffmpeg can read.` });
  return yield* videoFrameAt(file, 0, picture.width, picture.height);
});
