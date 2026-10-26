// @tongue-core/project/load: running a build. Open build.json, film.json and the scene bundles (each
// checked against its hash), with a ModuleHost that turns a bundle's code into a module however
// the platform does. No compiler: this is what players, renderers and Workers need.

export { RUNTIME, loadBundle, linkBundle, linkModule, type ModuleHost, type BundleCode } from "./host.ts";
export { loadScene, defaultOf, type LoadedScene } from "./scene.ts";
export { openBuild, type OpenedBuild, type BuildReader } from "./open-build.ts";
export { filmFromModules } from "./modules.ts";
