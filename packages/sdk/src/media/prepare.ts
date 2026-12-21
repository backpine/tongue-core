import { MediaPreparation, preparationKey, withPreparationFallback } from "../import/preparation.ts";
import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, readdir, rename, rm } from "node:fs/promises";
import { basename, dirname, extname, join } from "node:path";
import { importedFiles } from "@tongue-core/engine";
import type { Asset } from "@tongue-core/film";
import type { AssetFile } from "@tongue-core/project";
import { bindMediaPath, MediaFailure, MediaHash, MediaKind, MediaPath, MediaUrl, PreparedMedia, readMedia, type MediaOriginal } from "@tongue-core/project/media";
import { Effect, Schema } from "effect";
import { importLocalAssets, PROXY_VERSION } from "../import/local.ts";
import { linkFileAsync } from "../link.ts";
import { probeMedia } from "../import/media.ts";
import type { Project } from "../project.ts";
import { ffmpegPath, runTool } from "../tools.ts";
import { acquireMedia, cachePreparedFile, fileHash, mediaCacheDir, mediaLock, mediaOptions, storageFailure, verifiedMediaFile, type MediaOptions } from "./cache.ts";

const LocalFile = Schema.Struct({ path: MediaPath, hash: MediaHash, bytes: Schema.Number });
const LocalPrepared = Schema.Struct({ recipe: Schema.String, kind: MediaKind, duration: Schema.optionalKey(Schema.Number), files: Schema.Array(LocalFile) });
type LocalPrepared = typeof LocalPrepared.Type;
const recipeFor = (asset: Asset, proxyVersion: number): string => `tongue-media/1/${asset.kind}/${"maxSize" in asset ? asset.maxSize : "original"}/proxy${proxyVersion}/audio4`;
export const mediaRecipe = (asset: Asset): string => recipeFor(asset, asset.kind === "video" ? PROXY_VERSION : 2);

/** Match the current preparation or an existing, size-matched opaque video proxy. */
export const acceptsMediaRecipe = (asset: Asset, recipe: string): boolean =>
  recipe === mediaRecipe(asset) || (asset.kind === "video" && recipe === recipeFor(asset, 2));

const io = <A>(asset: string, source: string, task: () => Promise<A>) => Effect.tryPromise({ try: task, catch: (error) => error instanceof MediaFailure ? error : storageFailure(asset, source, error) });

async function filesUnder(root: string, prefix = ""): Promise<ReadonlyArray<string>> {
  const out: Array<string> = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) out.push(...await filesUnder(root, path));
    else if (entry.name !== "manifest.json" && !entry.name.startsWith(".")) out.push(path);
  }
  return out.sort();
}

export const publishMediaFile = (file: string, hash: string, bytes: number, options: MediaOptions): Effect.Effect<string, MediaFailure> => Effect.gen(function* () {
  const extension = extname(file);
  const contentType = extension === ".json" ? "application/json" : extension === ".mp4" ? "video/mp4" : extension === ".wav" ? "audio/wav" : "application/octet-stream";
  if (options.publish) {
    const url = yield* options.publish({ file, hash, bytes, contentType });
    if (!Schema.is(MediaUrl)(url)) return yield* new MediaFailure({ asset: "media store", source: url, reason: "invalid", retryable: false, message: "A media publisher must return an absolute HTTP(S) URL without embedded credentials." });
    return url;
  }
  if (!options.store) return yield* new MediaFailure({ asset: "media store", source: file, reason: "storage", retryable: false, message: "A portable remote-media build needs a media store. Set TONGUE_MEDIA_DIR and TONGUE_MEDIA_URL, provide media.store/media.publish, or declare an asset's prepared manifest URL." });
  const store = options.store;
  if (!Schema.is(MediaUrl)(store.baseUrl)) return yield* new MediaFailure({ asset: "media store", source: store.baseUrl, reason: "invalid", retryable: false, message: "The media store baseUrl must be an absolute HTTP(S) URL without embedded credentials." });
  const name = `${hash}${extension}`;
  yield* io("media store", file, async () => {
    await mkdir(store.directory, { recursive: true });
    const destination = join(store.directory, name);
    if (await verifiedMediaFile(destination, hash)) return;
    const partial = join(store.directory, `.${randomUUID()}.partial`);
    try { await copyFile(file, partial); await rename(partial, destination); }
    finally { await rm(partial, { force: true }); }
  });
  const url = new URL(name, store.baseUrl.endsWith("/") ? store.baseUrl : `${store.baseUrl}/`).href;
  return url;
});

