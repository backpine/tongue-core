import type { Asset } from "@tongue-core/film";
import { isRemoteSource } from "@tongue-core/project/media";
import { Effect, FileSystem, Path } from "effect";
import type { Project } from "../project.ts";
import { importRemoteAsset } from "../media/prepare.ts";
import { mediaOptions, type MediaOptions } from "../media/cache.ts";
import { decodeImportManifest, importLocalAssets } from "./local.ts";
import type { ImportReport } from "./types.ts";
export type { ImportReport } from "./types.ts";

/** Both source kinds converge on the engine's virtual asset paths. */
export const importAssets = Effect.fn("importAssets")(function* (project: Project, assets: ReadonlyArray<Asset>, configuration: MediaOptions & { readonly portable?: boolean } = {}) {
  const options = mediaOptions(configuration);
  const local = yield* importLocalAssets(project, assets.filter((asset) => !isRemoteSource(asset.source)));
  const remote = yield* Effect.forEach(assets.filter((asset) => isRemoteSource(asset.source)), (asset) => importRemoteAsset(project, asset, options, configuration.portable ?? false), { concurrency: options.concurrency ?? 4 });
  const durations = new Map(local.durations);
  for (const item of remote) if (item.duration !== undefined) durations.set(item.key, item.duration);
  if (remote.length > 0) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = path.join(project.assetsDir, "manifest.json");
    const manifest = yield* fs.readFileString(file).pipe(Effect.flatMap(decodeImportManifest));
    const entries = { ...manifest.assets };
    for (const item of remote) entries[item.key] = { fingerprint: `remote:${item.original.hash}`, ...(item.duration === undefined ? {} : { duration: item.duration }) };
    yield* fs.writeFileString(file, JSON.stringify({ version: 1, assets: entries }, null, 2));
  }
  return {
    imported: [...local.imported, ...remote.filter((item) => !item.cached).map((item) => item.key)],
    skipped: [...local.skipped, ...remote.filter((item) => item.cached).map((item) => item.key)],
    durations, remoteFiles: remote.flatMap((item) => item.files), originals: remote.map((item) => item.original),
  } satisfies ImportReport;
});
