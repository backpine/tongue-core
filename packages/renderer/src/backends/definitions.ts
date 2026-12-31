import type { EncoderName, VideoOptions } from "@tongue-core/sdk";
import type { Backend, Codec, EncodeLimit } from "../video/protocol.ts";
import { supportsApple } from "../apple/output.ts";
import { frameSize, minimumSize, supportedRate, supportsAMD, surfaceBudget, type EncodeLimits } from "../gpu/output.ts";

export interface Definition {
  readonly id: string;
  readonly kind: "cpu" | "gpu";
  readonly vendor: string;
  readonly host: string;
  readonly libraries: readonly [string, ...string[]];
  readonly output?: number;
  readonly capabilities?: number;
  readonly maxWorkers: number;
  readonly quality: "qp" | "videotoolbox" | "crf";
  readonly encoders: { readonly h264: EncoderName; readonly hevc?: EncoderName };
  readonly supports: (size: EncodeLimit, fps: number, codec: Codec, outputs?: EncodeLimits) => boolean;
  readonly surfaces: (width: number, height: number, pixels: number, hevc: boolean) => number;
  readonly previewMiB: number;
  readonly roundTripHevc?: boolean;
  readonly probeSize?: (codec: Codec) => EncodeLimit;
  readonly softwareVp9?: boolean;
  readonly timers?: boolean;
}

const linux = "linux-x64";
const input = "libtongue_input.so";
const raster = "libgpu_raster.so";
// NVIDIA also runs on Windows x64: the same NVDEC, CUDA, GLES and NVENC sources on WGL,
// shipped as @tongue-core/renderer-nvidia-win32-x64.
const windows = process.platform === "win32";
export const windowsLibraries = {
  driver: "tongue_nvidia.dll", raster: "gpu_raster.dll", input: "tongue_input.dll",
};
export const backends: Record<Backend, Definition> = {
  amd: {
    id: "amd-linux-sdr", kind: "gpu", host: linux, vendor: "AMD", maxWorkers: 4, quality: "qp",
    libraries: ["libtongue_amd.so", raster, input], output: 2, capabilities: 2, timers: true,
    encoders: { h264: "vaapi-h264", hevc: "vaapi-hevc" },
    supports: (size, fps, codec, outputs) => supportsAMD(size, fps, codec === "hevc", outputs),
    probeSize: codec => codec === "hevc" ? { width: 1920, height: 1080 } : { width: 320, height: 180 },
    surfaces: surfaceBudget, previewMiB: 256,
  },
  nvidia: {
    id: windows ? "nvidia-windows-sdr" : "nvidia-linux-sdr", kind: "gpu", host: windows ? "win32-x64" : linux,
    vendor: "NVIDIA", maxWorkers: 2, quality: "qp", output: 1, capabilities: 2, timers: true,
    libraries: windows
      ? [windowsLibraries.driver, windowsLibraries.raster, windowsLibraries.input]
      : ["libtongue_nvidia.so", raster, input],
    encoders: { h264: "nvenc-h264", hevc: "nvenc-hevc" }, softwareVp9: true, roundTripHevc: true,
    supports({ width, height }, fps, codec, outputs) {
      const limit = outputs?.[codec];
      const min = minimumSize(limit);
      return frameSize(width, height) && supportedRate(fps) && width >= min.width && height >= min.height &&
        (!limit || (width <= limit.width && height <= limit.height));
    },
    // Up to 32 NVDEC slots plus mapped and GLES planes.
    surfaces: (w, h, pixels) => Math.max(256, Math.ceil((pixels * 51 + w * h * 3) / 1048576) + 32),
    previewMiB: 1024,
  },
  apple: {
    id: "apple-macos-sdr", kind: "gpu", host: "darwin-arm64", vendor: "Apple", maxWorkers: 2, quality: "videotoolbox",
    libraries: ["libtongue_apple.dylib", "libtongue_input.dylib", "inspect", "audio"], output: 2, capabilities: 2,
    encoders: { h264: "videotoolbox-h264", hevc: "videotoolbox-hevc" }, roundTripHevc: true,
    supports: (size, fps, codec, outputs) => supportsApple(size, fps, outputs?.[codec]),
    surfaces: (w, h, pixels) => Math.max(256, Math.ceil((pixels * 24 + w * h * 12) / 1048576) + 32),
    previewMiB: 256,
  },
  cpu: {
    id: "cpu-linux-sdr", kind: "cpu", host: linux, vendor: "CPU", maxWorkers: 16, quality: "crf",
    libraries: ["libtongue_cpu.so", input], encoders: { h264: "x264", hevc: "x265" },
    supports({ width, height }, fps, codec) {
      const min = codec === "hevc" ? 64 : 2;
      return width >= min && height >= min && width <= 4096 && height <= 2304 && !(width % 2 || height % 2) &&
        Number.isInteger(fps) && fps >= 1 && fps <= 120 && 48000 % fps === 0;
    },
    surfaces: () => 256, previewMiB: 256,
  },
};

export const packageName = (backend: Backend, platform: string = process.platform) =>
  "@tongue-core/renderer-" + backend + (backend === "nvidia" && platform === "win32" ? "-win32-x64" : "");
/** The library that holds the raster entry points for a GPU backend's worker. */
export const rasterLibrary = (backend: Backend) =>
  backend === "apple" ? "libtongue_apple.dylib" : backend === "nvidia" && windows ? windowsLibraries.raster : raster;
export const codecs = (definition: Definition): Codec[] => definition.encoders.hevc ? ["h264", "hevc"] : ["h264"];

export function outputIssue(definition: Definition, size: EncodeLimit, fps: number, codec: Codec, workers: number, limits?: EncodeLimits) {
  if (!definition.encoders[codec] || (limits && !limits[codec]))
    return { kind: "codec", message: definition.vendor + " has no qualified " + codec + " encoder" };
  if (!Number.isInteger(workers) || workers < 1 || workers > definition.maxWorkers)
    return { kind: "workers", message: "Expected 1–" + definition.maxWorkers + " workers with contiguous ranges" };
  if (!definition.supports(size, fps, codec, limits))
    return { kind: "geometry", message: definition.vendor + " does not support " + size.width + "×" + size.height + " at " + fps + " fps for " + codec };
  return undefined;
}

export function requestedCodec(options: VideoOptions): Codec {
  return options.encoder?.endsWith("-hevc") || options.encoder === "x265" ? "hevc" : "h264";
}
