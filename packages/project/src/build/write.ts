import { Effect } from "effect";
import { BUILD_FORMAT, BUILD_VERSION, formatBuildDoc, type BuildDoc } from "../doc/build-doc.ts";
import { formatFilmDoc, type FilmDoc } from "../doc/film-doc.ts";
import type { ModuleHost } from "../load/host.ts";
import { compileProject, type CompiledProject } from "./compile-project.ts";
import { extractFilm, type ExtractOptions } from "./extract.ts";
import type { ProjectFiles } from "./layout.ts";
import { loadProject } from "./load-project.ts";

// A build: what a host writes out (to dist/, R2, wherever it keeps things). build.json first,
// film.json, and one bundle per scene. The timeline's own bundle isn't part of it: film.json is
// the timeline now.

export const BUILD_FILE = "build.json";
export const FILM_DOC_FILE = "film.json";

export interface BuildFile {
  /** Relative to the build. */
  readonly path: string;
  readonly text: string;
}

export interface Build {
  readonly manifest: BuildDoc;
  readonly doc: FilmDoc;
  /** build.json, film.json, then the scene bundles in id order. */
  readonly files: ReadonlyArray<BuildFile>;
}

/** The files of a build of `compiled`, whose timeline is `doc`. */
export function writeBuild(compiled: CompiledProject, doc: FilmDoc, tongue: string): Build {
  const manifest: BuildDoc = { format: BUILD_FORMAT, version: BUILD_VERSION, tongue, project: compiled.manifest.name, source: compiled.source, film: FILM_DOC_FILE };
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

export interface BuildOptions extends ExtractOptions {
  /** The Tongue version doing the build (build.json records it). */
  readonly tongue: string;
}

/** A project's files to a build, in one go: compile, run the bundles with `host`, extract
 *  film.json, write. Hosts that import assets between running and extracting (to learn media
 *  lengths) call the steps themselves. */
export const buildProject = Effect.fn("buildProject")(function* (files: ProjectFiles, host: ModuleHost, options: BuildOptions) {
  const compiled = yield* compileProject(files);
  const loaded = yield* loadProject(compiled, host);
  const doc = yield* extractFilm(loaded, options);
  return writeBuild(compiled, doc, options.tongue);
});
