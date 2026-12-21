// @tongue-core/engine: turns a planned film (from @tongue-core/film) into pixels and sound. Evaluate →
// layout → paint → rasterize, deterministic and plain TypeScript (plus an embedded WebAssembly
// raster), so the same frame is byte-identical in Bun, browsers and Workers.

export { FilmComposer, FilmRenderer, type FrameOptions, type DrawnFrame, type ImageUpload } from "./render/renderer.ts";
export { sizeAtScale, type FrameSize } from "./render/size.ts";
export { collectSounds, audioClips } from "./render/sounds.ts";
export { mix, mixWindow, busWindow, limitAudio, SAMPLE_RATE, SOUND_SECONDS, type MixInput, type WindowInput, type ClipAudio } from "./audio/mix.ts";
export { loadAssets, AssetShelf, ImageNotLoaded, imageOf, videoOf, audioOf, parseVideoInfo, parseProxyInfo, qoiSize, imageSize, AssetError, type LoadedAssets, type LoadedImage, type LoadedVideo, type VideoAlpha, type VideoInfo, type ProxyInfo, type Fetcher, type LoadOptions } from "./assets/store.ts";
export { importedPath, importedFiles, videoInfoPath, videoPosterPath, videoProxyDir, videoProxyPath, PROXY_SEGMENT_SECONDS, PROXY_KEYFRAME_SECONDS, type AssetKey } from "./assets/paths.ts";
export { demuxMp4, sampleData, Mp4Error, type Mp4Video, type Mp4Sample } from "./media/mp4.ts";
export { yuvToRgba, yuvSize, packedPlanes, encodeYuvImage, isYuvImage, yuvImageSize, yuvImageLayout, writeYuvHeader, YUV_HEADER, type YuvFrame, type YuvFormat, type YuvPlane } from "./media/yuv.ts";
export { postersOnly, frameAtSeconds, placeholderFrame, PLACEHOLDER_SIZE, type VideoFrameSource, type VideoFrameRequest } from "./media/video.ts";
export { Raster, RasterError } from "./raster/raster.ts";
export type { DrawingBackend, RasterBackend, RasterFactory } from "./raster/backend.ts";
export { encodeVerbs } from "./paint/list.ts";
export type { SoundEvent } from "./evaluate/evaluate.ts";
export type { PathVerb } from "./text/font-types.ts";

// Codecs, for importing assets (the SDK) and for hosts that decode frames themselves.
export { decodePng } from "./assets/codecs/png.ts";
export { decodeJpeg } from "./assets/codecs/jpeg.ts";
export { encodeQoi, decodeQoi } from "./assets/codecs/qoi.ts";
export { resizeImage } from "./assets/codecs/resize.ts";
export { readWav, writeWav, writeFloatWav } from "./assets/codecs/wav.ts";
export { woff2ToSfnt } from "./text/woff2.ts";
export { parseFont } from "./text/ttf.ts";
export type { RgbaImage, PcmAudio } from "./assets/codecs/types.ts";
