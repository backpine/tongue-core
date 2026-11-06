import type { Json } from "@tongue-core/film";
import type { RasterName } from "../raster/rasters.ts";

// What a render reports: as it goes (RenderEvent: renderVideoEvents streams them, renderVideo's
// onStart and onProgress hear some), and when it's done (VideoResult).

export interface RenderStart {
  readonly frames: number;
  readonly width: number;
  readonly height: number;
  readonly raster: RasterName;
  readonly encoder: string;
  readonly workers: number;
}

/** One sound processor's run on one stem (or on the whole mix, "master"). */
export interface SoundReport {
  /** What it processed: "track voiceover", "clips a, b", "narration", "master". */
  readonly stem: string;
  /** The clips in it, by id. */
  readonly clips: ReadonlyArray<string>;
  /** The processor's key. */
  readonly processor: string;
  /** The same processor had already processed the same audio: its result was reused. */
  readonly cached: boolean;
  /** How long the processor took, in seconds (0 when cached). */
  readonly seconds: number;
  /** What the processor said about its work, if anything. */
  readonly report: Json | null;
}

export interface VideoResult {
  readonly out: string;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  /** Seconds of video. */
  readonly duration: number;
  readonly raster: RasterName;
  readonly encoder: string;
  readonly workers: number;
  /** How long the render took, in seconds, and its speed in frames per second. */
  readonly seconds: number;
  readonly fps: number;
  /** The sound processing that ran, in order (empty without any). */
  readonly sound: ReadonlyArray<SoundReport>;
}

export type RenderEvent =
  /** The request is checked and the raster and encoder are chosen; nothing is drawn yet. */
  | { readonly _tag: "Started"; readonly start: RenderStart }
  /** Frames drawn so far (at most twice a second, and once at the end). */
  | { readonly _tag: "Frames"; readonly frames: number; readonly total: number; readonly fps: number }
  /** A sound processor on a stem: started, its progress (0 to 1), done, or reused from the cache. */
  | { readonly _tag: "Sound"; readonly stem: string; readonly processor: string; readonly phase: "started" | "progress" | "done" | "cached"; readonly progress: number }
  /** Every frame is drawn and the sound is ready: the pieces are being joined into the MP4. */
  | { readonly _tag: "Joining" }
  /** The last event: the render's result. */
  | { readonly _tag: "Done"; readonly result: VideoResult };
