import { createHash } from "node:crypto";
import { dirname, join, relative, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { importedFiles as filesOf, videoProxyDir } from "@tongue-core/engine";
import type { Asset, MediaInfo, SceneDefinition } from "@tongue-core/film";
import {
  compileProject, extractFilm, IGNORED_DIRS, loadProject, sha256, TYPES_LINK, writeBuild,
  type AssetFile, type Build, type ModuleHost, type ProjectFiles,
} from "@tongue-core/project";
import { Effect, FileSystem, type PlatformError } from "effect";
import { importAssets, type ImportReport } from "../import/importer.ts";
import type { Project } from "../project.ts";
import { sdkVersion } from "../version.ts";
import { isRemoteSource } from "@tongue-core/project/media";
import { mediaCacheDir, mediaLock, type MediaOptions } from "../media/cache.ts";
import { snapshotAssets } from "../media/snapshot.ts";
import { linkDir, linkTarget } from "../link.ts";

// Building a film project on this machine: read its code, compile and bundle it, run the bundles,
// import the assets they declare (media lengths go into film.json), extract film.json and write
// the build, with the imported asset files listed in build.json (and copied beside it, or linked,
// so a build folder is everything a player needs). Everything but the files and the module
// loading is @tongue-core/project's.

/** A project's code and data: every .ts, .tsx and .json file outside hidden folders and the ones
 *  tools write. */
export const readProjectFiles = Effect.fn("readProjectFiles")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const files = new Map<string, string>();
  const walk = (dir: string): Effect.Effect<void, PlatformError.PlatformError> => Effect.gen(function* () {
    for (const name of (yield* fs.readDirectory(dir)).sort()) {
      const path = join(dir, name);
      const info = yield* fs.stat(path);
      if (info.type === "Directory") {
        // What tools write, and anything hidden (.git, .vscode): never the film's.
        if (!IGNORED_DIRS.has(name) && !name.startsWith(".")) yield* walk(path);
      } else if (/\.(ts|tsx|json)$/.test(name)) {
        files.set(relative(root, path).split(sep).join("/"), yield* fs.readFileString(path));
      }
    }
  });
  yield* walk(root);
  const out: ProjectFiles = files;
  return out;
});

/** Loads bundles by writing each to `dir` (named by its hash, so written once) and importing it. */
export const fileModuleHost = (dir: string): ModuleHost => ({
  load: async (bundle) => {
    const file = join(dir, bundle.path);
    if (!(await Bun.file(file).exists())) await Bun.write(file, bundle.code);
    const module: unknown = await import(pathToFileURL(file).href);
    return module;
  },
});

/** The folder of the @tongue-core/film this SDK uses: what a project's editor types come from. */
const filmPackage = dirname(dirname(fileURLToPath(import.meta.resolve("@tongue-core/film"))));
const pointsToFilm = (target: string | null) => target !== null && relative(target, filmPackage) === "";

/** Points the project's `.tongue/types/film` at this SDK's @tongue-core/film (tsconfig.json reads it). */
export const linkFilmTypes = Effect.fn("linkFilmTypes")(function* (root: string) {
  const fs = yield* FileSystem.FileSystem;
  const link = join(root, TYPES_LINK);
  const current = yield* linkTarget(link);
  if (pointsToFilm(current)) return;
  if (current !== null) yield* fs.remove(link, { force: true });
  yield* fs.makeDirectory(dirname(link), { recursive: true });
  // A simultaneous build may have installed the same link after we checked.
  yield* linkDir(filmPackage, link).pipe(Effect.catchIf(
    (error) => error.reason._tag === "AlreadyExists",
    (error) => Effect.flatMap(linkTarget(link), (target) => pointsToFilm(target) ? Effect.void : Effect.fail(error)),
  ));
});

export interface BuiltProject {
  readonly assetsDir: string;
  readonly build: Build;
  /** Where the build was written. */
  readonly dir: string;
  readonly imported: ImportReport;
  /** The scenes the bundles export, by id: what film.json is assembled with. */
  readonly scenes: ReadonlyMap<string, SceneDefinition>;
  readonly media: MediaInfo;
}

/** The imported files a film's assets are (a video is its facts, its poster and its proxy's
 *  segments), with their sizes and hashes: what build.json lists. */
export const importedFiles = Effect.fn("importedFiles")(function* (project: Project, assets: ReadonlyArray<Asset>) {
  const fs = yield* FileSystem.FileSystem;
  const proxies = yield* Effect.forEach(assets.filter((a) => a.kind === "video"), (a) => {
    const dir = videoProxyDir(a);
    return fs.readDirectory(join(project.assetsDir, dir)).pipe(
      Effect.map((names) => names.filter((n) => n.endsWith(".mp4")).sort().map((n) => `${dir}${n}`)),
      Effect.orElseSucceed((): ReadonlyArray<string> => []),
    );
  });
  const paths = [...new Set([...assets.flatMap(filesOf), ...proxies.flat()])];
  return yield* Effect.forEach(paths, (path) => Effect.map(fs.readFile(join(project.assetsDir, path)), (bytes): AssetFile => ({
    path,
    bytes: bytes.length,
    hash: createHash("sha256").update(bytes).digest("hex"),
  })), { concurrency: 8 });
});

/** How a written build reaches its assets: copies of the files (a build to publish), or a link to
 *  the project's imported assets (a build for Tongue's own use). */
export type AssetPlacement = { readonly kind: "copy"; readonly from: string } | { readonly kind: "link"; readonly to: string };

