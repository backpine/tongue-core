import { readFile } from "node:fs/promises";
import { basename, extname, join, resolve } from "node:path";
import { describePlan, filmAssets, planFilm, summarizePlan, type Asset, type FilmPlan, type Json, type PlanSummary } from "@tongue-core/film";
import { BUILD_FILE, FILM_FILE, formatBuildDoc, formatFilmDoc, openBuild, planFilmDoc, PROJECT_FILE, sceneFilmDoc, sha256 } from "@tongue-core/project";
import { Effect, FileSystem, Path } from "effect";
import { buildFilmProject, buildForWork } from "./build/build.ts";
import { FilmFailure, InvalidRequest, messageOf } from "./errors.ts";
import { importAssets, type ImportReport } from "./import/importer.ts";
import { buildHost, importFilm } from "./render/film-loader.ts";
import type { FilmSource } from "./render/protocol.ts";
import { isRemoteSource, type MediaOriginal } from "@tongue-core/project/media";
import { acquireMedia, mediaCacheDir, type MediaOptions } from "./media/cache.ts";
import { createHash } from "node:crypto";
import { assetSnapshot } from "./media/snapshot.ts";
import { linkFile } from "./link.ts";

// What a film lives in. A film project is a folder with a tongue.json: it is built (film.json and a
// bundle per scene) and planned from the build. A build folder (what `tongue build` writes: a
// build.json, film.json, the scene bundles and the imported assets) is opened and planned as it is.
// A film module (film.tsx in a folder with a package.json, the way films were written before
// projects) is imported and planned directly. Either way, asset sources are relative to the root;
// Tongue works in .tongue and renders to out.

export interface Project {
  /** "project": a film project (tongue.json). "build": a build folder (build.json). "module": one
   *  film module. */
  readonly kind: "project" | "build" | "module";
  /** What asset sources are relative to: the project, the module's folder, or for a build, the
   *  project it sits in (dist/ of a project) or else the build folder itself. */
  readonly root: string;
  /** The film (absolute): a project's film.tsx, a module, or a build's build.json. */
  readonly film: string;
  /** Generated files: imported assets, builds, render work, caches. */
  readonly workDir: string;
  readonly assetsDir: string;
  readonly outDir: string;
}

const projectAt = (kind: "project" | "module", root: string, film: string): Project => {
  const workDir = join(root, ".tongue");
  return { kind, root, film, workDir, assetsDir: join(workDir, "assets"), outDir: join(root, "out") };
};

/** A build folder: its assets are its own (the manifest names the folder; `openBuildFolder` reads
 *  it), and its work goes to the root's .tongue. */
const buildAt = (root: string, dir: string): Project =>
  ({ kind: "build", root, film: join(dir, BUILD_FILE), workDir: join(root, ".tongue"), assetsDir: join(dir, "assets"), outDir: join(root, "out") });

/** The project `path` is: a project folder, a build folder, or a film module (inside a project, or
 *  not). */
