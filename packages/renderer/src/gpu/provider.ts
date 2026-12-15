import { createHash } from "node:crypto";
import { homedir } from "node:os";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { BackendUnavailable, legacyRenderer, RENDER_PROTOCOL, type BackendsReport, type RendererProvider } from "@tongue-core/sdk";
import { MediaPreparation } from "@tongue-core/sdk/renderer";
import { digest, makeMedia, MEDIA_PROTOCOL } from "../index.ts";
import { prepareMedia, type Media } from "./prepare.ts";
import { budgetMiB, profile } from "./profile.ts";
import type { Codec } from "./protocol.ts";
import { renderer } from "./render.ts";
import { runWorker } from "./run.ts";

const unavailable = (message: string) => new BackendUnavailable({ backend: profile, message });

const probe = Effect.fn("AMD.probe")(function* (media: Media, device: string, codec: Codec) {
  const fs = yield* FileSystem.FileSystem;
  const out = yield* fs.makeTempDirectoryScoped();
  const width = codec === "hevc" ? 1920 : 320;
  const height = codec === "hevc" ? 1080 : 180;
  const { metrics } = yield* runWorker({ protocol: MEDIA_PROTOCOL, device, codec, budgetMiB, kind: "probe", width, height,
    file: join(import.meta.dir, "../../fixtures/probe.mp4"), out, alpha: false, frame: 0, segment: 120 });
  const path = join(out, "probe.mp4");
  yield* media.packageMovie({ video: [join(out, "00000.bin")], audio: null, fps: 30, frames: 1, codec, width, height }, path);
  const stream = (yield* media.inspect(path)).streams[0];
  if (stream?.codec_name !== codec || stream.nb_frames !== "1" || stream.width !== width || stream.height !== height)
    return yield* unavailable("Invalid device probe output");
  return metrics.driver;
}, Effect.scoped);

export interface AMDOptions {
  readonly device?: string;
  readonly cache?: string;
}

/** Resolve the whole profile before any film import. A pinned device is never substituted. */
const install = Effect.fn("AMD.install")(function* (options: AMDOptions) {
  if (process.platform !== "linux" || process.arch !== "x64") return yield* unavailable("Requires AMD Linux x86-64");
  const fs = yield* FileSystem.FileSystem;
  const bin = join(import.meta.dir, "../../target/bin");
  const manifest = yield* fs.readFileString(join(bin, "amd.sha256"));
  for (const file of ["libtongue_amd.so", "libgpu_raster.so", "libtongue_input.so"]) {
    const hash = yield* digest(join(bin, file));
    if (!manifest.split("\n").includes(hash + "  " + file)) return yield* unavailable("Checksum mismatch for " + file);
  }
  const media = yield* makeMedia({ cache: options.cache ?? process.env["TONGUE_MEDIA_CACHE"] ?? join(homedir(), ".cache/tongue") });
  const names = (yield* fs.readDirectory("/dev/dri")).filter(n => /^renderD\d+$/.test(n)).sort();
  const failures: string[] = [];
  for (const name of names) {
    const device = join("/dev/dri", name);
    if (options.device !== undefined && options.device !== device) continue;
    const vendor = yield* fs.readFileString(join("/sys/class/drm", name, "device/vendor")).pipe(Effect.orElseSucceed(() => ""));
    if (vendor.trim() !== "0x1002") continue;
    const qualification = yield* Effect.result(Effect.gen(function* () {
      const driver = yield* probe(media, device, "h264");
      if ((yield* probe(media, device, "hevc")) !== driver) return yield* unavailable("Device changed during probe");
      return driver;
    }));
    if (qualification._tag === "Failure") {
      failures.push(device + " · " + qualification.failure.message);
      continue;
    }
    const driver = qualification.success;
    const revision = createHash("sha256").update([profile, media.runtime, manifest, driver].join("/")).digest("hex");
    const preparation = prepareMedia(media, device, revision);
    const report: BackendsReport = {
      auto: { raster: "gpu", encoder: "vaapi-h264" },
      rasters: [{ name: "gpu", available: true, exact: false, summary: driver }],
      encoders: [
        { name: "vaapi-h264", available: true, hardware: true, tested: true, summary: "Native AVC SDR30" },
        { name: "vaapi-hevc", available: true, hardware: true, tested: true, summary: "Native HEVC 1080p30" },
      ],
    };
    const provider: RendererProvider = {
      id: profile, protocol: RENDER_PROTOCOL, native: true, gpuVideo: true, device,
      open: (path, opts) => legacyRenderer.open(path, opts).pipe(Effect.provideService(MediaPreparation, preparation)),
      backends: () => Effect.succeed(report),
      render: renderer(media, device, preparation),
    };
    return provider;
  }
  return yield* unavailable(failures.join("\n") || "No AMD render node available" + (options.device ? " at " + options.device : ""));
}, Effect.mapError(e => unavailable(e.message)));

export const amdRenderer = (options: AMDOptions = {}) => install(options);
