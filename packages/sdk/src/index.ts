// @tongue-core/sdk: everything you do with a Tongue film, as a library. Import its assets, plan and check
// it, render frames and video, list what this machine can render with. The Effect API is the source
// of truth (the CLI is built on it); `createTongue()` offers the same as Promises.

export { createTongue, type Tongue } from "./client.ts";

// Effect API
export { openFilm, openProject, buildFilm, describeFilm, type OpenFilm, type OpenOptions, type Project } from "./project.ts";
export { buildFilmProject, readProjectFiles, fileModuleHost, linkFilmTypes, type BuiltProject } from "./build/build.ts";
export { initProject, listTemplates, readTemplate, type InitOptions, type InitReport } from "./init.ts";
export type { FilmSource } from "./render/protocol.ts";
export { importAssets, type ImportReport } from "./import/importer.ts";
export { checkFilm, type CheckReport, type CheckProblem } from "./check.ts";
export { renderStills, renderSheet, type StillsOptions, type Still } from "./render/stills.ts";
export { renderVideo, defaultWorkers, type RenderStart, type VideoOptions, type VideoResult } from "./render/pipeline.ts";
export { listBackends, type BackendsReport } from "./backends.ts";
export { studioServer, type StudioOptions } from "./studio/server.ts";
export { ENCODER_NAMES, AUTO_ENCODERS, DEFAULT_SETTINGS, isEncoderName, type EncoderName, type EncoderSettings } from "./encode/encoders.ts";
export { RASTER_NAMES, isRasterName, type RasterName } from "./raster/rasters.ts";
// The server rasters, for applications that drive a raster themselves (FilmRenderer from @tongue-core/engine)
export { NativeRaster, nativeRasterAvailable, GpuRaster, gpuRasterAvailable, type NativeRasterOptions } from "./raster/index.ts";
export { FilmFailure, AssetFailure, InvalidRequest, ToolFailure, BackendUnavailable, RenderFailure, SdkError, isSdkError, exitCodeOf } from "./errors.ts";

// The film types results carry
export type { FilmPlan, PlanSummary } from "@tongue-core/film";
