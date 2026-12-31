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
import { backends, outputIssue, requestedCodec } from "./backends/definitions.ts";
import { Backend } from "./video/protocol.ts";
import { nvidiaAddress } from "./gpu/nvidia.ts";
export { nvidiaAccess } from "./gpu/nvidia.ts";
export { gpuAccess } from "./gpu/access.ts";

export interface NativeOptions extends LinuxGPUOptions {
  readonly renderer?: "auto" | Backend;
  /** If known before import, respect explicit hardware or software requirements immediately. */
  readonly video?: VideoOptions;
}

export function requiredBackend(options: VideoOptions) {
  const { encoder, raster, settings } = options;
  if (options.appleH264Quality !== undefined) {
    if ((encoder && encoder !== "auto" && encoder !== "videotoolbox-h264") ||
        (raster && raster !== "auto" && raster !== "gpu") || Object.keys(settings ?? {}).length) return "conflict";
    return "apple";
  }
  const software = encoder === "x264" || encoder === "x265" || raster === "native" || raster === "wasm" ||
    (settings && Object.keys(settings).some(key => key !== "qp"));
  const hardware = options.hardwareDecode || raster === "gpu" || settings?.qp != null || (encoder && !["x264", "x265", "auto"].includes(encoder));
  if (hardware && software) return "conflict";
  if (encoder && encoder !== "auto") {
    const backend = Backend.literals.find(key => backends[key].encoders[requestedCodec(options)] === encoder);
    if (!backend || (backends[backend].quality === "videotoolbox" && settings?.qp != null)) return "conflict";
    return backend;
  }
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
  // On Windows NVIDIA is the only native backend, so automatic selection means NVIDIA there.
  const windows = process.platform === "win32";
  const hardwareDecode = options.hardwareDecode || options.video?.hardwareDecode;
  const choice = requiredBackend({ ...options.video, hardwareDecode });
  const deviceOptions = { ...options, hardwareDecode };
  // On Linux NVIDIA remains opt-in via a vendor, PCI address or NVENC pin.
  const generic = request === "nvidia" || (request === "auto" && windows) ? "nvidia" :
    request === "apple" || (request === "auto" && apple) ? "apple" : "amd";
  const hint = choice === "gpu" ? generic : choice;
  if ((pin && request !== "nvidia") || (hint === "apple" && options.video?.settings?.qp != null) ||
      hint === "conflict" || (request !== "auto" && hint !== "auto" && hint !== request) ||
      (options.device !== undefined && (request === "cpu" || hint === "cpu")))
    return yield* new InvalidRequest({ message: "Conflicting device, raster or encoder options" });
  if (request === "cpu" || hint === "cpu") return yield* cpuRenderer(options.cache, options.refresh);
  if (request === "apple" || hint === "apple") return yield* appleRenderer(deviceOptions);
  if (request === "nvidia" || hint === "nvidia") return yield* nvidiaRenderer(deviceOptions);
  if (request === "amd" || hint === "amd") return yield* amdRenderer(deviceOptions);
  if (apple) return yield* appleRenderer(deviceOptions);
  if (windows) return yield* nvidiaRenderer(deviceOptions);
  if (options.device !== undefined) return yield* amdRenderer(deviceOptions);

  const gpu = yield* Effect.result(amdRenderer(deviceOptions));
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
  const preparation: Preparation = { ...media, fallback: retry };
  const softwareFilms = new WeakMap<OpenFilm, string>();
  const provider: RendererProvider = {
    ...primary, gpuVideo: false, preparation,
    open: (path, opts) => primary.open(path, opts).pipe(Effect.catchTag("AssetFailure", error =>
      Effect.gen(function* () {
        if (!error.deviceFailure) return yield* error;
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
        outputIssue(backends.amd, size, film.plan.fps, requestedCodec(video), video.workers ?? 1, primary.outputs)?.message);
      if (!reason || (need !== "auto" && need !== "cpu")) return yield* primary.render(film, video, emit);
      const cpu = yield* software.pipe(Effect.mapError(e => new RenderFailure({ message: e.message })));
      const result = yield* fallback(cpu, reason).render(film, video, emit);
      const { device } = result.profile;
      if (issue || !device) return result;
      return { ...result, profile: { ...result.profile, device: { ...device, preparedBy: primary.id, preparationRevision: media.revision } } };
    }),
  };
  return provider;
});
