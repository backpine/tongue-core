import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { BackendUnavailable, legacyRenderer, nativeRasterAvailable, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation } from "@tongue-core/sdk/renderer";
import { installBackend } from "../install.ts";
import { makeMedia } from "../index.ts";
import { prepareMedia } from "../video/prepare.ts";
import { cpuProfile } from "../video/profile.ts";
import { renderer } from "../video/render.ts";
import { qualify } from "../video/probe.ts";

const unavailable = (message: string) => new BackendUnavailable({ backend: cpuProfile, message });
const install = Effect.fn("CPU.install")(function* (cache: string, refresh: boolean) {
  if (process.platform !== "linux" || process.arch !== "x64") return yield* unavailable("Requires Linux x86-64");
  const { bin, info } = yield* installBackend("cpu");
  const revisionKey = [info.name, info.version, info.api, info.sha256].join("/");
  const media = yield* makeMedia({ cache });
  const revision = createHash("sha256").update([cpuProfile, media.runtime, revisionKey].join("/")).digest("hex");
  const { worker, cached } = yield* qualify(media, "cpu", "cpu", revision, bin, refresh);
  const preparation = prepareMedia(media, "cpu", revision, "cpu", worker);
  const native = nativeRasterAvailable();
  const report: BackendsReport = {
    auto: { raster: native ? "native" : "wasm", encoder: "x264" },
    rasters: [
      { name: "native", available: native, exact: true, summary: "CPU raster" },
      { name: "wasm", available: true, exact: true, summary: "Embedded CPU raster" },
    ],
    encoders: [
      { name: "x264", available: true, hardware: false, tested: true, summary: "Native AVC" },
      { name: "x265", available: true, hardware: false, tested: true, summary: "Native HEVC" },
    ],
  };
  const provider: RendererProvider = {
    id: cpuProfile, backendPackage: info, qualification: cached ? "cached" : "fresh", protocol: RENDER_PROTOCOL, preparation, native: true, gpuVideo: false,
    open: (path, opts) => legacyRenderer.open(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
    backends: () => Effect.succeed(report),
    render: renderer(media, "cpu", preparation, "cpu", worker, info),
  };
  return provider;
}, Effect.mapError(e => unavailable(e.message)));

export const cpuRenderer = (cache = process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue"), refresh = false) => install(cache, refresh);
