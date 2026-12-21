import { MediaPreparation, preparationKey, withPreparationFallback } from "./preparation.ts";
import type { ImportReport } from "./types.ts";
import type { Asset } from "@tongue-core/film";
import { PROXY_SEGMENT_SECONDS, importedFiles, importedPath, videoPosterPath, videoProxyDir } from "@tongue-core/engine";
import { Effect, FileSystem, Path, Schema } from "effect";
import { AssetFailure, messageOf } from "../errors.ts";
import { renameSettled } from "../link.ts";
import type { Project } from "../project.ts";
import { decodeImage, fontToTtf, imageToQoi } from "./convert.ts";
import { audioToWav, imageViaFfmpeg, importVideo, makeProxy, probeMedia, proxyInfo } from "./media.ts";

// Importing: every asset a film declares, turned into what the engine reads (TrueType fonts, QOI
// images, WAV audio, video facts, posters and proxies) under .tongue/assets. A manifest remembers each
// source's size, modified time and options, so unchanged assets are skipped.

const Entry = Schema.Struct({
  fingerprint: Schema.String,
  outputs: Schema.optional(Schema.String),
  /** Seconds, for audio and video. */
  duration: Schema.optional(Schema.Number),
});
const Manifest = Schema.Struct({ version: Schema.Literal(1), assets: Schema.Record(Schema.String, Entry) });
type Manifest = typeof Manifest.Type;
export const decodeImportManifest = Schema.decodeUnknownEffect(Schema.fromJsonString(Manifest));

const keyOf = (asset: Asset) => `${asset.kind}:${asset.name}`;
/** What else an import depends on: a different size, or proxies made a new way, imports again. */
export const PROXY_VERSION = 3;
const optionsOf = (asset: Asset) => (asset.kind === "image" ? `max${asset.maxSize}` : asset.kind === "video" ? `max${asset.maxSize};proxy${PROXY_VERSION}` : "");

