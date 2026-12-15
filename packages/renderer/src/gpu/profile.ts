import { Effect } from "effect";
import { sizeAtScale } from "@tongue-core/engine";
import { InvalidRequest, type VideoOptions } from "@tongue-core/sdk";
import type { Codec } from "./protocol.ts";

export const profile = "amd-linux-sdr30";
export const budgetMiB = 256;
const invalid = (message: string) => new InvalidRequest({ message });

interface Timeline {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly length: number;
}

export const planExport = Effect.fn("GPU.plan")(function* (timeline: Timeline, options: VideoOptions, available: number | null) {
  const scale = options.scale ?? 1;
  const from = options.from ?? 0;
  const to = options.to ?? timeline.length;
  const requested = options.workers ?? 1;
  if (!(scale > 0 && scale <= 4) || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > timeline.length)
    return yield* invalid("Invalid scale or frame range");
  if (!Number.isInteger(requested) || requested < 1 || requested > 4 || options.segment)
    return yield* invalid("AMD uses 1–4 workers with contiguous ranges");
  if (options.raster && options.raster !== "auto" && options.raster !== "gpu")
    return yield* invalid("AMD requires the GPU raster");
  if (options.encoder && !["auto", "vaapi-h264", "vaapi-hevc"].includes(options.encoder))
    return yield* invalid("AMD requires a hardware H.264 or HEVC encoder");
  const codec: Codec = options.encoder === "vaapi-hevc" ? "hevc" : "h264";
  const { width, height } = sizeAtScale(timeline, scale);
  if (timeline.fps !== 30 || width % 16 || height % 2 || width < 128 || width > 1920 || height < 128 || height > 1080 ||
      (codec === "hevc" && (width !== 1920 || height !== 1080)))
    return yield* invalid("AMD SDR30 requires 30 fps, width 128–1920 in steps of 16 and even height 128–1080. HEVC requires 1920×1080.");
  const qp = options.settings?.qp ?? 12;
  if (!Number.isInteger(qp) || qp < 1 || qp > 51 || Object.keys(options.settings ?? {}).some(key => key !== "qp"))
    return yield* invalid("AMD supports constant QP from 1 to 51");
  const bitrate = options.audioBitrate ?? "320k";
  const bps = /^\d+k?$/.test(bitrate) ? Number(bitrate.replace("k", "000")) : 0;
  if (bps < 64000 || bps > 512000) return yield* invalid("Expected 64–512 kbps AAC");
  const frames = to - from;
  const workers = Math.min(requested, frames);
  // Leave room for Bun, Mesa, the raster and the shared soundtrack alongside the NV12 pool.
  const perWorker = budgetMiB + 1280;
  if (available !== null && available < workers * perWorker + 256) return yield* invalid("Insufficient memory for requested GPU workers");
  const boundary = (i: number) => from + Math.floor(i * frames / workers);
  const pieces = Array.from({ length: workers }, (_, i) => ({ from: boundary(i), to: boundary(i + 1) }));
  return { codec, width, height, from, to, frames, workers, scale, qp, bps, bitrate, pieces, perWorker };
});
