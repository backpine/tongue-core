import { join } from "node:path";
import { describePlan, filmAssets, planFilm, summarizePlan, type Asset, type FilmPlan, type Json, type PlanSummary } from "@tongue-core/film";
import { FILM_FILE, formatBuildDoc, formatFilmDoc, planFilmDoc, PROJECT_FILE, sceneFilmDoc, sha256 } from "@tongue-core/project";
import { Effect, FileSystem, Path } from "effect";
import { buildFilmProject, buildForWork } from "./build/build.ts";
import { FilmFailure, InvalidRequest, messageOf } from "./errors.ts";
import { importAssets, type ImportReport } from "./import/importer.ts";
import { importFilm } from "./render/film-loader.ts";
import type { FilmSource } from "./render/protocol.ts";

// What a film lives in. A film project is a folder with a tongue.json: it is built (film.json and a
// bundle per scene) and planned from the build. A film module (film.tsx in a folder with a
// package.json, the way films were written before projects) is imported and planned directly.
// Either way, asset sources are relative to the root; Tongue works in .tongue and renders to out.

export interface Project {
  /** "project": a film project (tongue.json). "module": one film module. */
  readonly kind: "project" | "module";
  readonly root: string;
  /** The film module (absolute): a project's film.tsx. */
  readonly film: string;
  /** Generated files: imported assets, builds, render work. */
  readonly workDir: string;
  readonly assetsDir: string;
  readonly outDir: string;
}

const projectAt = (kind: Project["kind"], root: string, film: string): Project => {
  const workDir = join(root, ".tongue");
  return { kind, root, film, workDir, assetsDir: join(workDir, "assets"), outDir: join(root, "out") };
};

/** The project `path` is: a project folder, or a film module (inside a project, or not). */
export const openProject = Effect.fn("openProject")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const target = paths.resolve(path);
  const exists = (p: string) => fs.exists(p).pipe(Effect.orElseSucceed(() => false));
  const info = yield* fs.stat(target).pipe(Effect.mapError(() => new FilmFailure({ film: path, phase: "load", message: `There is no film at ${target}.` })));
  if (info.type === "Directory") {
    if (yield* exists(paths.join(target, PROJECT_FILE))) return projectAt("project", target, paths.join(target, FILM_FILE));
    return yield* new FilmFailure({ film: path, phase: "load", message: `${target} isn't a film project: it has no ${PROJECT_FILE}. Start one with \`tongue init\`, or pass a film module (film.tsx).` });
  }
  let dir = paths.dirname(target);
  while (true) {
    if (yield* exists(paths.join(dir, PROJECT_FILE))) return projectAt("project", dir, paths.join(dir, FILM_FILE));
    if (yield* exists(paths.join(dir, "package.json"))) return projectAt("module", dir, target);
    const up = paths.dirname(dir);
    if (up === dir) return projectAt("module", paths.dirname(target), target);
    dir = up;
  }
});

/** A film ready to render: its project, its planned timeline, and its imported assets. */
export interface OpenFilm {
  readonly project: Project;
  readonly plan: FilmPlan;
  readonly assets: ReadonlyArray<Asset>;
  readonly imported: ImportReport;
  /** How render processes load the same film. */
  readonly source: FilmSource;
}

export interface OpenOptions {
  /** One scene of a film project on its own, with these props (default: those of the first clip
   *  that plays it). */
  readonly scene?: { readonly id: string; readonly props?: Json };
}

/** A film module: imported, its assets imported, planned. */
const openModule = Effect.fn("openModule")(function* (project: Project) {
  const { value, declared } = yield* Effect.tryPromise({
    try: () => importFilm(project.film, project.workDir),
    catch: (e) => new FilmFailure({ film: project.film, phase: "load", message: `The film module failed to load: ${messageOf(e)}` }),
  });
  const assets = yield* Effect.try({
    try: () => filmAssets(value, declared),
    catch: (e) => new FilmFailure({ film: project.film, phase: "film", message: messageOf(e) }),
  });
  const imported = yield* importAssets(project, assets);
  const plan = yield* Effect.try({
    try: () => planFilm(value, { assets: declared, media: { duration: (asset) => imported.durations.get(`${asset.kind}:${asset.name}`) ?? null } }),
    catch: (e) => new FilmFailure({ film: project.film, phase: "film", message: messageOf(e) }),
  });
  const film: OpenFilm = { project, plan, assets, imported, source: { kind: "module", film: project.film } };
  return film;
});

/** A film project: built into .tongue/builds, then planned from film.json (or one scene of it). */
const openBuilt = Effect.fn("openBuilt")(function* (project: Project, options: OpenOptions) {
  const fs = yield* FileSystem.FileSystem;
  const built = yield* buildForWork(project);
  let doc = built.build.doc;
  let manifest = "build.json";
  if (options.scene) {
    const { id, props } = options.scene;
    doc = yield* sceneFilmDoc(doc, built.scenes, id, props);
    // A variant of the build: the same bundles, its own film.json, named by its own build.json.
    // Named by its content too, so variants with other props sit side by side.
    const text = formatFilmDoc(doc);
    const variant = `scene-${id}.${(yield* Effect.promise(() => sha256(text))).slice(0, 12)}`;
    const film = `${variant}.film.json`;
    manifest = `${variant}.build.json`;
    if (!(yield* fs.exists(join(built.dir, manifest)))) {
      yield* fs.writeFileString(join(built.dir, film), text);
      yield* fs.writeFileString(join(built.dir, manifest), formatBuildDoc({ ...built.build.manifest, film }));
    }
  }
  const plan = yield* planFilmDoc(doc, built.scenes, built.media);
  const film: OpenFilm = { project, plan, assets: plan.assets, imported: built.imported, source: { kind: "build", dir: built.dir, manifest } };
  return film;
});

/** Opens a film: a project folder (or a file in one), or a film module. */
export const openFilm = Effect.fn("openFilm")(function* (path: string, options: OpenOptions = {}) {
  const project = yield* openProject(path);
  if (project.kind === "project") return yield* openBuilt(project, options);
  if (options.scene) return yield* new InvalidRequest({ message: "One scene on its own needs a film project (a folder with tongue.json); this is a film module." });
  return yield* openModule(project);
});

/** Builds a film project into `out` (default: its dist folder): build.json, film.json and a bundle
 *  per scene. */
export const buildFilm = Effect.fn("buildFilm")(function* (path: string, options: { readonly out?: string } = {}) {
  const paths = yield* Path.Path;
  const project = yield* openProject(path);
  if (project.kind !== "project") return yield* new InvalidRequest({ message: `${project.film} is a film module; tongue build builds a film project (a folder with tongue.json).` });
  return yield* buildFilmProject(project, options.out ? paths.resolve(options.out) : join(project.root, "dist"));
});

/** What an agent reads before anything renders: the timeline as text and as JSON. */
export const describeFilm = (film: OpenFilm): { readonly text: string; readonly summary: PlanSummary } => ({
  text: describePlan(film.plan),
  summary: summarizePlan(film.plan),
});
