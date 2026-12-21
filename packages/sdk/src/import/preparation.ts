import { Context, Effect } from "effect";
import type { RgbaImage, VideoAlpha } from "@tongue-core/engine";
import { AssetFailure } from "../errors.ts";
import type { FileSystem } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import type { MediaFacts } from "./media.ts";

type Prepare<A> = Effect.Effect<A, AssetFailure, FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner>;
export interface ProxyInput {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly alpha?: VideoAlpha;
}

/** One import policy for local and downloaded originals. A strict renderer provides all
 * operations before openFilm. Unsupported inputs must fail before any external fallback. */
export interface Preparation {
  readonly revision: string;
  /** Retry a complete operation once, including inspection and cache lookup. */
  readonly fallback?: (failure: AssetFailure) => Prepare<Preparation>;
  readonly inspect: (file: string) => Prepare<MediaFacts>;
  readonly audio: (file: string, output: string, segments?: string) => Prepare<number>;
  readonly poster: (file: string, seconds: number, width: number, height: number, alpha?: VideoAlpha) => Prepare<RgbaImage>;
  readonly proxy: (file: string, video: ProxyInput, dir: string) => Prepare<void>;
}

export const MediaPreparation = Context.Reference<Preparation | undefined>("@tongue-core/sdk/MediaPreparation", {
  defaultValue: () => undefined,
});

// Older native entries may contain CPU segments under a GPU revision.
export const preparationKey = (kind: string, provider?: Preparation) =>
  provider ? provider.revision + (kind === "video" ? "/coverage1" : "") : "";

export const withPreparationFallback = <A, E, R>(operation: Effect.Effect<A, E, R>) => Effect.gen(function* () {
  const provider = yield* MediaPreparation;
  if (!provider?.fallback) return yield* operation;
  const { fallback, ...primary } = provider;
  const attempt = (producer: Preparation) => Effect.provideService(operation, MediaPreparation, producer);
  return yield* attempt(primary).pipe(Effect.catch((error): Effect.Effect<A, E | AssetFailure, R | FileSystem.FileSystem | ChildProcessSpawner.ChildProcessSpawner> =>
    error instanceof AssetFailure && error.deviceFailure
      ? Effect.flatMap(fallback(error), attempt)
      : Effect.fail(error)));
});
