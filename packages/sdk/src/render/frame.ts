import type { DrawnFrame, FilmRenderer } from "@tongue-core/engine";
import type { FfmpegVideoFrames } from "./video-frames.ts";

/** Builds `frame`, decoding the video frames it shows first: the clips' from the plan, then any a
 *  <video> inside a scene turned out to need (found while drawing, so the frame is built again). */
export async function frameWithVideo(renderer: FilmRenderer, frame: number, scale: number, video: FfmpegVideoFrames): Promise<DrawnFrame> {
  await video.prefetch(renderer.videoFramesAt(frame));
  const drawn = renderer.displayList(frame, { scale, video });
  const missing = drawn.videoFrames.filter((r) => video.frame(r.asset, r.frame) === null);
  if (missing.length === 0) return drawn;
  await video.prefetch(missing);
  return renderer.displayList(frame, { scale, video });
}
