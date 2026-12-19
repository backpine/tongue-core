import { Effect } from "effect";
import { sizeAtScale } from "@tongue-core/engine";
import {
  InvalidRequest, RenderFailure, type AssetFailure, type OpenFilm,
  type RendererProvider, type VideoOptions, type VideoResult,
} from "@tongue-core/sdk";
import { type Preparation } from "@tongue-core/sdk/renderer";
import { appleRenderer } from "./apple/provider.ts";
import { cpuRenderer } from "./cpu/provider.ts";
import { amdRenderer, nvidiaRenderer, type LinuxGPUOptions } from "./gpu/provider.ts";
import { supportsAMD } from "./gpu/output.ts";
import { nvidiaAddress } from "./gpu/nvidia.ts";
export { nvidiaAccess } from "./gpu/nvidia.ts";
export { gpuAccess } from "./gpu/access.ts";

export interface NativeOptions extends LinuxGPUOptions {
  readonly renderer?: "auto" | "apple" | "amd" | "nvidia" | "cpu";
  /** If known before import, respect explicit hardware or software requirements immediately. */
  readonly video?: VideoOptions;
}

export function requiredBackend(options: VideoOptions) {
  const { encoder, raster, settings } = options;
  const software = encoder === "x264" || encoder === "x265" || raster === "native" || raster === "wasm" ||
    (settings && Object.keys(settings).some(key => key !== "qp"));
  const hardware = raster === "gpu" || settings?.qp != null || (encoder && !["x264", "x265", "auto"].includes(encoder));
  if (hardware && software) return "conflict";
  if (encoder?.startsWith("videotoolbox-")) return settings?.qp != null ? "conflict" : "apple";
  if (encoder?.startsWith("nvenc-")) return "nvidia";
  if (encoder?.startsWith("vaapi-")) return "amd";
  if (encoder && encoder !== "auto" && hardware) return "conflict";
  return hardware ? "gpu" : software ? "cpu" : "auto";
}

function explain(result: VideoResult, fallbackReason: string): VideoResult {
  const { profile } = result;
  return profile.device
    ? { ...result, profile: { ...profile, device: { ...profile.device, fallbackReason } } }
    : result;
}

function fallback(cpu: RendererProvider, fallbackReason: string): RendererProvider {
  return {
    ...cpu, fallbackReason,
    render: (film, options, emit) => cpu.render(film, options, emit).pipe(Effect.map(r => explain(r, fallbackReason))),
  };
}

// Device choice is final before the first export worker starts. In particular,
// a failed or interrupted export never starts a second render behind the caller's back.
export const nativeRenderer = Effect.fn("Native.select")(function* (options: NativeOptions = {}) {
  const pin = options.device !== undefined && nvidiaAddress.test(options.device);
  const request = pin && (!options.renderer || options.renderer === "auto") ? "nvidia" : options.renderer ?? "auto";
  const apple = process.platform === "darwin" && process.arch === "arm64";
  const choice = requiredBackend(options.video ?? {});
  // NVIDIA remains opt-in via a vendor, PCI address or NVENC pin.
  const generic = request === "nvidia" ? "nvidia" :
    request === "apple" || (request === "auto" && apple) ? "apple" : "amd";
  const hint = choice === "gpu" ? generic : choice;
  if ((pin && request !== "nvidia") || (hint === "apple" && options.video?.settings?.qp != null) ||
      hint === "conflict" || (request !== "auto" && hint !== "auto" && hint !== request) ||
      (options.device !== undefined && (request === "cpu" || hint === "cpu")))
    return yield* new InvalidRequest({ message: "Conflicting device, raster or encoder options" });
  if (request === "cpu" || hint === "cpu") return yield* cpuRenderer(options.cache, options.refresh);
  if (request === "apple" || hint === "apple") return yield* appleRenderer(options);
  if (request === "nvidia" || hint === "nvidia") return yield* nvidiaRenderer(options);
  if (request === "amd" || hint === "amd") return yield* amdRenderer(options);
  if (apple) return yield* appleRenderer(options);
  if (options.device !== undefined) return yield* amdRenderer(options);

  const gpu = yield* Effect.result(amdRenderer(options));
  if (gpu._tag === "Failure") return fallback(yield* cpuRenderer(options.cache, options.refresh), gpu.failure.message);
  const primary = gpu.success;
  const media = primary.preparation;
  if (!media) return yield* new InvalidRequest({ message: "Missing GPU media implementation" });
  const software = yield* Effect.cached(cpuRenderer(options.cache, options.refresh));
  // Project builds and stills use preparation directly. Open films instead retry
  // the entire import under the CPU revision so the asset cache stays coherent.
  const retry = (error: AssetFailure) => software.pipe(
    Effect.flatMap(cpu => cpu.preparation ? Effect.succeed(cpu.preparation) : Effect.fail(error)),
    Effect.mapError(() => error),
  );
  const preparation: Preparation = {
    ...media,
    poster: (...args) => media.poster(...args).pipe(Effect.catch(error =>
      Effect.flatMap(retry(error), cpu => cpu.poster(...args)))),
    proxy: (...args) => media.proxy(...args).pipe(Effect.catch(error =>
      Effect.flatMap(retry(error), cpu => cpu.proxy(...args)))),
  };
  const softwareFilms = new WeakMap<OpenFilm, string>();
  const provider: RendererProvider = {
    ...primary, gpuVideo: false, preparation,
    open: (path, opts) => primary.open(path, opts).pipe(Effect.catchTag("AssetFailure", error =>
      Effect.gen(function* () {
        const cpu = yield* software.pipe(Effect.mapError(() => error));
        const film = yield* cpu.open(path, opts);
        softwareFilms.set(film, error.message);
        return film;
      }))),
    render: (film, video, emit) => Effect.gen(function* () {
      const need = requiredBackend(video);
      const size = sizeAtScale(film.plan, video.scale ?? 1);
      const issue = softwareFilms.get(film);
      if (issue && (need === "nvidia" || need === "amd" || need === "apple" || need === "gpu")) return yield* new InvalidRequest({ message: "GPU import failed. " + issue });
      const reason = issue ?? (need === "cpu" ? "Software settings requested" :
        !supportsAMD(size, film.plan.fps, video.encoder === "vaapi-hevc", primary.outputs) || (video.workers ?? 1) > 4
          ? "Output is outside the AMD device, size, frame rate or worker limits" : undefined);
      if (!reason || (need !== "auto" && need !== "cpu")) return yield* primary.render(film, video, emit);
      const cpu = yield* software.pipe(Effect.mapError(e => new RenderFailure({ message: e.message })));
      return yield* fallback(cpu, reason).render(film, video, emit);
    }),
  };
  return provider;
});
