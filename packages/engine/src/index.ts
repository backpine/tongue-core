// @tongue/engine: turns a planned film (from @tongue/film) into pixels and sound. Evaluate →
// layout → paint → rasterize, deterministic and plain TypeScript (plus an embedded WebAssembly
// raster), so the same frame is byte-identical in Bun, browsers and Workers.

export { FilmRenderer, type FrameOptions, type DrawnFrame, type ImageUpload } from "./render/renderer.ts";
export { collectSounds, audioClips } from "./render/sounds.ts";
export { mix, SAMPLE_RATE, type MixInput, type ClipAudio } from "./audio/mix.ts";
export { loadAssets, imageOf, videoOf, audioOf, parseVideoInfo, qoiSize, AssetError, type LoadedAssets, type LoadedImage, type LoadedVideo, type VideoInfo, type Fetcher, type LoadOptions } from "./assets/store.ts";
export { importedPath, videoInfoPath, videoPosterPath } from "./assets/paths.ts";
export { postersOnly, frameAtSeconds, placeholderFrame, PLACEHOLDER_SIZE, type VideoFrameSource, type VideoFrameRequest } from "./media/video.ts";
export { Raster, RasterError } from "./raster/raster.ts";
export type { RasterBackend, RasterFactory } from "./raster/backend.ts";
export { encodeVerbs } from "./paint/list.ts";
export type { SoundEvent } from "./evaluate/evaluate.ts";
export type { PathVerb } from "./text/font-types.ts";

// Codecs, for importing assets (the SDK) and for hosts that decode frames themselves.
export { decodePng } from "./assets/codecs/png.ts";
export { decodeJpeg } from "./assets/codecs/jpeg.ts";
export { encodeQoi, decodeQoi } from "./assets/codecs/qoi.ts";
export { resizeImage } from "./assets/codecs/resize.ts";
export { readWav, writeWav } from "./assets/codecs/wav.ts";
export { woff2ToSfnt } from "./text/woff2.ts";
export { parseFont } from "./text/ttf.ts";
export type { RgbaImage, PcmAudio } from "./assets/codecs/types.ts";
