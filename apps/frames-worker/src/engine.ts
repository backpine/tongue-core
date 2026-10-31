// The engine module every film's Dynamic Worker shares: the whole @tongue-core/film API and its JSX
// runtime (what films import), the renderer pieces the runner uses, and the assembly of a built
// project's film.json, bundled into one file (gen/engine.js.txt). Films, builds and the runner all
// resolve to this one module, so there is one set of registered nodes and assets.
export * from "@tongue-core/film";
export { jsx, jsxs, Fragment } from "@tongue-core/film/jsx-runtime";
export { allClips } from "@tongue-core/film/model";
export {
  FilmRenderer, ImageNotLoaded, importedPath, Raster, loadAssets, parseVideoInfo, PLACEHOLDER_SIZE, qoiSize, videoInfoPath, videoPosterPath,
  type DrawnFrame, type LoadedImage, type LoadedVideo, type VideoInfo,
} from "@tongue-core/engine";
export { filmFromBuild } from "./build-film.ts";
