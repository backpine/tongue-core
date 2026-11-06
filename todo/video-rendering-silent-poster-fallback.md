# Video rendering silently falls back to poster images

Final video rendering can report success while embedded videos remain frozen on
their poster images. This was observed with both the screen recording and camera
video in TongueDev's Product walkthrough studio using SDK version 0.1.0-rc.5.

## Observed behavior

The exported MP4 has the expected duration, dimensions, and frame count. Scene
animations and the separate voiceover continue, but the screen and camera each
show a static poster throughout playback. The upload and save lifecycle completes
successfully, so the result is recorded as a ready final render.

The original video is moving: the saved build contains playable preview segments.
The frozen output is a rendering failure, rather than intentionally frozen footage.

## Trigger and current behavior

TongueDev renders an isolated copy of the saved version's committed `dist/` build.
That build contains video metadata, posters, and preview segments. The original
`media/screen.mp4` and `media/camera.mp4` files are excluded from Git and are absent
from the render directory.

The SDK render worker resolves a video's decoding input from the render root and
the video's source path. For this build, those paths point to the missing original
MP4 files. The presence of posters and preview segments does not provide the
original input expected by this rendering path.

When FFmpeg produces no decoded frame, the frame provider leaves the requested
frame unavailable. The engine substitutes the video's poster. The final render
continues and succeeds without surfacing the missing video frames as a failure.

There are two contributing issues:

- TongueDev's render integration does not supply the original video inputs that
  the current SDK rendering path expects.
- TongueCore allows unavailable decoded video frames to become static posters in
  a final export without reporting that the intended video could not be rendered.

## Reproduction

1. Open a saved build containing screen and camera videos, with their metadata,
   posters, and preview segments, but without their original source MP4 files.
2. Render the complete film through the SDK's video rendering pipeline.
3. Compare the embedded screen and camera footage at different output times.
4. Observe static poster images while the surrounding scene and voiceover advance,
   despite the render reporting success.

## Expected outcome

A successful final render should contain the requested moving video frames. If
the required video input cannot be read or decoded, the caller should receive a
clear failure identifying the affected video and input. A poster standing in for
unavailable footage must not silently qualify as a successful final video render.

Validation must cover motion within embedded videos. File checksums, dimensions,
duration, and output frame counts alone cannot establish that those videos were
actually decoded and rendered.

## Relevant code

- [SDK render worker](../packages/sdk/src/render/worker.ts): video input resolution.
- [FFmpeg video frame provider](../packages/sdk/src/render/video-frames.ts):
  decoding and handling of unavailable frames.
- [Video frame rendering](../packages/sdk/src/render/frame.ts): frame requests and
  drawing after decoding.
- [Engine renderer](../packages/engine/src/render/renderer.ts): poster fallback
  when a requested video frame is unavailable.
