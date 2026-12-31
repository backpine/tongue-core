import type { Config, Effect, FileSystem, PlatformError } from "effect";
import type { ChildProcessSpawner } from "effect/process";
import type { MediaFailure } from "@tongue-core/project/media";
import type { EncoderName, EncoderSettings } from "../encode/encoders.ts";
import type { AssetFailure, BackendUnavailable, InvalidRequest, ProcessorFailure, RenderFailure, ToolFailure } from "../errors.ts";
import type { RasterName } from "../raster/rasters.ts";
import type { OpenFilm } from "../project.ts";
import type { SoundRule } from "../sound/Sound.ts";
import type { RenderEvent, RenderStart, VideoResult } from "./events.ts";

export interface VideoOptions {
  /** The MP4 to write (default: out/<name>.mp4 under the film's root, see defaultVideoOut). */
  readonly out?: string;
  /** Of the film's size (default 1). */
  readonly scale?: number;
  /** Frames [from, to) of the film (default: all of it). */
  readonly from?: number;
  readonly to?: number;
  /** Require hardware video decoding in native preparation and export. */
  readonly hardwareDecode?: boolean;
  /** Collect device timing where supported. */
  readonly gpuTiming?: boolean;
  readonly raster?: "auto" | RasterName;
  readonly encoder?: "auto" | EncoderName;
  readonly settings?: Partial<EncoderSettings>;
  /** Render processes. By default the provider chooses within device and memory limits. */
  readonly workers?: number;
  /** Segment length bounds in frames: how much a worker is given to draw at a time (default a
   *  quarter to half a second). Smaller segments share the work out more evenly at the end. */
  readonly segment?: { readonly min: number; readonly max: number };
  /** Native Apple H.264 exports only. Omit to preserve the original maximum-quality setting. */
  readonly appleH264Quality?: "standard" | "maximum";
  readonly audioBitrate?: string;
  /** Sound processing: stems of selected clips, and the whole mix, through processors, in order
   *  (see Sound and AudioProcessor). Default: none, and the soundtrack is mixed as it always is. */
  readonly sound?: ReadonlyArray<SoundRule>;
  /** Once the request is checked and the raster and encoder are chosen, before any frame is drawn. */
  readonly onStart?: (start: RenderStart) => void;
  readonly onProgress?: (progress: { readonly frames: number; readonly total: number; readonly fps: number }) => void;
}

export type RenderVideo = (
  film: OpenFilm, options: VideoOptions, emit: (event: RenderEvent) => Effect.Effect<void>,
) => Effect.Effect<VideoResult,
  InvalidRequest | RenderFailure | ToolFailure | BackendUnavailable | AssetFailure | MediaFailure |
  ProcessorFailure | PlatformError.PlatformError | Config.ConfigError,
  ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem>;
