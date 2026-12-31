import { availableParallelism } from "node:os";
import { Effect } from "effect";
import { sizeAtScale } from "@tongue-core/engine";
import { InvalidRequest, nativeRasterAvailable, type RasterName, type VideoOptions } from "@tongue-core/sdk";
import type { Backend } from "./protocol.ts";
import { backends, outputIssue, requestedCodec } from "../backends/definitions.ts";
import type { EncodeLimits } from "../gpu/output.ts";

const invalid = (message: string) => new InvalidRequest({ message });

function appleRateControl(width: number, height: number, fps: number, mode: VideoOptions["appleH264Quality"]):
  { quality: "standard"; targetBps: number } | { quality: "maximum" } {
  if (mode !== "standard") return { quality: "maximum" };
  // Scale with the delivered frame area and allow extra bits for high frame rates.
  const rate = 12 * (width * height / (1920 * 1080)) ** 0.75 * (fps > 30 ? 1.5 : 1);
  return { quality: "standard", targetBps: Math.max(1, Math.round(rate)) * 1_000_000 };
}

interface Timeline {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly length: number;
}

export const planExport = Effect.fn("NativeVideo.plan")(function* (
  timeline: Timeline, options: VideoOptions, available: number | null, backend: Backend,
  inputPixels: readonly number[] = [], cores = availableParallelism(), outputs?: EncodeLimits,
) {
  const scale = options.scale ?? 1;
  const from = options.from ?? 0;
  const to = options.to ?? timeline.length;
  const requested = options.workers;
  if (!(scale > 0 && scale <= 4) || !Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to <= from || to > timeline.length)
    return yield* invalid("Invalid scale or frame range");
  const definition = backends[backend];
  const { maxWorkers: limit, quality, encoders, vendor } = definition;
  const gpu = definition.kind === "gpu";
  const codec = requestedCodec(options);
  const { width, height } = sizeAtScale(timeline, scale);
  const fps = timeline.fps;
  const issue = outputIssue(definition, { width, height }, fps, codec, requested ?? 1, outputs);
  if (issue) return yield* invalid(issue.message);
  if (options.segment) return yield* invalid("Native workers require contiguous ranges");
  if (options.encoder && options.encoder !== "auto" && options.encoder !== encoders[codec])
    return yield* invalid(vendor + " requires a compatible encoder");
  const mode = options.appleH264Quality;
  if (mode !== undefined && (backend !== "apple" || codec !== "h264" || (mode !== "standard" && mode !== "maximum")))
    return yield* invalid("Apple quality requires native H.264 and either standard or maximum");
  const appleH264 = backend === "apple" && codec === "h264" ? appleRateControl(width, height, fps, mode) : undefined;
  const settings = options.settings ?? {};
  const qp = quality === "videotoolbox" ? 0 : gpu ? settings.qp ?? 12 : settings.crf ?? 14;
  const preset = settings.preset ?? "veryfast";
  const threads = settings.threads ?? 2;
  const gop = settings.gop ?? 2 * fps;
  let raster: RasterName;
  if (gpu) {
    raster = "gpu";
    if (options.raster && options.raster !== "auto" && options.raster !== "gpu")
      return yield* invalid(vendor + " requires the GPU raster");
    if (quality === "videotoolbox" && Object.keys(settings).length)
      return yield* invalid(vendor + " does not accept QP, CRF or other encoder settings. Use appleH264Quality for H.264.");
    if (quality === "qp" && (!Number.isInteger(qp) || qp < 1 || qp > 51 || Object.keys(settings).some(key => key !== "qp")))
      return yield* invalid(vendor + " supports constant QP from 1 to 51");
  } else {
    if (options.hardwareDecode || options.raster === "gpu") return yield* invalid("CPU rendering requires a software raster and decoder");
    raster = options.raster === "wasm" || !nativeRasterAvailable() ? "wasm" : "native";
    if (options.raster === "native" && raster !== "native") return yield* invalid("Native CPU raster unavailable");
    if (settings.qp != null || settings.x264Params || !Number.isInteger(qp) || qp < 0 || qp > 51 ||
        !Number.isInteger(threads) || threads < 1 || threads > 16 || !Number.isInteger(gop) || gop < 1 || gop > 65535 ||
        !["ultrafast","superfast","veryfast","faster","fast","medium","slow","slower","veryslow"].includes(preset))
      return yield* invalid("Invalid software settings. Use CRF 0–51, a supported preset, GOP and thread count.");
  }
  const encoder = encoders[codec] + (quality === "videotoolbox" ? "" : gpu ? " qp " + qp : " " + preset + " crf " + qp);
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
  const surfaces = definition.surfaces(width, height, pixels, codec === "hevc");
  // Live textures, layers and staging scale independently of the NV12 pool.
  const perWorker = gpu ? surfaces + 1024 + Math.ceil((width * height * 96 + pixels * 16) / 1048576) :
    512 + Math.ceil((width * height * (slow ? 832 : 512) + pixels * 64) / 1048576);
  const parallel = Math.max(1, Math.min(gpu ? 2 : 4, Math.floor(cores / (gpu ? 4 : Math.max(2, threads)))));
  const segments = Math.max(1, Math.floor(frames / (gpu ? 180 : 90)));
  const fit = available === null ? limit : Math.max(0, Math.min(limit, Math.floor((available - 256) / perWorker)));
  const workers = requested === undefined ? Math.min(segments, parallel, fit) : Math.min(requested, frames);
  if (workers < 1 || workers > fit)
    return yield* invalid("Insufficient memory for requested workers (" + perWorker + " MiB each plus 256 MiB reserve)");
  const reason: "requested" | "segments" | "memory" | "cores" = requested !== undefined
    ? workers < requested ? "segments" : "requested"
    : workers === segments ? "segments" : workers === parallel ? "cores" : "memory";
  const budget = { limit: reason, perWorker, available };
  const boundary = (i: number) => from + Math.floor(i * frames / workers);
  const pieces = Array.from({ length: workers }, (_, i) => ({ from: boundary(i), to: boundary(i + 1) }));
  return { appleH264, budgetMiB: surfaces, codec, width, height, from, to, frames, workers, scale, qp, bps, bitrate, pieces, perWorker, budget, raster, encoder, preset, gop, threads, fps };
});