export const openProject = Effect.fn("openProject")(function* (path: string) {
  const fs = yield* FileSystem.FileSystem;
  const paths = yield* Path.Path;
  const target = paths.resolve(path);
  const exists = (p: string) => fs.exists(p).pipe(Effect.orElseSucceed(() => false));
  const info = yield* fs.stat(target).pipe(Effect.mapError(() => new FilmFailure({ film: path, phase: "load", message: `There is no film at ${target}.` })));
  if (info.type === "Directory") {
    if (yield* exists(paths.join(target, PROJECT_FILE))) return projectAt("project", target, paths.join(target, FILM_FILE));
    if (yield* exists(paths.join(target, BUILD_FILE))) {
      const parent = paths.dirname(target);
      return buildAt((yield* exists(paths.join(parent, PROJECT_FILE))) ? parent : target, target);
    }
    return yield* new FilmFailure({ film: path, phase: "load", message: `${target} isn't a film project or a build: it has no ${PROJECT_FILE} or ${BUILD_FILE}. Start a project with \`tongue init\`, or pass a film module (film.tsx).` });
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
  readonly originals?: ReadonlyArray<MediaOriginal>;
  readonly media?: MediaOptions;
  readonly project: Project;
  readonly plan: FilmPlan;
  readonly assets: ReadonlyArray<Asset>;
  readonly imported: ImportReport;
  /** How render processes load the same film. */
  readonly source: FilmSource;
  /** Where videos are decoded from when the film renders, by asset name (absolute paths). A
   *  video not named here is decoded from its source path under the root. */
  readonly sources?: Readonly<Record<string, string>>;
  /** The scene opened on its own, when one was. */
  readonly scene?: string;
}

export interface OpenOptions {
  readonly media?: MediaOptions;
  /** One scene of a film project on its own, with these props (default: those of the first clip
   *  that plays it). */
  readonly scene?: { readonly id: string; readonly props?: Json };
  /** Where videos are decoded from when the film renders, by asset name: for footage that isn't
   *  at its source path under the root, such as a build rendered on a machine where the original
   *  files live somewhere else. Relative paths are from the working directory. A render decodes
   *  every video from its original file, and fails when one isn't there. */
  readonly sources?: Readonly<Record<string, string>>;
}

/** A film module: imported, its assets imported, planned. */
const openModule = Effect.fn("openModule")(function* (input: Project, options: OpenOptions) {
  let project = input;
  const { value, declared } = yield* Effect.tryPromise({
    try: () => importFilm(project.film, project.workDir),
    catch: (e) => new FilmFailure({ film: project.film, phase: "load", message: `The film module failed to load: ${messageOf(e)}` }),
  });
  const assets = yield* Effect.try({
    try: () => filmAssets(value, declared),
    catch: (e) => new FilmFailure({ film: project.film, phase: "film", message: messageOf(e) }),
  });
  if (assets.some((asset) => isRemoteSource(asset.source))) project = { ...project, assetsDir: join(mediaCacheDir(options.media), "projects", createHash("sha256").update(project.root).digest("hex"), "assets") };
  const imported = yield* importAssets(project, assets, options.media);
  const plan = yield* Effect.try({
    try: () => planFilm(value, { assets: declared, media: { duration: (asset) => imported.durations.get(`${asset.kind}:${asset.name}`) ?? null } }),
    catch: (e) => new FilmFailure({ film: project.film, phase: "film", message: messageOf(e) }),
  });
  const film: OpenFilm = { project, plan, assets, imported, originals: imported.originals, media: options.media, source: { kind: "module", film: project.film } };
  return film;
});

/** A film project: built into .tongue/builds, then planned from film.json (or one scene of it). */
const openBuilt = Effect.fn("openBuilt")(function* (project: Project, options: OpenOptions) {
  const fs = yield* FileSystem.FileSystem;
  const built = yield* buildForWork(project, options.media);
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
  const film: OpenFilm = { project: { ...project, assetsDir: built.assetsDir }, plan, assets: plan.assets, imported: built.imported, originals: built.build.manifest.originals, media: options.media, source: { kind: "build", dir: built.dir, manifest }, ...(options.scene ? { scene: options.scene.id } : {}) };
  return film;
});

/** A build folder, opened as it is: nothing is built or imported. Its film.json already holds the
 *  media lengths import found, and its assets folder the imported files; only the videos' original
 *  files are read again, to decode their frames when it renders. */
const openBuildFolder = Effect.fn("openBuildFolder")(function* (project: Project, options: OpenOptions) {
  const paths = yield* Path.Path;
  if (options.scene) return yield* new InvalidRequest({ message: "One scene on its own needs a film project (a folder with tongue.json); this is a build." });
  const dir = paths.dirname(project.film);
  const opened = yield* openBuild((file) => readFile(join(dir, file), "utf8"), buildHost(dir), BUILD_FILE);
  const plan = yield* planFilmDoc(opened.doc, opened.scenes, { duration: () => null });
  const imported: ImportReport = { imported: [], skipped: [], durations: new Map() };
  let assetsDir = join(dir, opened.manifest.assets.dir);
  const external = opened.manifest.assets.files.filter((file) => file.url !== undefined);
  if (external.length > 0) {
    const fs = yield* FileSystem.FileSystem;
    const { importedFiles } = yield* Effect.promise(() => import("@tongue-core/engine"));
    const needed = new Set(plan.assets.flatMap(importedFiles));
    const parent = join(mediaCacheDir(options.media), "builds", "v1");
    const snapshot = join(parent, createHash("sha256").update(JSON.stringify(opened.manifest)).digest("hex"));
    assetsDir = join(snapshot, "assets");
    const resources = yield* Effect.forEach(opened.manifest.assets.files.filter((file) => needed.has(file.path)), (file) => Effect.gen(function* () {
      const source = file.url === undefined ? join(dir, opened.manifest.assets.dir, file.path) : (yield* acquireMedia(file.path, file.url, file.hash, { ...options.media, timeoutMs: options.media?.timeoutMs ?? 120_000 })).file;
      return { file, source };
    }), { concurrency: options.media?.concurrency ?? 4 });
    yield* assetSnapshot(snapshot, (temporary) => Effect.forEach(resources, ({ file, source }) => Effect.gen(function* () {
      const target = join(temporary, "assets", file.path);
      yield* fs.makeDirectory(paths.dirname(target), { recursive: true });
      if (file.url === undefined) yield* fs.copyFile(source, target);
      else yield* linkFile(source, target);
    }), { concurrency: options.media?.concurrency ?? 4, discard: true }));
  }
  const film: OpenFilm = { project: { ...project, assetsDir }, plan, assets: plan.assets, imported, originals: opened.manifest.originals, media: options.media, source: { kind: "build", dir, manifest: BUILD_FILE } };
  return film;
});

/** The film with `sources` checked against its videos and made absolute. */
const withSources = Effect.fn("withSources")(function* (film: OpenFilm, sources: Readonly<Record<string, string>> | undefined) {
  if (sources === undefined) return film;
  const videos = film.assets.filter((a) => a.kind === "video").map((a) => a.name);
  const unknown = Object.keys(sources).filter((name) => !videos.includes(name));
  if (unknown.length > 0) {
    return yield* new InvalidRequest({ message: `sources names ${unknown.map((n) => `"${n}"`).join(", ")}, which ${unknown.length === 1 ? "isn't a video" : "aren't videos"} of this film (its videos: ${videos.length > 0 ? videos.join(", ") : "none"}).` });
  }
  const absolute: Record<string, string> = {};
  for (const [name, path] of Object.entries(sources)) absolute[name] = resolve(path);
  const out: OpenFilm = { ...film, sources: absolute };
  return out;
});

/** Opens a film: a project folder (or a file in one), a build folder, or a film module. */
export const openFilm = Effect.fn("openFilm")(function* (path: string, options: OpenOptions = {}) {
  const project = yield* openProject(path);
  switch (project.kind) {
    case "project":
      return yield* withSources(yield* openBuilt(project, options), options.sources);
    case "build":
      return yield* withSources(yield* openBuildFolder(project, options), options.sources);
    case "module":
      if (options.scene) return yield* new InvalidRequest({ message: "One scene on its own needs a film project (a folder with tongue.json); this is a film module." });
      return yield* withSources(yield* openModule(project, options), options.sources);
  }
});

/** Where each of the film's videos is decoded from when it renders, by asset name: its `sources`
 *  entry, else its source path under the root. */
export const videoInputs = (film: OpenFilm): Readonly<Record<string, string>> => {
  const out: Record<string, string> = {};
  for (const asset of film.assets) {
    if (asset.kind !== "video") continue;
    // Own keys only: a video called "constructor" mustn't find Object's.
    const given = film.sources && Object.hasOwn(film.sources, asset.name) ? film.sources[asset.name] : undefined;
    out[asset.name] = given ?? (isRemoteSource(asset.source) ? asset.source : resolve(film.project.root, asset.source));
  }
  return out;
};

/** What a film's outputs are called: the project's folder (or the module's file) name, and the
 *  scene's id when one scene was opened on its own. */
export const outputName = (film: OpenFilm): string => {
  const name = film.project.kind === "module" ? basename(film.project.film, extname(film.project.film)) : basename(film.project.root);
  return film.scene === undefined ? name : `${name}-${film.scene}`;
};

/** Where a render goes when no `out` is given: out/<name>.mp4 under the root. */
export const defaultVideoOut = (film: OpenFilm): string => join(film.project.outDir, `${outputName(film)}.mp4`);

/** Where stills go when no `outDir` is given: out/stills (out/stills-<scene> for one scene). */
export const defaultStillsDir = (film: OpenFilm): string => join(film.project.outDir, film.scene === undefined ? "stills" : `stills-${film.scene}`);

/** Builds a film project into `out` (default: its dist folder): build.json, film.json and a bundle
 *  per scene. */
export const buildFilm = Effect.fn("buildFilm")(function* (path: string, options: { readonly out?: string; readonly media?: MediaOptions } = {}) {
  const paths = yield* Path.Path;
  const project = yield* openProject(path);
  if (project.kind !== "project") return yield* new InvalidRequest({ message: `${project.film} is a ${project.kind === "build" ? "build" : "film module"}; tongue build builds a film project (a folder with tongue.json).` });
  return yield* buildFilmProject(project, options.out ? paths.resolve(options.out) : join(project.root, "dist"), options.media);
});

/** What an agent reads before anything renders: the timeline as text and as JSON. */
export const describeFilm = (film: OpenFilm): { readonly text: string; readonly summary: PlanSummary } => ({
  text: describePlan(film.plan),
  summary: summarizePlan(film.plan),
});
