import { uptime, version } from "node:os";
import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { Clock, Effect, FileSystem, Schema } from "effect";
import { RenderFailure } from "@tongue-core/sdk";
import { digest, MEDIA_PROTOCOL } from "../index.ts";
import type { Media } from "./prepare.ts";
import { EncodeLimit, type Backend, type Codec } from "./protocol.ts";
import { backends, codecs } from "../backends/definitions.ts";
import { nvidiaAccess } from "../gpu/nvidia.ts";
import { canOpen } from "../gpu/access.ts";
import { runWorker } from "./run.ts";

const probe = Effect.fn("NativeVideo.probe")(function* (media: Media, backend: Backend, device: string, codec: Codec, bin: string, capabilities?: number) {
  const fs = yield* FileSystem.FileSystem;
  const out = yield* fs.makeTempDirectoryScoped();
  const definition = backends[backend];
  const budgetMiB = definition.previewMiB;
  const { width, height } = definition.probeSize?.(codec) ?? { width: 320, height: 180 };
  const { metrics } = yield* runWorker({ backend, capabilities, protocol: MEDIA_PROTOCOL, device, codec, budgetMiB, kind: "probe", width, height,
    file: join(import.meta.dir, "../../fixtures/probe.mp4"), out, alpha: false, frame: 0, segment: 120 }, undefined, bin);
  const path = join(out, "probe.mp4");
  yield* media.packageMovie({ video: [join(out, "00000.bin")], audio: null, fps: 30, frames: 1, codec, width, height }, path);
  const stream = (yield* media.inspect(path)).streams[0];
  if (stream?.codec_name !== codec || stream.nb_frames !== "1" || stream.width !== width || stream.height !== height)
    return yield* new RenderFailure({ message: "Invalid device probe output" });
  if (definition.roundTripHevc && codec === "hevc") {
    const roundTrip = yield* fs.makeTempDirectoryScoped();
    yield* runWorker({ backend, capabilities, protocol: MEDIA_PROTOCOL, device, codec, budgetMiB, kind: "probe", width, height,
      file: path, out: roundTrip, alpha: false, frame: 0, segment: 120 }, undefined, bin);
  }
  return metrics;
}, Effect.scoped);

// Each declared codec must qualify on the same device and driver.
const testCodecs = Effect.fn("NativeVideo.qualify")(function* (media: Media, backend: Backend, device: string, bin: string, capabilities?: number) {
  const [avc, hevc] = yield* Effect.forEach(codecs(backends[backend]), codec =>
    probe(media, backend, device, codec, bin, capabilities), { concurrency: 2 });
  if (!avc || (backend !== "cpu" && hevc && avc.driver !== hevc.driver))
    return yield* new RenderFailure({ message: "Missing codec or driver changed during qualification" });
  const outputs = avc.encodeLimit ? { h264: avc.encodeLimit, hevc: hevc?.encodeLimit, vp9: avc.vp9Limit } : undefined;
  if (backend !== "cpu" && (!outputs || (hevc && !outputs.hevc)))
    return yield* new RenderFailure({ message: "Missing hardware limits" });
  return { driver: avc.driver, outputs };
});

const decode = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({
  outputs: Schema.optional(Schema.Struct({ h264: EncodeLimit, hevc: Schema.optional(EncodeLimit), vp9: Schema.optional(EncodeLimit) })),
  key: Schema.String, time: Schema.Int, driver: Schema.NonEmptyString,
})));
const libraries = {
  nvidia: ["libcuda.so.1", "libnvcuvid.so.1", "libnvidia-encode.so.1", "libepoxy.so.0", "libEGL_nvidia.so.0"],
  amd: ["libva.so.2", "libva-drm.so.2", "libgbm.so.1", "libEGL_mesa.so.0", "dri/radeonsi_dri.so", "dri/radeonsi_drv_video.so"],
  cpu: ["libopenh264.so.7", "libde265.so.0", "libvpx.so.9", "libyuv.so.0", "libx264.so.164", "libx265.so.199"],
};

