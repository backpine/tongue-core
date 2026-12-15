import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { BackendUnavailable, legacyRenderer, nativeRasterAvailable, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation } from "@tongue-core/sdk/renderer";
import { digest, makeMedia } from "../index.ts";
import { prepareMedia } from "../video/prepare.ts";
import { cpuProfile } from "../video/profile.ts";
import { renderer } from "../video/render.ts";
import { qualify } from "../video/probe.ts";

const unavailable = (message: string) => new BackendUnavailable({ backend: cpuProfile, message });
const install = Effect.fn("CPU.install")(function* (cache: string, refresh: boolean) {
  if (process.platform !== "linux" || process.arch !== "x64") return yield* unavailable("Requires Linux x86-64");
  const fs = yield* FileSystem.FileSystem;
  const bin = join(import.meta.dir, "../../target/bin");
  const manifest = yield* fs.readFileString(join(bin, "cpu.sha256"));
  for (const file of ["libtongue_cpu.so", "libtongue_input.so"]) {
    const hash = yield* digest(join(bin, file));
    if (!manifest.split("\n").includes(hash + "  " + file)) return yield* unavailable("Checksum mismatch for " + file);
  }
  const media = yield* makeMedia({ cache });
  const revision = createHash("sha256").update([cpuProfile, media.runtime, manifest].join("/")).digest("hex");
  const { worker, cached } = yield* qualify(media, "cpu", "cpu", revision, refresh);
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
    id: cpuProfile, qualification: cached ? "cached" : "fresh", protocol: RENDER_PROTOCOL, preparation, native: true, gpuVideo: false,
    open: (path, opts) => legacyRenderer.open(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
    backends: () => Effect.succeed(report),
    render: renderer(media, "cpu", preparation, "cpu", worker),
  };
  return provider;
}, Effect.mapError(e => unavailable(e.message)));

export const cpuRenderer = (cache = process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue"), refresh = false) => install(cache, refresh);