export const importLocalAssets = Effect.fn("importLocalAssets")(function* (project: Project, assets: ReadonlyArray<Asset>) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const manifestPath = path.join(project.assetsDir, "manifest.json");
  const empty: Manifest = { version: 1, assets: {} };
  const previous = yield* fs.readFileString(manifestPath).pipe(Effect.flatMap(decodeImportManifest), Effect.orElseSucceed(() => empty));
  // An earlier remote import may have linked this name to the shared media cache. Replace
  // the directory entry on success so a local import never writes through that link.
  const stageFile = Effect.fn("import.stageFile")(function* (output: string) {
    const directory = path.dirname(output);
    yield* fs.makeDirectory(directory, { recursive: true });
    const temp = yield* fs.makeTempDirectoryScoped({ directory, prefix: ".import-" });
    return path.join(temp, path.basename(output));
  });

  // Cache the complete native import, including poster and all proxy segments.
  // Derive paths locally. The manifest never chooses which files we inspect.
  const outputs = Effect.fn("import.outputs")(function* (asset: Asset) {
    const paths = importedFiles(asset).map(file => path.join(project.assetsDir, file));
    if (asset.kind === "video") {
      const dir = path.join(project.assetsDir, videoProxyDir(asset));
      const names = (yield* fs.readDirectory(dir)).filter(n => n.endsWith(".mp4")).sort();
      for (const name of names) paths.push(path.join(dir, name));
    }
    const stamps = yield* Effect.forEach(paths, file => fs.stat(file).pipe(Effect.map(stat => [
      path.basename(file), String(stat.size), stat.ino._tag === "Some" ? String(stat.ino.value) : "",
      stat.mtime._tag === "Some" ? stat.mtime.value.getTime() : 0,
    ])), { concurrency: 8 });
    return new Bun.CryptoHasher("sha256").update(JSON.stringify(stamps)).digest("hex");
  });

  const results = yield* Effect.forEach(assets, (asset) => Effect.gen(function* () {
    const key = keyOf(asset);
    const source = path.resolve(project.root, asset.source);
    const stat = yield* fs.stat(source).pipe(Effect.mapError(() => new AssetFailure({ asset: key, message: `${asset.kind} "${asset.name}": no file at ${asset.source} (relative to ${project.root}).` })));
    const modified = stat.mtime._tag === "Some" ? stat.mtime.value.getTime() : 0;
    const provider = yield* MediaPreparation;
    const fingerprint = `${source}:${Number(stat.size)}:${modified}:${optionsOf(asset)}${preparationKey(asset.kind, provider)}`;
    const known = previous.assets[key];
    const output = path.join(project.assetsDir, importedPath(asset));
    if (known?.fingerprint === fingerprint) {
      const valid = provider ? outputs(asset).pipe(Effect.map(stamp => stamp === known.outputs)) : fs.exists(output);
      if (yield* valid.pipe(Effect.orElseSucceed(() => false))) return { key, entry: known, imported: false };
    }
    const read = fs.readFile(source).pipe(Effect.mapError((e) => new AssetFailure({ asset: key, message: `Could not read ${source}: ${e.message}` })));
    const convert = (run: () => Uint8Array) => Effect.try({ try: run, catch: (e) => new AssetFailure({ asset: key, message: `${asset.kind} "${asset.name}" (${asset.source}): ${messageOf(e)}` }) });
    const pending = asset.kind === "video" ? output : yield* stageFile(output);
    let duration: number | undefined;
    switch (asset.kind) {
      case "font": {
        const bytes = yield* read;
        yield* fs.writeFile(pending, yield* convert(() => fontToTtf(bytes)));
        break;
      }
      case "image": {
        const bytes = yield* read;
        const decoded = yield* Effect.try({ try: () => decodeImage(bytes, path.extname(source).toLowerCase()), catch: (e) => new AssetFailure({ asset: key, message: `${asset.source}: ${messageOf(e)}` }) });
        const image = decoded ?? (yield* imageViaFfmpeg(key, source));
        yield* fs.writeFile(pending, yield* convert(() => imageToQoi(image, asset.maxSize)));
        break;
      }
      case "audio": {
        if (provider) {
          duration = yield* provider.audio(source, pending);
          break;
        }
        duration = (yield* probeMedia(key, source)).duration;
        yield* fs.writeFile(pending, yield* audioToWav(source));
        break;
      }
      case "video": {
        const video = yield* importVideo(key, source, asset.maxSize);
        duration = video.duration;
        const target = path.dirname(output);
        const parent = path.dirname(target);
        yield* fs.makeDirectory(parent, { recursive: true });
        const temp = yield* fs.makeTempDirectoryScoped({ directory: parent, prefix: ".video-" });
        const ready = path.join(temp, "ready");
        const staging = path.join(ready, "proxy");
        yield* fs.makeDirectory(staging, { recursive: true });
        yield* makeProxy(source, video.info, staging).pipe(Effect.mapError(e => new AssetFailure({
          asset: key, deviceFailure: e instanceof AssetFailure && e.deviceFailure,
          message: 'video "' + asset.name + '": its proxy could not be made: ' + e.message,
        })));
        const names = (yield* fs.readDirectory(staging)).filter(n => n.endsWith(".mp4")).sort();
        async function* segments() { for (const name of names) yield await Bun.file(path.join(staging, name)).bytes(); }
        const proxy = yield* proxyInfo(asset.name, segments());
        const { fps, frames } = video.info;
        const length = fps * PROXY_SEGMENT_SECONDS;
        if (provider && (proxy.segments.length !== Math.ceil(frames / length) || proxy.segments.some(({ first, frames: count }, i) =>
          names[i] !== String(i).padStart(5, "0") + ".mp4" || first !== i * length || count !== Math.min(length, frames - first))))
          return yield* new AssetFailure({ asset: key, message: "Proxy segments do not cover " + frames + " frames at " + fps + " fps" });
        const info = { ...video.info, proxy: video.info.alpha ? { ...proxy, alphaLayout: "below" } : proxy };
        yield* fs.writeFileString(path.join(ready, path.basename(output)), JSON.stringify(info));
        yield* fs.writeFile(path.join(ready, path.basename(videoPosterPath(asset))), video.poster);
        // Keep the last complete set until its replacement has passed every check.
        yield* Effect.uninterruptible(Effect.gen(function* () {
          const backup = path.join(temp, "previous");
          const exists = yield* fs.exists(target);
          if (exists) yield* renameSettled(target, backup);
          yield* renameSettled(ready, target).pipe(Effect.tapError(() => exists ? renameSettled(backup, target) : Effect.void));
        }));
        break;
      }
    }
    if (asset.kind !== "video") yield* fs.rename(pending, output);
    const entry = { fingerprint, duration, outputs: provider ? yield* outputs(asset) : undefined };
    return { key, entry, imported: true };
  }).pipe(Effect.scoped, withPreparationFallback), { concurrency: 4 });

  const manifest: Manifest = { version: 1, assets: Object.fromEntries(results.map((r) => [r.key, r.entry])) };
  yield* fs.makeDirectory(project.assetsDir, { recursive: true });
  yield* Effect.gen(function* () {
    const temp = yield* fs.makeTempDirectoryScoped({ directory: project.assetsDir, prefix: ".import-" });
    const pending = path.join(temp, "manifest.json");
    yield* fs.writeFileString(pending, JSON.stringify(manifest, null, 2));
    yield* renameSettled(pending, manifestPath);
  }).pipe(Effect.scoped);
  const durations = new Map<string, number>();
  for (const r of results) if (r.entry.duration !== undefined) durations.set(r.key, r.entry.duration);
  const report: ImportReport = {
    imported: results.filter((r) => r.imported).map((r) => r.key),
    skipped: results.filter((r) => !r.imported).map((r) => r.key),
    durations,
  };
  return report;
});
