import { availableParallelism } from "node:os";
import { Effect } from "effect";
import { sizeAtScale } from "@tongue-core/engine";
import { InvalidRequest, nativeRasterAvailable, type RasterName, type VideoOptions } from "@tongue-core/sdk";
import type { Backend, Codec } from "./protocol.ts";
import { supportsApple } from "../apple/output.ts";
import { frameSize, minimumSize, supportedRate, supportsAMD, surfaceBudget, type EncodeLimits } from "../gpu/output.ts";

export const profile = "amd-linux-sdr";
export const appleProfile = "apple-macos-sdr";
export const cpuProfile = "cpu-linux-sdr";
export const profiles = { amd: profile, apple: appleProfile, cpu: cpuProfile, nvidia: "nvidia-linux-sdr" };
export const budgetMiB = 256;
const invalid = (message: string) => new InvalidRequest({ message });

interface Timeline {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly length: number;
}

export const planExport = Effect.fn("NativeVideo.plan")(function* (
  timeline: Timeline, options: VideoOptions, available: number | null, backend: Backend = "amd",
  inputPixels: readonly number[] = [], cores = availableParallelism(), outputs?: EncodeLimits,
) {
  const scale = options.scale ?? 1;
  const from = options.from ?? 0;
  const to = options.to ?? timeline.length;
  const requested = options.workers;
  if (!(scale > 0 && scale <= 4) || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > timeline.length)
    return yield* invalid("Invalid scale or frame range");
  const amd = backend === "amd";
  const apple = backend === "apple";
  const nvidia = backend === "nvidia";
  const gpu = backend !== "cpu";
  const limit = amd ? 4 : gpu ? 2 : 16;
  if ((requested !== undefined && (!Number.isInteger(requested) || requested < 1 || requested > limit)) || options.segment)
    return yield* invalid("Expected 1–" + limit + " workers with contiguous ranges");
  const codec: Codec = options.encoder?.endsWith("-hevc") || options.encoder === "x265" ? "hevc" : "h264";
  const { width, height } = sizeAtScale(timeline, scale);
  const fps = timeline.fps;
  const settings = options.settings ?? {};
  const qp = apple ? 0 : gpu ? settings.qp ?? 12 : settings.crf ?? 14;
  const preset = settings.preset ?? "veryfast";
  const threads = settings.threads ?? 2;
  const gop = settings.gop ?? 2 * fps;
  let raster: RasterName;
  if (apple) {
    raster = "gpu";
    if (options.raster && !["auto", "gpu"].includes(options.raster))
      return yield* invalid("Apple requires the Metal GPU raster");
    if (options.encoder && !["auto", "videotoolbox-h264", "videotoolbox-hevc"].includes(options.encoder))
      return yield* invalid("Apple requires a VideoToolbox encoder");
    if (!supportsApple({ width, height }, fps, outputs?.[codec]))
      return yield* invalid("Apple requires even dimensions from 128 through 4K at 24/25/30/50/60 fps");
    if (Object.keys(settings).length) return yield* invalid("VideoToolbox uses automatic quality. Omit encoder settings.");
  } else if (nvidia) {
    raster = "gpu";
    if (options.raster && !["auto", "gpu"].includes(options.raster))
      return yield* invalid("NVIDIA requires the GPU raster");
    if (options.encoder && !["auto", "nvenc-h264", "nvenc-hevc"].includes(options.encoder))
      return yield* invalid("NVIDIA requires an NVENC H.264 or HEVC encoder");
    const limit = outputs?.[codec];
    const { width: minWidth, height: minHeight } = minimumSize(limit);
    if (!frameSize(width, height) || !supportedRate(fps) || width < minWidth || height < minHeight ||
        (limit && (width > limit.width || height > limit.height)))
      return yield* invalid("NVENC requires even dimensions from " + minWidth + "×" + minHeight + " through 4K within device limits at 24/25/30/50/60 fps");
    if (!Number.isInteger(qp) || qp < 1 || qp > 51 || Object.keys(settings).some(key => key !== "qp"))
      return yield* invalid("NVENC supports constant QP from 1 to 51");
  } else if (amd) {
    raster = "gpu";
    if (options.raster && options.raster !== "auto" && options.raster !== "gpu")
      return yield* invalid("AMD requires the GPU raster");
    if (options.encoder && !["auto", "vaapi-h264", "vaapi-hevc"].includes(options.encoder))
      return yield* invalid("AMD requires a hardware H.264 or HEVC encoder");
    if (!supportsAMD({ width, height }, fps, codec === "hevc", outputs))
      return yield* invalid("AMD requires even dimensions from 128 through 4K within device limits and 24, 25, 30, 50 or 60 fps.");
    if (!Number.isInteger(qp) || qp < 1 || qp > 51 || Object.keys(settings).some(key => key !== "qp"))
      return yield* invalid("AMD supports constant QP from 1 to 51");
  } else {
    if (options.raster === "gpu" || (options.encoder && !["auto", "x264", "x265"].includes(options.encoder)))
      return yield* invalid("CPU rendering requires a software raster and x264 or x265");
    raster = options.raster === "wasm" || !nativeRasterAvailable() ? "wasm" : "native";
    if (options.raster === "native" && raster !== "native") return yield* invalid("Native CPU raster unavailable");
    const min = codec === "hevc" ? 64 : 2;
    if (width < min || height < min || width > 4096 || height > 2304 || width % 2 || height % 2 ||
        !Number.isInteger(fps) || fps < 1 || fps > 120 || 48000 % fps !== 0)
      return yield* invalid("CPU output needs even dimensions up to 4096×2304 and an integer frame rate dividing 48000");
    if (settings.qp != null || settings.x264Params || !Number.isInteger(qp) || qp < 0 || qp > 51 ||
        !Number.isInteger(threads) || threads < 1 || threads > 16 || !Number.isInteger(gop) || gop < 1 || gop > 65535 ||
        !["ultrafast","superfast","veryfast","faster","fast","medium","slow","slower","veryslow"].includes(preset))
      return yield* invalid("Invalid software settings. Use CRF 0–51, a supported preset, GOP and thread count.");
  }
  const encoder = apple ? "videotoolbox-" + codec :
    gpu ? (nvidia ? "nvenc-" : "vaapi-") + codec + " qp " + qp :
    (codec === "hevc" ? "x265 " : "x264 ") + preset + " crf " + qp;
  const bitrate = options.audioBitrate ?? "320k";
  const bps = /^\d+k?$/.test(bitrate) ? Number(bitrate.replace("k", "000")) : 0;
  if (bps < 64000 || bps > 512000) return yield* invalid("Expected 64–512 kbps AAC");
  const frames = to - from;
  // Reject work the MP4 writer cannot finish before starting any workers.
  const audioPackets = Math.ceil(frames * (48000 / fps) / 1024) + 2;
  if (frames > fps * 7200 || frames + audioPackets > 1_000_000)
    return yield* invalid("MP4 output exceeds two hours or one million combined audio and video samples");
  // Reserve for the two largest active decoders, a full raster working set
  // and encoder lookahead. A single worker avoids startup costs on short clips.
  const pixels = [...inputPixels].sort((a, b) => b - a).slice(0, 2).reduce((a, b) => a + b, 0);
  const slow = ["slow", "slower", "veryslow"].includes(preset);
  // Up to 32 NVDEC slots plus mapped and GLES planes, 1.5 bytes per pixel.
  const surfaces = nvidia ? Math.max(256, Math.ceil((pixels * 51 + width * height * 3) / 1048576) + 32) :
    apple ? Math.max(256, Math.ceil((pixels * 24 + width * height * 12) / 1048576) + 32) : amd ? surfaceBudget(width, height, pixels, codec === "hevc") : budgetMiB;
  // Live textures, layers and staging scale independently of the NV12 pool.
  const perWorker = gpu ? surfaces + 1024 + Math.ceil((width * height * 96 + pixels * 16) / 1048576) :
    512 + Math.ceil((width * height * (slow ? 832 : 512) + pixels * 64) / 1048576);
  const parallel = Math.max(1, Math.min(gpu ? 2 : 4, Math.floor(cores / (gpu ? 4 : Math.max(2, threads)))));
  const segments = Math.max(1, Math.floor(frames / (gpu ? 180 : 90)));
  const fit = available === null ? limit : Math.max(0, Math.floor((available - 256) / perWorker));
  const workers = requested === undefined ? Math.min(segments, parallel, fit) : Math.min(requested, frames);
  if (workers < 1 || workers > fit)
    return yield* invalid("Insufficient memory for requested workers (" + perWorker + " MiB each plus 256 MiB reserve)");
  const reason: "requested" | "segments" | "memory" | "cores" = requested !== undefined
    ? workers < requested ? "segments" : "requested"
    : workers === segments ? "segments" : workers === parallel ? "cores" : "memory";
  const budget = { limit: reason, perWorker, available };
  const boundary = (i: number) => from + Math.floor(i * frames / workers);
  const pieces = Array.from({ length: workers }, (_, i) => ({ from: boundary(i), to: boundary(i + 1) }));
  return { budgetMiB: surfaces, codec, width, height, from, to, frames, workers, scale, qp, bps, bitrate, pieces, perWorker, budget, raster, encoder, preset, gop, threads, fps };
});
