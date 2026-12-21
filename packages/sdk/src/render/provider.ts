import { Context, Effect, Layer } from "effect";
import type { RenderVideo } from "./options.ts";
import type { BackendPackage } from "./events.ts";
import { listBackends } from "../backends.ts";
import { BackendUnavailable } from "../errors.ts";
import { MediaPreparation, type Preparation } from "../import/preparation.ts";
import { openFilm } from "../project.ts";
import { renderLegacy } from "./legacy.ts";
import { RENDER_PROTOCOL } from "./protocol.ts";

/** A single qualified device path. Implementations own their children and release all job
 * resources on success, failure or interruption. The coordinator owns the Done event. */
export interface RendererProvider {
  readonly id: string;
  readonly protocol: number;
  readonly native: boolean;
  readonly gpuVideo: boolean;
  readonly device?: string;
  readonly backendPackage?: BackendPackage & {
    readonly source: "workspace" | "package" | "installed" | "cache";
    readonly directory: string;
  };
  readonly qualification?: "cached" | "fresh";
  readonly preparation?: Preparation;
  readonly access?: { readonly name: string; readonly nodes: ReadonlyArray<{ readonly device: string; readonly status: string }> };
  readonly hardwareDecode?: boolean;
  readonly fallbackReason?: string;
  readonly open: typeof openFilm;
  readonly backends: typeof listBackends;
  readonly render: RenderVideo;
}

export interface RendererSelection {
  readonly provider?: RendererProvider;
  readonly policy?: {
    /** Exclude FFmpeg from import through delivery. */
    readonly native?: boolean;
    /** Also require hardware video processing with no application-level full-frame readbacks. */
    readonly gpuVideo?: boolean;
    readonly device?: string;
  };
}

export const legacyRenderer: RendererProvider = {
  id: "ffmpeg", protocol: RENDER_PROTOCOL, native: false, gpuVideo: false,
  open: openFilm, backends: listBackends, render: renderLegacy,
};

export const Renderer = Context.Reference<RendererProvider>("@tongue-core/sdk/Renderer", {
  defaultValue: () => legacyRenderer,
});

/** Provide around the whole program, including openFilm. Reject incompatible workers before import. */
export function rendererLayer({ provider = legacyRenderer, policy = {} }: RendererSelection = {}) {
  const unavailable = (message: string) => new BackendUnavailable({ backend: provider.id, message });
  const layer = Layer.effect(Renderer, Effect.gen(function* () {
    if (provider.protocol !== RENDER_PROTOCOL) return yield* unavailable("Incompatible renderer protocol.");
    if ((policy.native || policy.gpuVideo) && !provider.native) return yield* unavailable("A native renderer is required.");
    if (policy.gpuVideo && (!provider.gpuVideo || !provider.device)) return yield* unavailable("A qualified GPU video device is required.");
    if (policy.device !== undefined && policy.device !== provider.device) return yield* unavailable("Unavailable device " + policy.device);
    return provider;
  }));
  return Layer.merge(layer, Layer.succeed(MediaPreparation, provider.preparation));
}
