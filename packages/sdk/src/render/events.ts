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
  /** Why that many workers: as asked, one per physical core, as many as the memory available
   *  holds, or as many as there are segments; and the memory each is expected to use at its
   *  peak, against what was available when the render started (MiB; null where unknown). */
  readonly budget: { readonly limit: "requested" | "cores" | "memory" | "segments"; readonly perWorker: number; readonly available: number | null };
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

/** The stages of drawing a frame in a render worker, in order: waiting for its video frames, building
 *  its display list (evaluating the scenes), handing images, glyphs and video frames to the raster,
 *  drawing (and converting to YUV), handing the frame to the encoder (waiting when it is behind), and
 *  waiting at the end for the encoders to finish. */
export type Stage = "decode" | "compose" | "upload" | "raster" | "encode" | "finish";
export const STAGES: ReadonlyArray<Stage> = ["decode", "compose", "upload", "raster", "encode", "finish"];

/** Counts for one native video session. Memory values are per-worker high
 * water marks in KiB. Driver memory samples may be unavailable (zero). */
export interface DeviceWorkerReport {
  readonly device: string;
  readonly driver: string;
  readonly decoded: number;
  readonly encoded: number;
  readonly alphaFrames: number;
  /** VP9 color/mask pairs uploaded after CPU decoding during NVIDIA export. */
  readonly cpuVp9Frames?: number;
  readonly softwareVideoFrames?: number;
  readonly videoUploads?: ReadonlyArray<{ readonly reason: string; readonly frames: number }>;
  /** Milliseconds. Null GPU values mean the hardware clock was unavailable. */
  readonly timing?: {
    readonly draw: number | null; readonly convert: number | null;
    readonly wait: number | null; readonly submit: number | null; readonly drain: number | null;
  };
  readonly hostFrames: number;
  readonly starts: number;
  readonly seeks: number;
  readonly hits: number;
  readonly holds: number;
  readonly skipped: number;
  readonly surfaces: number;
  readonly retainedSurfaces: number;
  readonly peakSurfaces: number;
  readonly imports: number;
  readonly waits: number;
  readonly peakSurfaceKiB: number;
  readonly peakVramKiB: number;
  readonly peakGttKiB: number;
  readonly maxRssKiB: number;
}

/** Identity of the selected implementation, independent of the SDK release. */
export interface BackendPackage {
  readonly name: string;
  readonly version: string;
  readonly api: number;
  readonly sha256: string;
}

/** Where a render's time went. */
export interface RenderProfile {
  readonly budget?: RenderStart["budget"];
  /** Hardware evidence provided by a native renderer, one record per worker. */
  readonly device?: {
    readonly provider: string;
    readonly preparedBy?: string;
    readonly preparationRevision?: string;
    readonly hardwareDecode?: boolean;
    /** Maximum allocation for each worker's video surface pool, in MiB. */
    readonly surfaceBudgetMiB?: number;
    /** VideoToolbox H.264 rate control. The target is a long-term average in bits per second. */
    readonly appleH264?: { readonly quality: "standard"; readonly targetBps: number } | { readonly quality: "maximum" };
    readonly backendPackage?: BackendPackage;
    readonly fallbackReason?: string;
    readonly node: string;
    readonly workers: ReadonlyArray<DeviceWorkerReport>;
  };
  /** Milliseconds by stage, summed over every worker and frame (workers run side by side, so these
   *  add up to more than the render took). */
  readonly stages: Readonly<Record<Stage, number>>;
  /** Video decoders started (once per video per seek), and frames decoded only to reach another. */
  readonly decoders: { readonly starts: number; readonly skipped: number };
  /** Pieces encoded and joined: one per contiguous stretch a worker drew. */
  readonly pieces: number;
  /** Seconds of the render's own time: getting ready (checks, choosing backends), drawing (until the
   *  last worker is done), then waiting for the soundtrack, then joining the pieces. */
  readonly wall: { readonly setup: number; readonly drawing: number; readonly soundtrack: number; readonly join: number };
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
  readonly profile: RenderProfile;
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
