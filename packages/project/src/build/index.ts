// @tongue-core/project/build: a project's files to a build. Check the shape, compile every module,
// bundle each scene, run the bundles, extract film.json (and prove it reproduces the film), write
// build.json. Pure: the host supplies the files and a way to load modules.

export {
  ProjectManifest, PROJECT_FILE, FILM_FILE, ASSETS_FILE, IGNORED_DIRS, normalizePath, roleOf,
  type ProjectFiles, type FileRole,
} from "./layout.ts";
export { compileModule, RUNTIME_MODULES, type CompiledModule, type Link } from "./compile.ts";
export { bundleOf, BUNDLE_FORMAT, type Bundle } from "./bundle.ts";
export { compileProject, type CompiledProject } from "./compile-project.ts";
export { loadProject, type LoadedProject } from "./load-project.ts";
export { extractFilm, sceneDoc, firstDifference, type ExtractOptions } from "./extract.ts";
export { writeBuild, buildProject, BUILD_FILE, FILM_DOC_FILE, ASSETS_DIR, type Build, type BuildFile, type BuildOptions, type WriteOptions } from "./write.ts";
