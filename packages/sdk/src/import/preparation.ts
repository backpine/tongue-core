import { Context, type Effect } from "effect";
import type { RgbaImage, VideoAlpha } from "@tongue-core/engine";
import type { AssetFailure } from "../errors.ts";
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
  readonly inspect: (file: string) => Prepare<MediaFacts>;
  readonly audio: (file: string, output: string, segments?: string) => Prepare<number>;
  readonly poster: (file: string, seconds: number, width: number, height: number, alpha?: VideoAlpha) => Prepare<RgbaImage>;
  readonly proxy: (file: string, video: ProxyInput, dir: string) => Prepare<void>;
}

export const MediaPreparation = Context.Reference<Preparation | undefined>("@tongue-core/sdk/MediaPreparation", {
  defaultValue: () => undefined,
});
