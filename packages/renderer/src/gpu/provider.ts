import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { BackendUnavailable, legacyRenderer, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation } from "@tongue-core/sdk/renderer";
import { installBackend } from "../install.ts";
import { makeMedia } from "../index.ts";
import { prepareMedia } from "../video/prepare.ts";
import { profiles } from "../video/profile.ts";
import { renderer } from "../video/render.ts";
import { minimumSize } from "./output.ts";
import { gpuAccess } from "./access.ts";
import { qualify } from "../video/probe.ts";
import type { EncodeLimit } from "../video/protocol.ts";
import { nvidiaAccess } from "./nvidia.ts";

export interface LinuxGPUOptions {
  readonly device?: string;
  readonly cache?: string;
  readonly refresh?: boolean;
}

/** Resolve the whole profile before any film import. A pinned device is never substituted. */
const install = Effect.fn("LinuxGPU.install")(function* (backend: "amd" | "nvidia", options: LinuxGPUOptions) {
  const nvidia = backend === "nvidia";
  const profile = profiles[backend];
  const vendor = nvidia ? "NVIDIA" : "AMD";
  const unavailable = (message: string) => new BackendUnavailable({ backend: profile, message });
  if (process.platform !== "linux" || process.arch !== "x64") return yield* unavailable("Requires " + vendor + " Linux x86-64");
  const { nodes } = yield* (nvidia ? nvidiaAccess(options.device) : gpuAccess(options.device));
  if (!nodes.length) return yield* unavailable((nvidia ? "No NVIDIA PCI device available" : "No AMD render node available") + (options.device ? " at " + options.device : ""));
  const failures = nodes.filter(n => n.status !== "ready").map(n => n.message);
  if (failures.length === nodes.length) return yield* unavailable(failures.join("\n"));
  const { bin, info } = yield* installBackend(backend);
  const revisionKey = [info.name, info.version, info.api, info.sha256].join("/");
  const media = yield* makeMedia({ cache: options.cache ?? process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue") });
  for (const { device, status } of nodes) {
    if (status !== "ready") continue;
    const version = [profile, media.runtime, revisionKey].join("/");
    const qualification = yield* Effect.result(qualify(media, backend, device, version, bin, options.refresh));
    if (qualification._tag === "Failure") {
      failures.push(device + " · " + qualification.failure.message);
      continue;
    }
    const { driver, cached, worker, outputs } = qualification.success;
    if (!outputs) return yield* unavailable("Missing " + vendor + " encoder limits");
    const summary = (codec: string, limit: EncodeLimit) => {
      const min = minimumSize(limit);
      return "Native " + codec + " SDR, 24/25/30/50/60 fps, " + min.width + "×" + min.height +
        " through 4K (device axes " + limit.width + "×" + limit.height + ")";
    };
    const revision = createHash("sha256").update([profile, media.runtime, revisionKey, driver].join("/")).digest("hex");
    const preparation = prepareMedia(media, device, revision, backend, worker, outputs.h264);
    const report: BackendsReport = {
      auto: { raster: "gpu", encoder: nvidia ? "nvenc-h264" : "vaapi-h264" },
      rasters: [{ name: "gpu", available: true, exact: false, summary: driver }],
      encoders: [
        { name: nvidia ? "nvenc-h264" : "vaapi-h264", available: true, hardware: true, tested: true, summary: summary("AVC", outputs.h264) },
        { name: nvidia ? "nvenc-hevc" : "vaapi-hevc", available: true, hardware: true, tested: true, summary: summary("HEVC", outputs.hevc) },
      ],
    };
    const provider: RendererProvider = {
      id: profile, backendPackage: info, qualification: cached ? "cached" : "fresh", protocol: RENDER_PROTOCOL, preparation, native: true, gpuVideo: true, device,
      open: (path, opts) => legacyRenderer.open(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
      backends: () => Effect.succeed(report),
      render: renderer(media, device, preparation, backend, worker, info, outputs),
    };
    return { ...provider, outputs };
  }
  return yield* unavailable(failures.join("\n"));
}, (effect, backend) => Effect.mapError(effect, e => new BackendUnavailable({ backend: profiles[backend], message: e.message })));

export type AMDOptions = LinuxGPUOptions;
export const amdRenderer = (options: AMDOptions = {}) => install("amd", options);
export const nvidiaRenderer = (options: LinuxGPUOptions = {}) => install("nvidia", options);
