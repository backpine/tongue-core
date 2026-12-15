import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { BackendUnavailable, legacyRenderer, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation } from "@tongue-core/sdk/renderer";
import { installBackend } from "../install.ts";
import { makeMedia } from "../index.ts";
import { prepareMedia } from "../video/prepare.ts";
import { profile } from "../video/profile.ts";
import { renderer } from "../video/render.ts";
import { gpuAccess } from "./access.ts";
import { qualify } from "../video/probe.ts";

const unavailable = (message: string) => new BackendUnavailable({ backend: profile, message });

export interface AMDOptions {
  readonly device?: string;
  readonly cache?: string;
  readonly refresh?: boolean;
}

/** Resolve the whole profile before any film import. A pinned device is never substituted. */
const install = Effect.fn("AMD.install")(function* (options: AMDOptions) {
  if (process.platform !== "linux" || process.arch !== "x64") return yield* unavailable("Requires AMD Linux x86-64");
  const { nodes } = yield* gpuAccess(options.device);
  if (!nodes.length) return yield* unavailable("No AMD render node available" + (options.device ? " at " + options.device : ""));
  const failures = nodes.filter(n => n.status !== "ready").map(n => n.message);
  if (failures.length === nodes.length) return yield* unavailable(failures.join("\n"));
  const { bin, info } = yield* installBackend("amd");
  const revisionKey = [info.name, info.version, info.api, info.sha256].join("/");
  const media = yield* makeMedia({ cache: options.cache ?? process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue") });
  for (const { device, status } of nodes) {
    if (status !== "ready") continue;
    const version = [profile, media.runtime, revisionKey].join("/");
    const qualification = yield* Effect.result(qualify(media, "amd", device, version, bin, options.refresh));
    if (qualification._tag === "Failure") {
      failures.push(device + " · " + qualification.failure.message);
      continue;
    }
    const { driver, cached, worker } = qualification.success;
    const revision = createHash("sha256").update([profile, media.runtime, revisionKey, driver].join("/")).digest("hex");
    const preparation = prepareMedia(media, device, revision, "amd", worker);
    const report: BackendsReport = {
      auto: { raster: "gpu", encoder: "vaapi-h264" },
      rasters: [{ name: "gpu", available: true, exact: false, summary: driver }],
      encoders: [
        { name: "vaapi-h264", available: true, hardware: true, tested: true, summary: "Native AVC SDR30" },
        { name: "vaapi-hevc", available: true, hardware: true, tested: true, summary: "Native HEVC 1080p30" },
      ],
    };
    const provider: RendererProvider = {
      id: profile, backendPackage: info, qualification: cached ? "cached" : "fresh", protocol: RENDER_PROTOCOL, preparation, native: true, gpuVideo: true, device,
      open: (path, opts) => legacyRenderer.open(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
      backends: () => Effect.succeed(report),
      render: renderer(media, device, preparation, "amd", worker, info),
    };
    return provider;
  }
  return yield* unavailable(failures.join("\n"));
}, Effect.mapError(e => unavailable(e.message)));

export const amdRenderer = (options: AMDOptions = {}) => install(options);
