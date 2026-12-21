import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { BackendUnavailable, nativeRasterAvailable, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation, openFilm } from "@tongue-core/sdk/renderer";
import { makeMedia } from "../index.ts";
import type { installBackend } from "../install.ts";
import { minimumSize } from "../gpu/output.ts";
import { prepareMedia } from "../video/prepare.ts";
import { qualify } from "../video/probe.ts";
import type { Backend } from "../video/protocol.ts";
import { renderer } from "../video/render.ts";
import { backends, codecs } from "./definitions.ts";

export interface DeviceOptions {
  readonly cache?: string;
  readonly device?: string;
  readonly refresh?: boolean;
  readonly hardwareDecode?: boolean;
}

export const qualifiedProvider = Effect.fn("Native.provider")(function* (
  backend: Backend, device: string, installation: Effect.Success<ReturnType<typeof installBackend>>,
  options: DeviceOptions, access?: RendererProvider["access"],
) {
  const { bin, info, capabilities } = installation;
  const definition = backends[backend];
  const { id, encoders } = definition;
  const cache = options.cache ?? process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue");
  const media = yield* makeMedia(backend === "apple" ? { cache, bin, apple: true } : { cache });
  const key = [id, media.runtime, info.name, info.version, info.api, info.sha256, capabilities, "draw-probe-1"].join("/");
  const gpu = definition.quality !== "crf";
  const strict = options.hardwareDecode === true;
  if (strict && definition.softwareVp9 && capabilities !== definition.capabilities)
    return yield* new BackendUnavailable({ backend: id, message: "Upgrade the device package to verify hardware-only decode." });
  const { driver, cached, worker, outputs } = yield* qualify(media, backend, device, key, bin, options.refresh, capabilities);
  const revision = createHash("sha256").update([key, device, driver, strict].join("/")).digest("hex");
  const preparation = prepareMedia(media, device, revision, backend, worker, outputs?.h264, strict, outputs?.vp9);
  const native = !gpu && nativeRasterAvailable();
  const report: BackendsReport = {
    limits: outputs,
    auto: { raster: gpu ? "gpu" : native ? "native" : "wasm", encoder: encoders.h264 },
    rasters: gpu ? [{ name: "gpu", available: true, exact: false, summary: driver }] : [
      { name: "native", available: native, exact: true, summary: "CPU raster" },
      { name: "wasm", available: true, exact: true, summary: "Embedded CPU raster" },
    ],
    encoders: codecs(definition).flatMap(codec => {
      const name = encoders[codec];
      const limit = outputs?.[codec];
      const min = minimumSize(limit);
      const summary = "Native " + codec.toUpperCase() + (limit ? " SDR, 24/25/30/50/60 fps, " + min.width + "×" + min.height +
        " through 4K (device axes " + limit.width + "×" + limit.height + ")" : "");
      return name ? [{ name, available: true, hardware: gpu, tested: true, summary }] : [];
    }),
  };
  const provider: RendererProvider = {
    id, backendPackage: info, qualification: cached ? "cached" : "fresh", protocol: RENDER_PROTOCOL,
    native: true, gpuVideo: gpu, preparation, device: gpu ? device : undefined, access, hardwareDecode: strict,
    open: (path, opts) => openFilm(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
    backends: () => Effect.succeed(report),
    render: renderer(media, device, preparation, backend, worker, info, outputs, strict),
  };
  return { ...provider, outputs };
});
