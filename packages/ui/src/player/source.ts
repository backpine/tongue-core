import { parseBuildDoc, parseFilmDoc, type BuildDoc, type FilmDoc } from "@tongue-core/project/doc";
import { Cause, Effect, Exit } from "effect";
import type { AssetFileInfo, FetchBytes } from "./assets.ts";
import { readMedia, type MediaRequestOptions } from "@tongue-core/project/media";

// Where a player's film comes from: a build, served as files from anywhere (the CLI's local
// server, a static host, a CDN), or read a file at a time from wherever it is kept (a Git commit,
// memory, an archive). The same few reads either way: build.json, film.json, the scene bundles
// film.json lists, and then the imported asset files build.json lists, read as frames need them.
// Nothing here assumes the build is local.

/** A build served as files: its folder's URL. */
export interface BuildSource extends MediaRequestOptions {
  /** The build's folder (where build.json is), absolute or relative to the page. */
  readonly build: string | URL;
  /** Another manifest in the build, such as one scene on its own. Default build.json. */
  readonly manifest?: string;
}

/** A build read a file at a time, from wherever it is kept: a Git commit, memory, an archive. */
export interface FileSource extends MediaRequestOptions {
  /** One file of the build, by its path in the build as build.json and film.json give it:
   *  `build.json`, `film.json`, `scenes/title.5ebf1e9a05d5.js`, `assets/fonts/inter.ttf`.
   *  Rejects when the file can't be read. */
  readonly read: (path: string, signal?: AbortSignal) => Promise<Uint8Array>;
  /** Another manifest in the build, such as one scene on its own. Default build.json. */
  readonly manifest?: string;
}

/** What a player loads: a build served as files, or one read a file at a time. */
export type FilmSource = BuildSource | FileSource;

/** A build, opened: its documents, its text files for the workers, and its asset files. */
export interface OpenedBuild {
  readonly manifest: string;
  readonly build: BuildDoc;
  readonly doc: FilmDoc;
  /** build.json, film.json and every scene bundle, by path in the build: what workers open. */
  readonly files: Readonly<Record<string, string>>;
  /** The imported asset files, with the sizes and hashes the build gives them. */
  readonly assets: ReadonlyArray<AssetFileInfo>;
  /** Reads one imported asset file by its path in the assets folder. */
  readonly fetchAsset: FetchBytes;
}

/** A build served as files, opened: also the folder it is served from. */
export interface OpenedSource extends OpenedBuild {
  readonly base: URL;
}

export class SourceError extends Error {
  override readonly name = "SourceError";
}

/** The folder URL of a build, ending in a slash so paths resolve inside it. */
export function buildBase(build: string | URL, page: string): URL {
  const url = new URL(build, page);
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  return url;
}

/** Fetches with revalidation: a server answers 304 for what hasn't changed, so a rebuild is seen at once. */
async function fetchOk(url: URL, signal?: AbortSignal): Promise<Response> {
  const response = await fetch(url, { cache: "no-cache", signal }).catch((e: unknown) => {
    throw new SourceError(`${url.href} couldn't be fetched: ${message(e)}`);
  });
  if (!response.ok) throw new SourceError(`${url.href}: ${response.status} ${response.statusText}`);
  return response;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const failure = (e: unknown) => new SourceError(message(e));

/** How a build is read while it is opened: one of its text files by path, and its asset files. */
interface Reader {
  readonly text: (path: string) => Promise<string>;
  /** Reads asset files from the build's assets folder, given as build.json gives it. */
  readonly assets: (dir: string) => FetchBytes;
}

/** Opens a build: its manifest and film.json, then every scene bundle at once. */
async function open(manifest: string, reader: Reader, options: MediaRequestOptions = {}): Promise<OpenedBuild> {
  const buildText = await reader.text(manifest);
  const build = await Effect.runPromise(parseBuildDoc(buildText)).catch((e: unknown) => { throw failure(e); });
  const filmText = await reader.text(build.film);
  const doc = await Effect.runPromise(parseFilmDoc(filmText)).catch((e: unknown) => { throw failure(e); });
  const bundles = await Promise.all(doc.scenes.map(async (scene) => [scene.bundle, await reader.text(scene.bundle)] satisfies [string, string]));
  const files: Record<string, string> = { [manifest]: buildText, [build.film]: filmText };
  for (const [path, code] of bundles) files[path] = code;
  const local = reader.assets(build.assets.dir);
  const locations = new Map(build.assets.files.map((file) => [file.path, file.url]));
  const fetchAsset: FetchBytes = async (path, signal) => {
    const url = locations.get(path);
    if (url === undefined) return local(path, signal);
    const result = await Effect.runPromiseExit(readMedia(path, url, async (response) => new Uint8Array(await response.arrayBuffer()), options), { signal });
    if (Exit.isSuccess(result)) return result.value;
    throw Cause.squash(result.cause);
  };
  return { manifest, build, doc, files, assets: build.assets.files, fetchAsset };
}

/** Opens a build served as files: every path resolved against its folder's URL. */
export async function openSource(source: BuildSource, page: string, signal?: AbortSignal): Promise<OpenedSource> {
  const base = buildBase(source.build, page);
  const opened = await open(source.manifest ?? "build.json", {
    text: async (path) => (await fetchOk(new URL(path, base), signal)).text(),
    assets: (dir) => {
      const assetsBase = buildBase(dir, base.href);
      return async (path, abort) => new Uint8Array(await (await fetchOk(new URL(path, assetsBase), abort)).arrayBuffer());
    },
  }, source);
  return { ...opened, base };
}

/** A file in one of the build's folders: "assets" and "fonts/inter.ttf" → "assets/fonts/inter.ttf". */
function inFolder(dir: string, path: string): string {
  const folder = dir.replace(/\/+$/, "");
  return folder === "" || folder === "." ? path : `${folder}/${path}`;
}

/** Opens a build read a file at a time; an asset file is read at its path in the assets folder. */
export async function openFiles(source: FileSource, signal?: AbortSignal): Promise<OpenedBuild> {
  const bytes = (path: string, abort?: AbortSignal) =>
    source.read(path, abort).catch((e: unknown) => {
      throw new SourceError(`${path} couldn't be read: ${message(e)}`);
    });
  const utf8 = new TextDecoder();
  return open(source.manifest ?? "build.json", {
    text: async (path) => utf8.decode(await bytes(path, signal)),
    assets: (dir) => (path, abort) => bytes(inFolder(dir, path), abort),
  }, source);
}

/** Opens either kind of source; a served build's folder is resolved against `page`. */
export function openFilm(source: FilmSource, page: string, signal?: AbortSignal): Promise<OpenedBuild> {
  return "read" in source ? openFiles(source, signal) : openSource(source, page, signal);
}