/** Writes a build to `dir`, replacing the build that was there (old bundles and assets included). */
export const writeBuildFiles = Effect.fn("writeBuildFiles")(function* (dir: string, build: Build, assets: AssetPlacement) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(dir, { recursive: true });
  for (const name of yield* fs.readDirectory(dir)) {
    if (name === "scenes" || name === build.manifest.assets.dir || name.endsWith(".json")) yield* fs.remove(join(dir, name), { recursive: true });
  }
  for (const file of build.files) {
    const path = join(dir, file.path);
    yield* fs.makeDirectory(dirname(path), { recursive: true });
    yield* fs.writeFileString(path, file.text);
  }
  const assetsDir = join(dir, build.manifest.assets.dir);
  if (assets.kind === "link") {
    yield* linkDir(assets.to, assetsDir);
    return;
  }
  for (const file of build.manifest.assets.files) {
    if (file.url !== undefined) continue;
    const path = join(assetsDir, file.path);
    yield* fs.makeDirectory(dirname(path), { recursive: true });
    yield* fs.copyFile(join(assets.from, file.path), path);
  }
});

/** Builds kept in .tongue/builds: the newest this many, older ones removed. */
const KEPT_BUILDS = 8;

/** Keeps a build in `.tongue/builds/<id>`, named by its content and never rewritten, so renders
 *  reading one build are never disturbed by the next. Written to a temporary folder first and moved
 *  into place, so a build folder is either whole or not there. */
export const keepBuild = Effect.fn("keepBuild")(function* (project: Project, build: Build) {
  const fs = yield* FileSystem.FileSystem;
  const builds = join(project.workDir, "builds");
  const id = (yield* Effect.promise(() => sha256(build.files.map((f) => `${f.path}\0${f.text}`).join("\0")))).slice(0, 16);
  const dir = join(builds, id);
  if (yield* fs.exists(join(dir, "build.json"))) return dir;
  yield* fs.makeDirectory(builds, { recursive: true });
  const temp = yield* fs.makeTempDirectory({ directory: builds, prefix: ".writing-" });
  yield* writeBuildFiles(temp, build, { kind: "link", to: project.assetsDir });
  // Another process may have kept the same build meanwhile: its copy is the same bytes.
  yield* fs.rename(temp, dir).pipe(Effect.catch(() => fs.remove(temp, { recursive: true })));
  yield* pruneBuilds(builds, dir);
  return dir;
});

/** Removes all but the newest builds (never `keep`); a build in use elsewhere is old enough to go
 *  only after KEPT_BUILDS newer ones. */
const pruneBuilds = Effect.fn("pruneBuilds")(function* (builds: string, keep: string) {
  const fs = yield* FileSystem.FileSystem;
  const dated = yield* Effect.forEach(yield* fs.readDirectory(builds), (name) =>
    fs.stat(join(builds, name)).pipe(
      Effect.map((info) => ({ dir: join(builds, name), at: info.mtime._tag === "Some" ? info.mtime.value.getTime() : 0, temp: name.startsWith(".") })),
    ));
  const old = dated.filter((b) => !b.temp && b.dir !== keep).sort((a, b) => b.at - a.at).slice(KEPT_BUILDS - 1);
  for (const b of old) yield* fs.remove(b.dir, { recursive: true, force: true });
});

/** A film project built in memory: compiled, its bundles run, its assets imported (their lengths
 *  go into film.json), film.json extracted. */
const buildInMemory = Effect.fn("buildInMemory")(function* (input: Project, options: MediaOptions & { readonly portable?: boolean } = {}) {
  return yield* mediaLock(`project-build:${input.root}`, Effect.gen(function* () {
    let project = input;
    const files = yield* readProjectFiles(project.root);
    const compiled = yield* compileProject(files);
    const loaded = yield* loadProject(compiled, fileModuleHost(join(project.workDir, "modules")));
    if (loaded.assets.some((asset) => isRemoteSource(asset.source))) project = { ...project, assetsDir: join(mediaCacheDir(options), "projects", createHash("sha256").update(project.root).digest("hex"), "assets") };
    const imported = yield* importAssets(project, loaded.assets, options);
    const media: MediaInfo = { duration: (asset) => imported.durations.get(`${asset.kind}:${asset.name}`) ?? null };
    const doc = yield* extractFilm(loaded, { media });
    const local = yield* importedFiles(project, loaded.assets.filter((asset) => !isRemoteSource(asset.source)));
    const build = writeBuild(compiled, doc, { tongue: yield* sdkVersion, assets: [...local, ...(imported.remoteFiles ?? [])], originals: imported.originals });
    if ((imported.originals?.length ?? 0) > 0 && !options.portable) project = { ...project, assetsDir: yield* snapshotAssets(project.assetsDir, build.manifest.assets.files, imported.remoteFiles ?? [], options) };
    yield* linkFilmTypes(project.root);
    return { build, imported, scenes: new Map(loaded.scenes.map((s) => [s.id, s.scene])), media, assetsDir: project.assetsDir };
  }));
});

/** Builds a film project into `dir` (what `tongue build` does: dist/ by default), replacing what
 *  was there, with copies of its imported assets: a folder any static host can serve. */
export const buildFilmProject = Effect.fn("buildFilmProject")(function* (project: Project, dir: string, options: MediaOptions = {}) {
  const built = yield* buildInMemory(project, { ...options, portable: true });
  yield* writeBuildFiles(dir, built.build, { kind: "copy", from: built.assetsDir });
  const out: BuiltProject = { ...built, dir };
  return out;
});

/** Builds a film project for Tongue's own use (stills, renders, dev): kept in .tongue/builds. */
export const buildForWork = Effect.fn("buildForWork")(function* (project: Project, options: MediaOptions = {}) {
  const built = yield* buildInMemory(project, options);
  const out: BuiltProject = { ...built, dir: yield* keepBuild({ ...project, assetsDir: built.assetsDir }, built.build) };
  return out;
});
