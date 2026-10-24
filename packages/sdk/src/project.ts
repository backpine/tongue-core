import { describePlan, filmAssets, planFilm, summarizePlan, type Asset, type FilmPlan, type PlanSummary } from "@tongue/film";
import { Effect, FileSystem, Path } from "effect";
import { FilmFailure, messageOf } from "./errors.ts";
import { importAssets, type ImportReport } from "./import/importer.ts";
import { importFilm } from "./render/film-loader.ts";

// A project is the folder a film lives in: the nearest folder above the film module with a
// package.json. Asset sources in the film are relative to it; imported assets and render work go
// in its .tongue folder, renders in its out folder.

export interface Project {
  readonly root: string;
  /** The film module (absolute). */
  readonly film: string;
  /** Generated files: imported assets, render work. */
  readonly workDir: string;
  readonly assetsDir: string;
  readonly outDir: string;
}

export const openProject = Effect.fn("openProject")(function* (filmPath: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const film = path.resolve(filmPath);
  if (!(yield* fs.exists(film).pipe(Effect.orElseSucceed(() => false)))) {
    return yield* new FilmFailure({ film: filmPath, phase: "load", message: `There is no film at ${film}.` });
  }
  let root = path.dirname(film);
  while (!(yield* fs.exists(path.join(root, "package.json")).pipe(Effect.orElseSucceed(() => false)))) {
    const up = path.dirname(root);
    if (up === root) { root = path.dirname(film); break; }
    root = up;
  }
  const workDir = path.join(root, ".tongue");
  const project: Project = { root, film, workDir, assetsDir: path.join(workDir, "assets"), outDir: path.join(root, "out") };
  return project;
});

/** A film ready to render: its project, its planned timeline, and its imported assets. */
export interface OpenFilm {
  readonly project: Project;
  readonly plan: FilmPlan;
  readonly assets: ReadonlyArray<Asset>;
  readonly imported: ImportReport;
}

/** Loads the film module, imports what it declares, and plans its timeline. */
export const openFilm = Effect.fn("openFilm")(function* (filmPath: string) {
  const project = yield* openProject(filmPath);
  const { value, declared } = yield* Effect.tryPromise({
    try: () => importFilm(project.film),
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
  const film: OpenFilm = { project, plan, assets, imported };
  return film;
});

/** What an agent reads before anything renders: the timeline as text and as JSON. */
export const describeFilm = (film: OpenFilm): { readonly text: string; readonly summary: PlanSummary } => ({
  text: describePlan(film.plan),
  summary: summarizePlan(film.plan),
});