const generated = Effect.fn("generatedMedia")(function* (asset: Asset, original: { readonly file: string; readonly hash: string }, options: MediaOptions) {
  const recipe = mediaRecipe(asset);
  const provider = yield* MediaPreparation;
  const root = join(mediaCacheDir(options), "prepared", createHash("sha256").update(`${original.hash}\0${recipe}${preparationKey(asset.kind, provider)}`).digest("hex"));
  const readPrepared = async (): Promise<LocalPrepared | null> => {
    try {
      const json: unknown = JSON.parse(await readFile(join(root, "prepared.json"), "utf8"));
      const parsed = Schema.decodeUnknownOption(LocalPrepared)(json);
      if (parsed._tag === "None" || parsed.value.recipe !== recipe || parsed.value.kind !== asset.kind) return null;
      for (const file of parsed.value.files) if (!await verifiedMediaFile(join(root, "files", file.path), file.hash)) return null;
      return parsed.value;
    } catch { return null; }
  };
  return yield* mediaLock(root, Effect.gen(function* () {
    const existing = yield* io(asset.name, asset.source, readPrepared);
    if (existing) return { root: join(root, "files"), media: existing, cached: true };
    const temporary = `${root}.${randomUUID()}.partial`;
    const files = join(temporary, "files");
    yield* io(asset.name, asset.source, () => mkdir(files, { recursive: true }));
    const project: Project = { kind: "module", root: dirname(original.file), film: "", workDir: temporary, assetsDir: files, outDir: temporary };
    const canonical: Asset = { ...asset, source: basename(original.file), name: "asset" };
    const build = Effect.gen(function* () {
      let duration: number | undefined;
      if (asset.kind === "audio") {
        const audioDir = join(files, "audio");
        yield* io(asset.name, asset.source, () => mkdir(join(audioDir, "asset"), { recursive: true }));
        if (provider) {
          duration = yield* provider.audio(original.file, join(audioDir, "asset.wav"), join(audioDir, "asset"));
        } else {
          duration = (yield* probeMedia(asset.name, original.file)).duration;
          const ffmpeg = yield* ffmpegPath;
          // File outputs keep long audio out of JS memory during preparation.
          yield* runTool(ffmpeg, ["-v", "error", "-y", "-i", original.file, "-vn", "-ac", "2", "-ar", "48000", "-c:a", "pcm_s16le", join(audioDir, "asset.wav")]);
          yield* runTool(ffmpeg, ["-v", "error", "-y", "-i", join(audioDir, "asset.wav"), "-c:a", "copy", "-f", "segment", "-segment_time", "4", join(audioDir, "asset", "%05d.wav")]);
        }
        const segments = yield* io(asset.name, asset.source, async () => {
          const names = (await readdir(join(audioDir, "asset"))).filter((name) => name.endsWith(".wav")).sort();
          const { readWav } = await import("@tongue-core/engine");
          let first = 0;
          const result: Array<{ readonly first: number; readonly samples: number; readonly path: string }> = [];
          for (const name of names) {
            const pcm = readWav(await Bun.file(join(audioDir, "asset", name)).bytes());
            const samples = pcm.channels[0]?.length ?? 0;
            result.push({ first, samples, path: `audio/asset/${name}` }); first += samples;
          }
          return result;
        });
        yield* io(asset.name, asset.source, () => Bun.write(join(audioDir, "asset", "info.json"), JSON.stringify({ sampleRate: 48000, channels: 2, segments })));
      } else {
        const imported = yield* importLocalAssets(project, [canonical]);
        duration = imported.durations.get(`${asset.kind}:asset`);
      }
      const paths = yield* io(asset.name, asset.source, () => filesUnder(files));
      const entries = yield* Effect.forEach(paths, (path) => io(asset.name, asset.source, async () => ({ path, hash: await fileHash(join(files, path)), bytes: Bun.file(join(files, path)).size })), { concurrency: options.concurrency ?? 4 });
      const media: LocalPrepared = { recipe, kind: asset.kind, files: entries, ...(duration === undefined ? {} : { duration }) };
      const accepted = yield* io(asset.name, asset.source, async () => {
        await Bun.write(join(temporary, "prepared.json"), JSON.stringify(media));
        await mkdir(dirname(root), { recursive: true });
        const previous = await readPrepared();
        if (previous) return previous;
        try { await rename(temporary, root); }
        catch {
          const winner = await readPrepared();
          if (winner) return winner;
          // Replace an incomplete/corrupted cache entry, never another process's valid result.
          await rm(root, { recursive: true, force: true });
          await rename(temporary, root);
        }
        return media;
      });
      return { root: join(root, "files"), media: accepted, cached: accepted !== media };
    });
    return yield* build.pipe(Effect.ensuring(Effect.promise(() => rm(temporary, { recursive: true, force: true }))));
  }));
}, withPreparationFallback);

/** Prepare once at ingestion; save this manifest at a stable URL for future builds. */
export const prepareMedia = Effect.fn("prepareMedia")(function* (asset: Asset, configuration: MediaOptions = {}) {
  if (!Schema.is(MediaUrl)(asset.source)) return yield* new MediaFailure({ asset: asset.name, source: asset.source, reason: "invalid", retryable: false, message: "prepareMedia needs an HTTP(S) original source URL without embedded credentials." });
  const options = mediaOptions(configuration);
  const original = yield* acquireMedia(`${asset.kind}:${asset.name}`, asset.source, asset.sha256, options);
  const prepared = yield* generated(asset, original, options);
  const files = yield* Effect.forEach(prepared.media.files, (file) => Effect.gen(function* () {
    yield* cachePreparedFile(join(prepared.root, file.path), file.hash, options);
    const url = yield* publishMediaFile(join(prepared.root, file.path), file.hash, file.bytes, options);
    return { ...file, url };
  }), { concurrency: options.concurrency ?? 4 });
  return { format: "tongue.media", version: 1, kind: asset.kind, source: { url: asset.source, hash: original.hash, bytes: original.bytes }, recipe: mediaRecipe(asset), files, ...(prepared.media.duration === undefined ? {} : { duration: prepared.media.duration }) } satisfies PreparedMedia;
});

