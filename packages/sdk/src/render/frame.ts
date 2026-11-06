import type { DrawnFrame, FilmRenderer } from "@tongue-core/engine";
import type { FfmpegVideoFrames } from "./video-frames.ts";

/** A video frame a film frame shows couldn't be decoded. The message names the video, its file
 *  and why (ffmpeg's error, or where the file ends). */
export class VideoFrameError extends Error {
  override readonly name = "VideoFrameError";
}

/** Builds `frame`, decoding the video frames it shows first: the clips' from the plan, then any a
 *  <video> inside a scene turned out to need (found while drawing, so the frame is built again).
 *  Every video frame it shows must have been decoded: a render never lets the engine's poster
 *  stand in for footage (that is the player's fallback while frames arrive), so a frame that is
 *  still missing throws VideoFrameError. */
export async function frameWithVideo(renderer: FilmRenderer, frame: number, scale: number, video: FfmpegVideoFrames): Promise<DrawnFrame> {
  await video.prefetch(renderer.videoFramesAt(frame));
  const first = renderer.displayList(frame, { scale, video });
  const drawn = missingIn(first, video).length === 0 ? first : await video.prefetch(missingIn(first, video)).then(() => renderer.displayList(frame, { scale, video }));
  const [missing] = missingIn(drawn, video);
  if (missing) throw new VideoFrameError(video.explain(missing.asset, missing.frame));
  return drawn;
}

const missingIn = (drawn: DrawnFrame, video: FfmpegVideoFrames) => drawn.videoFrames.filter((r) => video.frame(r.asset, r.frame) === null);
