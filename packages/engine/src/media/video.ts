import { clamp, type VideoAsset } from "@tongue-core/film/model";
import { encodeQoi } from "../assets/codecs/qoi.ts";
import type { VideoInfo } from "../assets/store.ts";

// Video frames. The engine draws a video frame like a photo; getting its pixels is the host's job,
// because decoding depends on where the engine runs: ffmpeg on a server, WebCodecs in a browser,
// nothing at all in a Worker. A host passes a VideoFrameSource; when it has no frame, the video's
// poster stands in, and without a poster a plain placeholder does.

/** One frame of one video file, by the video's own frame numbering. */
export interface VideoFrameRequest {
  readonly asset: VideoAsset;
  readonly frame: number;
}

export interface VideoFrameSource {
  /** The frame as an image the raster takes (QOI, or a YUV frame from encodeYuvImage), or null
   *  when it can't be had here. */
  frame(asset: VideoAsset, index: number): Uint8Array | null;
}

/** Shows posters (or placeholders) for every video: what a Worker preview uses. */
export const postersOnly: VideoFrameSource = { frame: () => null };

/** The frame showing at `seconds` into a file. */
export const frameAtSeconds = (info: VideoInfo, seconds: number): number =>
  clamp(Math.floor(seconds * info.fps + 1e-6), 0, Math.max(0, info.frames - 1));

let placeholder: Uint8Array | null = null;

/** A dark 16:9 frame with a play mark, for a video with neither frames nor a poster. */
/** The placeholder's own size, in pixels. */
export const PLACEHOLDER_SIZE = { width: 160, height: 90 };

export function placeholderFrame(): Uint8Array {
  if (placeholder) return placeholder;
  const { width, height } = PLACEHOLDER_SIZE;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      // A play triangle in the middle, on a dark gradient.
      const tx = x - 70, ty = y - 45;
      const inTriangle = tx >= 0 && tx <= 22 && Math.abs(ty) <= 13 - tx * 0.59;
      const shade = 38 + Math.round((y / height) * 18);
      const v = inTriangle ? 210 : shade;
      const i = (y * width + x) * 4;
      data[i] = v; data[i + 1] = v; data[i + 2] = inTriangle ? 210 : shade + 6; data[i + 3] = 255;
    }
  }
  placeholder = encodeQoi({ width, height, data });
  return placeholder;
}
