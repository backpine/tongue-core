import { Effect } from "effect";
import { BUILD_FORMAT, BUILD_VERSION, formatBuildDoc, type AssetFile, type BuildDoc } from "../doc/build-doc.ts";
import { formatFilmDoc, type FilmDoc } from "../doc/film-doc.ts";
import type { ModuleHost } from "../load/host.ts";
import { compileProject, type CompiledProject } from "./compile-project.ts";
import { extractFilm, type ExtractOptions } from "./extract.ts";
import type { ProjectFiles } from "./layout.ts";
import { loadProject } from "./load-project.ts";
import { byText } from "../order.ts";
import type { MediaOriginal } from "../media/media.ts";

// A build: what a host writes out (to dist/, R2, wherever it keeps things). build.json first,
// film.json, and one bundle per scene. The timeline's own bundle isn't part of it: film.json is
// the timeline now.

export const BUILD_FILE = "build.json";
export const FILM_DOC_FILE = "film.json";
/** Where a build keeps its imported assets. */
export const ASSETS_DIR = "assets";

export interface BuildFile {
  /** Relative to the build. */
  readonly path: string;
  readonly text: string;
}

export interface Build {
  readonly manifest: BuildDoc;
  readonly doc: FilmDoc;
  /** build.json, film.json, then the scene bundles in id order. The asset files themselves are
   *  the host's to place, in `manifest.assets.dir`. */
  readonly files: ReadonlyArray<BuildFile>;
}

export interface WriteOptions {
  /** The Tongue version doing the build (build.json records it). */
  readonly tongue: string;
  /** The imported asset files the film loads, as the host found them. */
  readonly assets: ReadonlyArray<AssetFile>;
  readonly originals?: ReadonlyArray<MediaOriginal>;
}

/** The files of a build of `compiled`, whose timeline is `doc`. */
export function writeBuild(compiled: CompiledProject, doc: FilmDoc, options: WriteOptions): Build {
  const files = [...options.assets].sort((a, b) => byText(a.path, b.path));
  const manifest: BuildDoc = {
    format: BUILD_FORMAT, version: BUILD_VERSION, tongue: options.tongue, project: compiled.manifest.name, source: compiled.source,
    film: FILM_DOC_FILE, assets: { dir: ASSETS_DIR, files },
    ...(options.originals && options.originals.length > 0 ? { originals: options.originals } : {}),
  };
  return {
    manifest,
    doc,
    files: [
      { path: BUILD_FILE, text: formatBuildDoc(manifest) },
      { path: FILM_DOC_FILE, text: formatFilmDoc(doc) },
      ...[...compiled.scenes.values()].map((b) => ({ path: b.path, text: b.code })),
    ],
  };
}

export interface BuildOptions extends ExtractOptions, WriteOptions {}

/** A project's files to a build, in one go: compile, run the bundles with `host`, extract
 *  film.json, write. Hosts that import assets between running and extracting (to learn media
 *  lengths) call the steps themselves. */
export const buildProject = Effect.fn("buildProject")(function* (files: ProjectFiles, host: ModuleHost, options: BuildOptions) {
  const compiled = yield* compileProject(files);
  const loaded = yield* loadProject(compiled, host);
  const doc = yield* extractFilm(loaded, options);
  return writeBuild(compiled, doc, options);
});
