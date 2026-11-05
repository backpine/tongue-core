// @tongue-core/project/doc: film.json. Its schema and types (what timeline UIs program against), the
// checks that it holds together, turning a planned film into it, and turning it back into a film.
// Light on purpose: no compiler, nothing that touches files.

export {
  FilmDoc, FilmFacts, TrackDoc, ClipDoc, SceneClipDoc, VideoClipDoc, ImageClipDoc, AudioClipDoc, VoiceDoc, WordDoc, TransitionDoc, FadeDoc, SlideDoc, MorphDoc,
  SceneDoc, AssetDoc, Origin, Id, EaseName, Fit, Direction, FILM_FORMAT, FILM_VERSION, formatFilmDoc,
} from "./film-doc.ts";
export { decodeFilmDoc, parseFilmDoc, filmDocProblems } from "./check.ts";
export { assembleFilm, assetsOf, assetLookup, sceneFilmDoc, type SceneModules } from "./assemble.ts";
export { filmDocOf, type ProjectScene } from "./from-plan.ts";
export { planFilmDoc } from "./plan-doc.ts";
export { BuildDoc, AssetFile, BUILD_FORMAT, BUILD_VERSION, formatBuildDoc, parseBuildDoc } from "./build-doc.ts";
export { pathText, type DocProblem } from "./issues.ts";
export { clipAssets, type AssetRef } from "./clip-assets.ts";
