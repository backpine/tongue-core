import type { SceneDefinition } from "@tongue-core/film";
import { Effect } from "effect";
import { DocError, LoadError } from "../errors.ts";
import { parseBuildDoc, type BuildDoc } from "../doc/build-doc.ts";
import { parseFilmDoc } from "../doc/check.ts";
import type { FilmDoc } from "../doc/film-doc.ts";
import type { SceneModules } from "../doc/assemble.ts";
import { sha256 } from "../hash.ts";
import type { ModuleHost } from "./host.ts";
import { loadScene } from "./scene.ts";
import { isRemoteSource } from "../media/media.ts";

// Opening a build to render it: build.json, then film.json, then every scene bundle film.json
// lists, each checked against its hash before it runs. What comes back is everything
// `planFilmDoc` needs.

/** Reads a file of the build by its path in the build ("film.json", "scenes/hook.3f9a12c4d5e6.js"). */
export type BuildReader = (path: string) => Promise<string>;

export interface OpenedBuild {
  readonly manifest: BuildDoc;
  readonly doc: FilmDoc;
  readonly scenes: SceneModules;
}

const read = (reader: BuildReader, path: string) =>
  Effect.tryPromise({ try: () => reader(path), catch: (e) => new LoadError({ file: path, message: `${path} can't be read from the build: ${e instanceof Error ? e.message : String(e)}` }) });

/** Opens the build `reader` reads. `manifest` is its build.json (another name opens a variant of
 *  the build, such as one scene on its own, whose own film.json it names). */
export const openBuild = Effect.fn("openBuild")(function* (reader: BuildReader, host: ModuleHost, manifestFile: string = "build.json") {
  const manifest = yield* parseBuildDoc(yield* read(reader, manifestFile));
  const doc = yield* parseFilmDoc(yield* read(reader, manifest.film));
  for (const asset of doc.assets.filter((asset) => isRemoteSource(asset.source))) {
    const original = manifest.originals?.find((item) => item.kind === asset.kind && item.name === asset.name);
    if (!original || original.source !== asset.source || (asset.sha256 !== undefined && asset.sha256 !== original.hash)) return yield* new DocError({ problems: [{ path: `assets.${asset.name}`, message: "missing or mismatched pinned original" }], message: `Remote ${asset.kind} "${asset.name}" needs a matching pinned original in build.json.` });
  }
  const scenes = new Map<string, SceneDefinition>();
  for (const entry of doc.scenes) {
    const code = yield* read(reader, entry.bundle);
    const hash = yield* Effect.promise(() => sha256(code));
    if (hash !== entry.hash) {
      return yield* new DocError({ problems: [{ path: `scenes.${entry.id}`, message: "hash mismatch" }], message: `${entry.bundle} isn't the bundle film.json was built with (its hash differs); rebuild the project.` });
    }
    const loaded = yield* loadScene(host, entry.id, { path: entry.bundle, code, hash, entry: entry.file });
    scenes.set(entry.id, loaded.scene);
  }
  const opened: OpenedBuild = { manifest, doc, scenes };
  return opened;
});
