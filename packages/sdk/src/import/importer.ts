import type { Asset } from "@tongue/film";
import { importedPath, videoPosterPath } from "@tongue/engine";
import { Effect, FileSystem, Path, Schema } from "effect";
import { AssetFailure, messageOf } from "../errors.ts";
import type { Project } from "../project.ts";
import { decodeImage, fontToTtf, imageToQoi } from "./convert.ts";
import { audioToWav, imageViaFfmpeg, importVideo, probeMedia } from "./media.ts";

// Importing: every asset a film declares, turned into what the engine reads (TrueType fonts, QOI
// images, WAV audio, video facts and posters) under .tongue/assets. A manifest remembers each
// source's size, modified time and options, so unchanged assets are skipped.

const Entry = Schema.Struct({
  fingerprint: Schema.String,
  /** Seconds, for audio and video. */
  duration: Schema.optional(Schema.Number),
});
const Manifest = Schema.Struct({ version: Schema.Literal(1), assets: Schema.Record(Schema.String, Entry) });
type Manifest = typeof Manifest.Type;
const decodeManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest));

export interface ImportReport {
  readonly imported: ReadonlyArray<string>;
  readonly skipped: ReadonlyArray<string>;
  /** Media lengths in seconds, by `kind:name`. */
  readonly durations: ReadonlyMap<string, number>;
}

const keyOf = (asset: Asset) => `${asset.kind}:${asset.name}`;
const optionsOf = (asset: Asset) => (asset.kind === "image" || asset.kind === "video" ? `max${asset.maxSize}` : "");

export const importAssets = Effect.fn("importAssets")(function* (project: Project, assets: ReadonlyArray<Asset>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifestPath = path.join(project.assetsDir, "manifest.json");
  const empty: Manifest = { version: 1, assets: {} };
  const previous = yield* fs.readFileString(manifestPath).pipe(Effect.flatMap(decodeManifest), Effect.orElseSucceed(() => empty));
  const write = Effect.fn("write")(function* (relative: string, bytes: Uint8Array) {
    const target = path.join(project.assetsDir, relative);
    yield* fs.makeDirectory(path.dirname(target), { recursive: true });
    yield* fs.writeFile(target, bytes);
  });

  const results = yield* Effect.forEach(assets, (asset) => Effect.gen(function* () {
    const key = keyOf(asset);
    const source = path.resolve(project.root, asset.source);
    const stat = yield* fs.stat(source).pipe(Effect.mapError(() => new AssetFailure({ asset: key, message: `${asset.kind} "${asset.name}": no file at ${asset.source} (relative to ${project.root}).` })));
    const modified = stat.mtime._tag === "Some" ? stat.mtime.value.getTime() : 0;
    const fingerprint = `${Number(stat.size)}:${modified}:${optionsOf(asset)}`;
    const known = previous.assets[key];
    const output = path.join(project.assetsDir, importedPath(asset));
    if (known?.fingerprint === fingerprint && (yield* fs.exists(output).pipe(Effect.orElseSucceed(() => false)))) {
      return { key, entry: known, imported: false };
    }
    const read = fs.readFile(source).pipe(Effect.mapError((e) => new AssetFailure({ asset: key, message: `Could not read ${source}: ${e.message}` })));
    const convert = (run: () => Uint8Array) => Effect.try({ try: run, catch: (e) => new AssetFailure({ asset: key, message: `${asset.kind} "${asset.name}" (${asset.source}): ${messageOf(e)}` }) });
    let duration: number | undefined;
    switch (asset.kind) {
      case "font": {
        const bytes = yield* read;
        yield* write(importedPath(asset), yield* convert(() => fontToTtf(bytes)));
        break;
      }
      case "image": {
        const bytes = yield* read;
        const decoded = yield* Effect.try({ try: () => decodeImage(bytes, path.extname(source).toLowerCase()), catch: (e) => new AssetFailure({ asset: key, message: `${asset.source}: ${messageOf(e)}` }) });
        const image = decoded ?? (yield* imageViaFfmpeg(key, source));
        yield* write(importedPath(asset), yield* convert(() => imageToQoi(image, asset.maxSize)));
        break;
      }
      case "audio": {
        duration = (yield* probeMedia(key, source)).duration;
        yield* write(importedPath(asset), yield* audioToWav(source));
        break;
      }
      case "video": {
        const video = yield* importVideo(key, source, asset.maxSize);
        duration = video.duration;
        yield* write(importedPath(asset), new TextEncoder().encode(JSON.stringify({ ...video.info, source })));
        yield* write(videoPosterPath(asset), video.poster);
        break;
      }
    }
    return { key, entry: duration === undefined ? { fingerprint } : { fingerprint, duration }, imported: true };
  }), { concurrency: 4 });

  const manifest: Manifest = { version: 1, assets: Object.fromEntries(results.map((r) => [r.key, r.entry])) };
  yield* fs.makeDirectory(project.assetsDir, { recursive: true });
  yield* fs.writeFileString(manifestPath, JSON.stringify(manifest, null, 2));
  const durations = new Map<string, number>();
  for (const r of results) if (r.entry.duration !== undefined) durations.set(r.key, r.entry.duration);
  const report: ImportReport = {
    imported: results.filter((r) => r.imported).map((r) => r.key),
    skipped: results.filter((r) => !r.imported).map((r) => r.key),
    durations,
  };
  return report;
});
