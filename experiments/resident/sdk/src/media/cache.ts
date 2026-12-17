import { createHash, randomUUID } from "node:crypto";
import { link, mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { Asset } from "@tongue-core/film";
import { MediaFailure, MediaHash, readMedia, type MediaRequestOptions } from "@tongue-core/project/media";
import { Effect, Schema, Semaphore } from "effect";

export interface MediaUpload {
  readonly file: string;
  readonly hash: string;
  readonly bytes: number;
  readonly contentType: string;
}

export interface MediaOptions extends MediaRequestOptions {
  readonly cacheDir?: string;
  /** A built-in store: files are written here and exposed by the host at baseUrl. */
  readonly store?: { readonly directory: string; readonly baseUrl: string };
  /** An application can use object storage instead of the built-in directory store. */
  readonly publish?: (upload: MediaUpload) => Effect.Effect<string, MediaFailure>;
  /**
   * An application that keeps prepared media of its own answers here for a hosted asset that
   * declares no `prepared`: the URL of its `tongue.media` manifest, read and checked exactly as a
   * declared one is, or null when it keeps none (the asset is then prepared from its original, as
   * it is without this hook). An asset that declares `prepared` is never asked about, and neither
   * is a local file. Films import several assets at once, so answers may be asked for together.
   */
  readonly resolvePrepared?: (asset: Asset) => Effect.Effect<string | null, MediaFailure>;
  readonly concurrency?: number;
  readonly onProgress?: (progress: { readonly asset: string; readonly bytes: number; readonly total: number | null; readonly cached: boolean }) => void;
}

export const mediaCacheDir = (options: MediaOptions = {}): string => options.cacheDir ?? process.env["TONGUE_MEDIA_CACHE"] ?? join(process.env["XDG_CACHE_HOME"] ?? join(homedir(), ".cache"), "tongue", "media");
export function mediaOptions(options: MediaOptions = {}): MediaOptions {
  const directory = process.env["TONGUE_MEDIA_DIR"], baseUrl = process.env["TONGUE_MEDIA_URL"];
  return { ...options, ...(options.store === undefined && directory && baseUrl ? { store: { directory, baseUrl } } : {}) };
}

export interface AcquiredMedia { readonly file: string; readonly hash: string; readonly bytes: number }
const UrlIndex = Schema.Struct({ hash: MediaHash, etag: Schema.optionalKey(Schema.String), modified: Schema.optionalKey(Schema.String) });
const locks = new Map<string, { readonly semaphore: Semaphore.Semaphore; users: number }>();
export function mediaLock<A, E, R>(key: string, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
  return Effect.acquireUseRelease(Effect.sync(() => {
    const lock = locks.get(key) ?? { semaphore: Semaphore.makeUnsafe(1), users: 0 };
    lock.users++; locks.set(key, lock); return lock;
  }), (lock) => lock.semaphore.withPermit(effect), (lock) => Effect.sync(() => { if (--lock.users === 0) locks.delete(key); }));
}

export async function fileHash(file: string): Promise<string> {
  const hash = createHash("sha256");
  const reader = Bun.file(file).stream().getReader();
  try { for (;;) { const chunk = await reader.read(); if (chunk.done) break; hash.update(chunk.value); } }
  finally { reader.releaseLock(); }
  return hash.digest("hex");
}

/** A pinned file is verified on first use in each process; changed cache files are verified again. */
const verified = new Map<string, string>();
export async function verifiedMediaFile(file: string, hash: string): Promise<AcquiredMedia | null> {
  const info = await stat(file).catch(() => null);
  if (!info?.isFile()) return null;
  const fingerprint = `${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  if (verified.get(file) !== fingerprint) {
    if (await fileHash(file) !== hash) { await rm(file, { force: true }); verified.delete(file); return null; }
    verified.set(file, fingerprint);
    if (verified.size > 10_000) { const first = verified.keys().next(); if (!first.done) verified.delete(first.value); }
  }
  return { file, hash, bytes: info.size };
}

/** Streaming and atomic: original footage never enters the project, build or a whole-file buffer. */
export const acquireMedia = (asset: string, source: string, expected: string | undefined, options: MediaOptions = {}): Effect.Effect<AcquiredMedia, MediaFailure> => {
  const root = join(mediaCacheDir(options), "originals");
  return mediaLock(`${root}:${expected ?? source}`, Effect.gen(function* () {
    const indexFile = join(mediaCacheDir(options), "urls", createHash("sha256").update(source).digest("hex"));
    const previous = expected ? null : yield* Effect.promise(async () => {
      try { const json: unknown = JSON.parse(await readFile(indexFile, "utf8")); const parsed = Schema.decodeUnknownOption(UrlIndex)(json); return parsed._tag === "Some" ? parsed.value : null; }
      catch { return null; }
    });
    if (expected !== undefined && !Schema.is(MediaHash)(expected)) return yield* new MediaFailure({ asset, source, reason: "invalid", retryable: false, message: `${asset}: expected a lowercase SHA-256 content hash.` });
    const previousFile = previous ? yield* Effect.tryPromise({ try: () => verifiedMediaFile(join(root, previous.hash), previous.hash), catch: (error) => storageFailure(asset, source, error) }) : null;
    if (expected) {
      const hit = yield* Effect.tryPromise({ try: () => verifiedMediaFile(join(root, expected), expected), catch: (error) => storageFailure(asset, source, error) });
      if (hit) { options.onProgress?.({ asset, bytes: hit.bytes, total: hit.bytes, cached: true }); return hit; }
    }
    yield* Effect.tryPromise({ try: () => mkdir(root, { recursive: true }), catch: (error) => storageFailure(asset, source, error) });
    return yield* readMedia(asset, source, async (response, signal) => {
      if (response.status === 304 && previousFile) return previousFile;
      if (!response.body || response.status === 304) throw new MediaFailure({ asset, source, reason: "invalid", retryable: false, message: `${asset}: no media body at ${source}.` });
      const partial = join(root, `.${randomUUID()}.partial`);
      const file = await open(partial, "wx");
      const hash = createHash("sha256");
      const length = response.headers.get("content-length");
      const total = length === null ? null : Number(length);
      let bytes = 0;
      const reader = response.body.getReader();
      try {
        for (;;) {
          signal.throwIfAborted();
          const chunk = await reader.read();
          if (chunk.done) break;
          hash.update(chunk.value);
          let at = 0;
          while (at < chunk.value.length) at += (await file.write(chunk.value.subarray(at))).bytesWritten;
          bytes += chunk.value.length;
          options.onProgress?.({ asset, bytes, total, cached: false });
        }
        if (total !== null && bytes !== total && !response.headers.get("content-encoding")) throw new Error(`incomplete body (${bytes} of ${total} bytes)`);
        const digest = hash.digest("hex");
        if (expected && digest !== expected) throw new MediaFailure({ asset, source, reason: "integrity", retryable: false, message: `${asset}: SHA-256 mismatch downloading ${source}; expected ${expected}, received ${digest}.` });
        await file.close();
        const target = join(root, digest);
        await rename(partial, target);
        if (!expected) {
          const etag = response.headers.get("etag"), modified = response.headers.get("last-modified");
          await mkdir(dirname(indexFile), { recursive: true });
          const temporaryIndex = `${indexFile}.${randomUUID()}.partial`;
          try {
            await Bun.write(temporaryIndex, JSON.stringify({ hash: digest, ...(etag ? { etag } : {}), ...(modified ? { modified } : {}) }));
            await rename(temporaryIndex, indexFile);
          } finally { await rm(temporaryIndex, { force: true }); }
        }
        return { file: target, hash: digest, bytes };
      } finally {
        await reader.cancel().catch(() => undefined);
        await file.close().catch(() => undefined);
        await rm(partial, { force: true });
      }
    }, { ...options, timeoutMs: options.timeoutMs ?? 30 * 60_000, ...(previous && previousFile ? { headers: { ...options.headers, ...(previous.etag ? { "if-none-match": previous.etag } : previous.modified ? { "if-modified-since": previous.modified } : {}) } } : {}) });
  }));
};

export function storageFailure(asset: string, source: string, error: unknown): MediaFailure {
  return new MediaFailure({ asset, source, reason: "storage", retryable: false, message: `${asset}: ${error instanceof Error ? error.message : String(error)}` });
}

/** Prepared bytes join the same content cache, avoiding a download back from the host's store. */
export const cachePreparedFile = (file: string, hash: string, options: MediaOptions) => Effect.tryPromise({
  try: async () => {
    const root = join(mediaCacheDir(options), "originals"), target = join(root, hash);
    if (await verifiedMediaFile(target, hash)) return;
    await mkdir(root, { recursive: true });
    try { await link(file, target); }
    catch (error) { if (!await verifiedMediaFile(target, hash)) throw error; }
  },
  catch: (error) => storageFailure("prepared media", file, error),
});
