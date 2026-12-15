// @tongue-core/sdk: everything you do with a Tongue film, as a library. Import its assets, plan and check
// it, render frames and video, list what this machine can render with. The Effect API is the source
// of truth (the CLI is built on it); `createTongue()` offers the same as Promises.

export { createTongue, type Tongue } from "./client.ts";
export { acquireMedia, mediaCacheDir, type MediaOptions, type MediaUpload, type AcquiredMedia } from "./media/cache.ts";
export { acceptsMediaRecipe, mediaRecipe, publishMediaFile, prepareMedia } from "./media/prepare.ts";
export { MediaFailure, PreparedMedia, type MediaOriginal } from "@tongue-core/project/media";

// Effect API
export * as TongueServices from "./TongueServices.ts";
export {
  openProject, buildFilm, describeFilm, videoInputs, outputName, defaultVideoOut, defaultStillsDir,
  type OpenFilm, type OpenOptions, type Project,
} from "./project.ts";
export { buildFilmProject, readProjectFiles, fileModuleHost, linkFilmTypes, type BuiltProject } from "./build/build.ts";
export { initProject, listTemplates, readTemplate, type InitOptions, type InitReport } from "./init.ts";
export type { FilmSource } from "./render/protocol.ts";
export { importAssets, type ImportReport } from "./import/importer.ts";
export { checkFilm, type CheckReport, type CheckProblem } from "./check.ts";
export { renderStills, renderSheet, type StillsOptions, type Still } from "./render/stills.ts";
export { Renderer, rendererLayer, legacyRenderer, type RendererSelection, type RendererProvider } from "./render/provider.ts";
export { RENDER_PROTOCOL } from "./render/protocol.ts";
export { openFilm, listBackends, renderVideo, renderVideoEvents, defaultWorkers, type VideoOptions } from "./render/pipeline.ts";
export { STAGES, type BackendPackage, type DeviceWorkerReport, type RenderEvent, type RenderProfile, type RenderStart, type SoundReport, type Stage, type VideoResult } from "./render/events.ts";
export { checkVideoInputs } from "./render/inputs.ts";
export { parsePoint, parseFrame, parseRange, clipRange, spreadFrames, everyFrames, type Planned } from "./points.ts";
export { type BackendsReport } from "./backends.ts";
export { listAnnotations, reviewAnnotation, type AnnotationAction } from "./studio/annotations.ts";
export type { Annotation } from "@tongue-core/studio/annotations";
export { studioServer, type StudioOptions } from "./studio/server.ts";
export { ENCODER_NAMES, AUTO_ENCODERS, DEFAULT_SETTINGS, isEncoderName, type EncoderName, type EncoderSettings } from "./encode/encoders.ts";
export { RASTER_NAMES, isRasterName, type RasterName } from "./raster/rasters.ts";
// The server rasters, for applications that drive a raster themselves (FilmRenderer from @tongue-core/engine)
export { NativeRaster, nativeRasterAvailable, GpuRaster, gpuRasterAvailable, type NativeRasterOptions } from "./raster/index.ts";
export { FilmFailure, AssetFailure, InvalidRequest, ToolFailure, BackendUnavailable, RenderFailure, ProcessorFailure, SdkError, isSdkError, exitCodeOf } from "./errors.ts";

// Sound processing: what extensions plug into a render with
export * as Sound from "./sound/Sound.ts";
export * as AudioProcessor from "./sound/AudioProcessor.ts";

// The film and audio types results and processors carry
export type { FilmPlan, PlanSummary, ClipPlan, TrackPlan, Json } from "@tongue-core/film";
export type { PcmAudio } from "@tongue-core/engine";
