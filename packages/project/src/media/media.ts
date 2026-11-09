import { Effect, Schema } from "effect";

/** Media identity is independent of its location and of the asset's name in a film. */
export const MediaHash = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/));
export const MediaKind = Schema.Literals(["font", "image", "audio", "video"]);
export const MediaUrl = Schema.String.check(Schema.makeFilter<string>((value) => {
  try { const url = new URL(value); return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password; }
  catch { return false; }
}));
export const MediaPath = Schema.String.check(Schema.makeFilter<string>((value) => value.length > 0 && !value.startsWith("/") && !value.includes("\\") && value.split("/").every((part) => part !== ".." && part !== "." && part.length > 0)));
export const MediaOriginal = Schema.Struct({
  kind: MediaKind, name: Schema.String, source: MediaUrl, hash: MediaHash,
  bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
});
export type MediaOriginal = typeof MediaOriginal.Type;

/** Paths use the canonical asset name "asset"; a project binds them to its own asset names. */
export const PreparedFile = Schema.Struct({
  path: MediaPath, hash: MediaHash, bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)), url: MediaUrl,
});
export const PreparedMedia = Schema.Struct({
  format: Schema.Literal("tongue.media"), version: Schema.Literal(1), kind: MediaKind,
  source: Schema.Struct({ url: MediaUrl, hash: MediaHash, bytes: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)) }),
  duration: Schema.optionalKey(Schema.Finite.check(Schema.isGreaterThan(0))),
  /** Import recipe version and sizing, so incompatible previews are never reused. */
  recipe: Schema.String,
  files: Schema.Array(PreparedFile),
});
export type PreparedMedia = typeof PreparedMedia.Type;

export class MediaFailure extends Schema.TaggedError<MediaFailure>()("MediaFailure", {
  asset: Schema.String, source: Schema.String,
  reason: Schema.Literals(["network", "http", "integrity", "invalid", "storage"]),
  status: Schema.optionalKey(Schema.Number), retryable: Schema.Boolean, message: Schema.String,
  retryAfterMs: Schema.optionalKey(Schema.Number),
}) {}

export interface MediaRequestOptions {
  /** A host can refresh signed URLs or supply authorization here. Never serialized into a build. */
  readonly request?: (url: string, signal: AbortSignal, headers?: Readonly<Record<string, string>>) => Promise<Response>;
  readonly headers?: Readonly<Record<string, string>>;
  /** Retries after the first attempt. Default 2. */
  readonly retries?: number;
  readonly timeoutMs?: number;
  readonly retryDelayMs?: number;
}

export const isRemoteSource = (source: string): boolean => /^https?:\/\//i.test(source);
const message = (error: unknown) => error instanceof Error ? error.message : String(error);

/** The response body is consumed inside the retry boundary, including interrupted transfers. */
export const readMedia = <A>(asset: string, url: string, consume: (response: Response, signal: AbortSignal) => Promise<A>, options: MediaRequestOptions = {}): Effect.Effect<A, MediaFailure> => Effect.gen(function* () {
  if (!Schema.is(MediaUrl)(url)) return yield* new MediaFailure({ asset, source: url, reason: "invalid", retryable: false, message: `${asset}: media requires an absolute HTTP(S) URL without embedded credentials.` });
  const retries = Math.max(0, Math.min(10, options.retries ?? 2));
  for (let attempt = 0; ; attempt++) {
    const result = yield* Effect.tryPromise({
      try: async (signal) => {
        const abort = AbortSignal.any([signal, AbortSignal.timeout(options.timeoutMs ?? 120_000)]);
        const response = await (options.request ?? ((source, cancel, headers) => fetch(source, { signal: cancel, headers })))(url, abort, options.headers);
        if (!response.ok && response.status !== 304) {
          await response.body?.cancel();
          const retry = response.headers.get("retry-after");
          const delay = retry === null ? 0 : /^\d+$/.test(retry) ? Number(retry) * 1000 : Math.max(0, Date.parse(retry) - Date.now());
          throw new MediaFailure({ asset, source: url, reason: "http", status: response.status, retryable: response.status === 408 || response.status === 429 || response.status >= 500, ...(Number.isFinite(delay) && delay > 0 ? { retryAfterMs: Math.min(60_000, delay) } : {}), message: `${asset}: ${url} returned HTTP ${response.status}.` });
        }
        return consume(response, abort);
      },
      catch: (error) => error instanceof MediaFailure ? error : new MediaFailure({ asset, source: url, reason: "network", retryable: true, message: `${asset}: ${url} could not be downloaded: ${message(error)}` }),
    }).pipe(Effect.result);
    if (result._tag === "Success") return result.success;
    if (!result.failure.retryable || attempt >= retries) return yield* result.failure;
    yield* Effect.sleep(result.failure.retryAfterMs ?? Math.min(5000, (options.retryDelayMs ?? 200) * 2 ** attempt));
  }
});

/** Shared virtual path binding keeps the engine independent of URLs and storage. */
export function bindMediaPath(path: string, kind: string, name: string): string {
  if (kind === "font") return path.replace(/^fonts\/asset(?=\.)/, `fonts/${name}`);
  if (kind === "image") return path.replace(/^images\/asset(?=\.)/, `images/${name}`);
  if (kind === "audio") return path.replace(/^audio\/asset(?=[/.])/, `audio/${name}`);
  return path.replace(/^video\/asset\//, `video/${name}/`);
}
