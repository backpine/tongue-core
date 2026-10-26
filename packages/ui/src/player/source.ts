import { parseBuildDoc, parseFilmDoc, type BuildDoc, type FilmDoc } from "@tongue-core/project/doc";
import { Effect } from "effect";
import type { AssetFileInfo, FetchBytes } from "./assets.ts";

// Where a player's film comes from: a build, served as files from anywhere (the CLI's local
// server, a static host, a CDN). The same few requests either way: build.json, film.json, the
// scene bundles film.json lists, and then the imported asset files build.json lists, fetched as
// frames need them. Nothing here assumes the build is local.

export interface BuildSource {
  /** The build's folder (where build.json is), absolute or relative to the page. */
  readonly build: string | URL;
  /** Another manifest in the build, such as one scene on its own. Default build.json. */
  readonly manifest?: string;
}

/** A build, opened: its documents, its text files for the workers, and its asset files. */
export interface OpenedSource {
  readonly base: URL;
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
    throw new SourceError(`${url.href} couldn't be fetched: ${e instanceof Error ? e.message : String(e)}`);
  });
  if (!response.ok) throw new SourceError(`${url.href}: ${response.status} ${response.statusText}`);
  return response;
}

const failure = (e: unknown) => new SourceError(e instanceof Error ? e.message : String(e));

/** Opens a build: its manifest and film.json, then every scene bundle at once. */
export async function openSource(source: BuildSource, page: string, signal?: AbortSignal): Promise<OpenedSource> {
  const base = buildBase(source.build, page);
  const manifest = source.manifest ?? "build.json";
  const text = async (path: string) => (await fetchOk(new URL(path, base), signal)).text();
  const buildText = await text(manifest);
  const build = await Effect.runPromise(parseBuildDoc(buildText)).catch((e: unknown) => { throw failure(e); });
  const filmText = await text(build.film);
  const doc = await Effect.runPromise(parseFilmDoc(filmText)).catch((e: unknown) => { throw failure(e); });
  const bundles = await Promise.all(doc.scenes.map(async (scene) => [scene.bundle, await text(scene.bundle)] satisfies [string, string]));
  const files: Record<string, string> = { [manifest]: buildText, [build.film]: filmText };
  for (const [path, code] of bundles) files[path] = code;
  const assetsBase = buildBase(build.assets.dir, base.href);
  const fetchAsset: FetchBytes = async (path, abort) => new Uint8Array(await (await fetchOk(new URL(path, assetsBase), abort)).arrayBuffer());
  return { base, manifest, build, doc, files, assets: build.assets.files, fetchAsset };
}
