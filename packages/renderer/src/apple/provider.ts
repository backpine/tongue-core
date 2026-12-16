// Discover the default Metal device from the verified package. Both codecs
// must pass a real hardware round trip before this provider can open a film.
import { CString, dlopen, FFIType } from "bun:ffi";
import { createHash } from "node:crypto";
import { homedir, release } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { BackendUnavailable, legacyRenderer, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation } from "@tongue-core/sdk/renderer";
import { installBackend } from "../install.ts";
import { makeMedia } from "../index.ts";
import { prepareMedia } from "../video/prepare.ts";
import { appleProfile } from "../video/profile.ts";
import { renderer } from "../video/render.ts";
import { qualify } from "../video/probe.ts";

const unavailable = (message: string) => new BackendUnavailable({ backend: appleProfile, message });
export interface AppleOptions {
  readonly device?: string;
  readonly cache?: string;
  readonly refresh?: boolean;
}

function discover(bin: string) {
  const lib = dlopen(join(bin, "libtongue_apple.dylib"), { gpu_identity: { args: [], returns: FFIType.ptr } });
  try {
    const id = lib.symbols.gpu_identity();
    if (!id) throw new Error("No unified-memory Apple Metal device");
    return new CString(id).toString();
  } finally { lib.close(); }
}

const install = Effect.fn("Apple.install")(function* (options: AppleOptions) {
  if (process.platform !== "darwin" || process.arch !== "arm64") return yield* unavailable("Requires Apple silicon and native arm64 Bun");
  if (parseInt(release(), 10) < 23) return yield* unavailable("Requires macOS 14 or later");
  const { bin, info } = yield* installBackend("apple");
  const device = yield* Effect.try({ try: () => discover(bin), catch: cause => unavailable(String(cause)) });
  if (options.device !== undefined && options.device !== device) return yield* unavailable("No Metal device at " + options.device);
  const media = yield* makeMedia({ bin, apple: true, cache: options.cache ?? process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue") });
  const version = [appleProfile, media.runtime, info.version, info.api, info.sha256].join("/");
  const { driver, cached, worker, outputs } = yield* qualify(media, "apple", device, version, bin, options.refresh);
  if (!outputs) return yield* unavailable("Missing VideoToolbox limits");
  const revision = createHash("sha256").update([version, device, driver].join("/")).digest("hex");
  const preparation = prepareMedia(media, device, revision, "apple", worker);
  const report: BackendsReport = {
    auto: { raster: "gpu", encoder: "videotoolbox-h264" },
    rasters: [{ name: "gpu", available: true, exact: false, summary: driver }],
    encoders: [
      { name: "videotoolbox-h264", available: true, tested: true, hardware: true, summary: "VideoToolbox H.264 SDR" },
      { name: "videotoolbox-hevc", available: true, tested: true, hardware: true, summary: "VideoToolbox HEVC Main SDR" },
    ],
  };
  const provider: RendererProvider = {
    id: appleProfile, backendPackage: info, qualification: cached ? "cached" : "fresh", protocol: RENDER_PROTOCOL,
    preparation, native: true, gpuVideo: true, device,
    open: (path, opts) => legacyRenderer.open(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
    backends: () => Effect.succeed(report),
    render: renderer(media, device, preparation, "apple", worker, info, outputs),
  };
  return { ...provider, outputs };
}, Effect.mapError(e => unavailable(e.message)));

export const appleRenderer = (options: AppleOptions = {}) => install(options);