// Never use an old result when the runtime, boot, device or driver changes.
// Non-standard library search paths and unknown host layouts always probe.
function identity(backend: Backend, device: string, revision: string, fixture: string) {
  if (backend === "apple") {
    if (Object.keys(process.env).some(k => k.startsWith("DYLD_"))) return;
    return createHash("sha256").update(JSON.stringify(["apple-probe-2", MEDIA_PROTOCOL, process.versions.bun,
      device, revision, fixture, version()])).digest("hex");
  }
  if (process.platform === "win32") {
    // The driver's user-mode libraries change with every driver install. Boot time to the minute.
    const system = join(process.env["SystemRoot"] ?? "C:\\Windows", "System32");
    const stamps = ["nvcuda.dll", "nvcuvid.dll", "nvEncodeAPI64.dll"].map(file => {
      const s = statSync(join(system, file), { bigint: true });
      return [file, s.size, s.mtimeNs].join("/");
    });
    const boot = Math.round((Date.now() / 1000 - uptime()) / 60);
    const env = Object.entries(process.env).filter(([key]) => /^(CUDA_|NVIDIA_|SHIM_)/i.test(key)).sort();
    return createHash("sha256").update(JSON.stringify(["windows-1", MEDIA_PROTOCOL, process.versions.bun, boot, device,
      revision, fixture, env, stamps])).digest("hex");
  }
  if (["LD_LIBRARY_PATH", "LD_PRELOAD", "LIBVA_DRIVERS_PATH", "LIBGL_DRIVERS_PATH"].some(k => process.env[k])) return;
  const files = libraries[backend].map(lib => join("/usr/lib/x86_64-linux-gnu", lib));
  const boot = readFileSync("/proc/sys/kernel/random/boot_id", "utf8");
  if (backend === "amd") files.push(device);
  const card = backend === "nvidia" ? readFileSync(join("/proc/driver/nvidia/gpus", device, "information"), "utf8") :
    backend === "amd" ? readFileSync(join("/sys/class/drm", basename(device), "device/uevent"), "utf8") : "";
  const env = Object.entries(process.env).filter(([key]) => /^(LIBVA|LIBGL|MESA|DRI_|AMD_|GALLIUM|CUDA_|NVIDIA_|__EGL|__GL)/.test(key)).sort();
  const stamps = files.map(file => {
    const s = statSync(file, { bigint: true });
    return [s.dev, s.ino, s.size, s.ctimeNs].join("/");
  });
  return createHash("sha256").update(JSON.stringify([1, MEDIA_PROTOCOL, process.versions.bun, boot, device, card,
    revision, fixture, env, stamps])).digest("hex");
}

export const qualify = Effect.fn("NativeVideo.qualify")(function* (
  media: Media, backend: Backend, device: string, revision: string, bin: string, refresh = false, capabilities?: number,
) {
  const fs = yield* FileSystem.FileSystem;
  const dir = join(media.cacheRoot, "qualification");
  // PCI addresses contain colons, which NTFS reads as a stream name.
  const name = process.platform === "win32" ? device.replace(/[^\w.-]/g, "_") : basename(device);
  const path = join(dir, backend + "-" + name + ".probe");
  const invalidate = fs.remove(path, { force: true }).pipe(Effect.ignore);
  const fixture = yield* digest(join(import.meta.dir, "../../fixtures/probe.mp4"));
  const key = yield* Effect.try(() => identity(backend, device, revision, fixture)).pipe(Effect.orElseSucceed(() => undefined));
  const now = yield* Clock.currentTimeMillis;
  const record = key && !refresh ? yield* fs.readFileString(path).pipe(
    Effect.flatMap(decode), Effect.orElseSucceed(() => undefined)) : undefined;
  const cached = record && record.key === key && now >= record.time && now - record.time < 86400000 &&
    (backend === "cpu" || (record.outputs && (!backends[backend].encoders.hevc || record.outputs.hevc))) ? record : undefined;
  const { driver, outputs } = cached ?? (yield* testCodecs(media, backend, device, bin, capabilities).pipe(Effect.onError(() => invalidate)));
  if (key && !cached) {
    yield* Effect.gen(function* () {
      yield* fs.makeDirectory(dir, { recursive: true });
      const tmp = yield* fs.makeTempDirectoryScoped({ directory: dir, prefix: ".probe-" });
      const file = join(tmp, "result");
      yield* fs.writeFileString(file, JSON.stringify({ key, driver, outputs, time: now }));
      yield* fs.rename(file, path);
    }).pipe(Effect.scoped, Effect.ignore);
  }
  const accessible = backend === "amd" ? canOpen(device) : backend === "nvidia"
    ? nvidiaAccess(device).pipe(Effect.map(report => report.nodes.some(n => n.status === "ready")))
    : Effect.succeed(true);
  const worker: typeof runWorker = (job, progress) => Effect.gen(function* () {
    if (!(yield* accessible))
      return yield* new RenderFailure({ message: "Lost access to " + device + ". Run tongue doctor." });
    const result = yield* runWorker({ ...job, capabilities }, progress, bin);
    // CPU workers report their codec library (libx264 or libx265) in the driver field.
    if ((backend !== "cpu" && result.metrics.driver !== driver) || !(yield* accessible) ||
        (backend === "apple" && !(yield* fs.exists(join(bin, "libtongue_apple.dylib")).pipe(Effect.orElseSucceed(() => false)))))
      return yield* new RenderFailure({ message: "GPU or driver changed during rendering. Run tongue doctor." });
    return result;
  }).pipe(Effect.provideService(FileSystem.FileSystem, fs), Effect.tapError(() => invalidate));
  return { driver, outputs, worker, cached: cached !== undefined };
});
