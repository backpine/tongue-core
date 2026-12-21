import { Effect } from "effect";
import { AUTO_ENCODERS, DEFAULT_SETTINGS, ENCODER_NAMES, ENCODER_SUMMARIES, encoderSpec, encoderWorks, type EncoderName } from "./encode/encoders.ts";
import { autoRaster, RASTERS, type RasterName } from "./raster/rasters.ts";
import { ffmpegPath } from "./tools.ts";

// What this machine can render with: every raster and encoder, probed for real (an encoder is
// tried with a short encode through its exact arguments).

export interface VideoLimits {
  readonly width: number;
  readonly height: number;
  readonly minWidth?: number;
  readonly minHeight?: number;
}

export interface BackendsReport {
  /** Physical axes measured on the current device. Profiles can impose additional limits. */
  readonly limits?: { readonly h264: VideoLimits; readonly hevc?: VideoLimits; readonly vp9?: VideoLimits };
  readonly rasters: ReadonlyArray<{ readonly name: RasterName; readonly available: boolean; readonly exact: boolean; readonly summary: string }>;
  readonly encoders: ReadonlyArray<{ readonly name: EncoderName; readonly available: boolean; readonly hardware: boolean; readonly tested: boolean; readonly summary: string }>;
  /** What `auto` picks here. */
  readonly auto: { readonly raster: RasterName; readonly encoder: EncoderName | null };
}

export const listBackends = Effect.fn("listBackends")(function* () {
  const ffmpeg = yield* ffmpegPath;
  const encoders = yield* Effect.forEach(ENCODER_NAMES, (name) => Effect.promise(async () => {
    const spec = encoderSpec(name, DEFAULT_SETTINGS, 30);
    return { name, available: await encoderWorks(ffmpeg, spec), hardware: spec.hardware, tested: spec.tested, summary: ENCODER_SUMMARIES[name] };
  }), { concurrency: "unbounded" });
  const report: BackendsReport = {
    rasters: RASTERS.map((r) => ({ name: r.name, available: r.available(), exact: r.exact, summary: r.summary })),
    encoders,
    auto: { raster: autoRaster().name, encoder: AUTO_ENCODERS.find((n) => encoders.some((e) => e.name === n && e.available)) ?? null },
  };
  return report;
});