export const importRemoteAsset = Effect.fn("importRemoteAsset")(function* (project: Project, asset: Asset, options: MediaOptions, portable: boolean) {
  const key = `${asset.kind}:${asset.name}`;
  let files: ReadonlyArray<AssetFile>;
  let original: MediaOriginal;
  let duration: number | undefined;
  let cached = true;
  // What the film declares comes first; a host that keeps prepared media is asked only for the rest.
  const manifest = asset.prepared ? asset.prepared : options.resolvePrepared ? yield* options.resolvePrepared(asset) : null;
  if (manifest) {
    const json = yield* readMedia(key, manifest, async (response): Promise<unknown> => response.json(), options);
    const media = yield* Schema.decodeUnknownEffect(PreparedMedia)(json).pipe(Effect.mapError((error) => new MediaFailure({ asset: key, source: manifest, reason: "invalid", retryable: false, message: `Invalid prepared media for ${key}: ${error.message}` })));
    // Hosts can pin an existing opaque proxy. Keep accepting that exact recipe and size.
    if (media.kind !== asset.kind || !acceptsMediaRecipe(asset, media.recipe) || (asset.sha256 !== undefined && media.source.hash !== asset.sha256)) return yield* new MediaFailure({ asset: key, source: asset.source, reason: "integrity", retryable: false, message: `${key}: the prepared media has a different source, kind or import recipe.` });
    files = media.files.map((file) => ({ ...file, path: bindMediaPath(file.path, asset.kind, asset.name) }));
    duration = media.duration;
    original = { kind: asset.kind, name: asset.name, source: asset.source, hash: media.source.hash, bytes: media.source.bytes };
    if (!portable) {
      for (const file of files.filter((file) => importedFiles(asset).includes(file.path))) {
        const acquired = yield* acquireMedia(key, file.url ?? "", file.hash, { ...options, timeoutMs: options.timeoutMs ?? 120_000 });
        yield* linkImported(project.assetsDir, file.path, acquired.file, key, asset.source);
      }
    }
  } else {
    const acquired = yield* acquireMedia(key, asset.source, asset.sha256, options);
    const prepared = yield* generated(asset, acquired, options);
    cached = prepared.cached;
    duration = prepared.media.duration;
    original = { kind: asset.kind, name: asset.name, source: asset.source, hash: acquired.hash, bytes: acquired.bytes };
    if (portable && !options.store && !options.publish) {
      const first = prepared.media.files[0];
      yield* publishMediaFile(first ? join(prepared.root, first.path) : prepared.root, first?.hash ?? "", first?.bytes ?? 0, options);
    }
    files = yield* Effect.forEach(prepared.media.files, (file) => Effect.gen(function* () {
      const local = join(prepared.root, file.path);
      yield* cachePreparedFile(local, file.hash, options);
      const path = bindMediaPath(file.path, asset.kind, asset.name);
      const url = portable || options.store || options.publish ? yield* publishMediaFile(local, file.hash, file.bytes, options) : undefined;
      if (!portable) yield* linkImported(project.assetsDir, path, join(mediaCacheDir(options), "originals", file.hash), key, asset.source);
      return { path, hash: file.hash, bytes: file.bytes, ...(url === undefined ? {} : { url }) };
    }), { concurrency: options.concurrency ?? 4 });
  }
  const required = [...importedFiles(asset), ...(asset.kind === "audio" ? [`audio/${asset.name}/info.json`, `audio/${asset.name}/00000.wav`] : asset.kind === "video" ? [`video/${asset.name}/proxy/00000.mp4`] : [])];
  if ((asset.kind === "audio" || asset.kind === "video") && !(duration !== undefined && duration > 0)) return yield* new MediaFailure({ asset: key, source: asset.source, reason: "invalid", retryable: false, message: `${key}: prepared media needs its duration.` });
  if (new Set(files.map((file) => file.path)).size !== files.length) return yield* new MediaFailure({ asset: key, source: asset.source, reason: "invalid", retryable: false, message: `${key}: prepared media has duplicate file paths.` });
  if (!required.every((path) => files.some((file) => file.path === path))) return yield* new MediaFailure({ asset: key, source: asset.source, reason: "invalid", retryable: false, message: `${key}: prepared media is missing required engine files.` });
  return { key, files, original, duration, cached };
});

const linkImported = (root: string, path: string, source: string, asset: string, url: string) => io(asset, url, async () => {
  const target = join(root, path);
  await mkdir(dirname(target), { recursive: true });
  await rm(target, { force: true });
  await linkFileAsync(source, target);
});
