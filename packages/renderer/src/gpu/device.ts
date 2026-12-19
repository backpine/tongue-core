// Device implementation used only by the worker. Keep pointer ownership local to
// this file, including partially constructed decoders and interrupted sessions.
import { CString, toArrayBuffer, type Pointer } from "bun:ffi";
import { encodeVerbs, type LoadedAssets, type PathVerb, type VideoFrameRequest } from "@tongue-core/engine";
import { loadDriver, loadRaster } from "./abi.ts";
import { BACKEND_API } from "../video/protocol.ts";
import type { Job, VideoJob } from "../video/protocol.ts";

import type { VideoDevice, VideoSession } from "../video/device.ts";

function string0(value: string) {
  if (value.includes("\0")) throw new Error("Invalid media path");
  return Buffer.from(value + "\0");
}

export function openDevice(job: Job, bin: string): VideoDevice {
  const driver = loadDriver(bin, job.backend);
  if (BACKEND_API !== driver.gpu_protocol()) throw new Error("Incompatible GPU runtime");
  function failure(operation: string) {
    const reason = driver.gpu_error();
    return new Error(operation + " · " + (reason ? new CString(reason).toString() : "unknown device error"));
  }
  const handle = driver.gpu_open(string0(job.device), job.budgetMiB);
  if (!handle) throw failure("Device initialization");
  let closed = false;
  const current = () => {
    if (closed) throw new Error("Device already closed");
    return handle;
  };
  let cpuVp9Frames = 0;
  const counts = { alphaFrames: 0, seeks: 0, hits: 0, holds: 0, skipped: 0, starts: 0 };
  const lanes = new Map<number, Pointer | bigint>();
  let raster: ReturnType<typeof loadRaster> | undefined;
  let surface: Pointer | bigint | null = null;
  let encoder: Pointer | bigint | null = null;
  function release() {
    if (encoder) driver.encoder_close(encoder);
    encoder = null;
    for (const decoder of lanes.values()) driver.decoder_close(decoder);
    lanes.clear();
    if (surface) raster?.tongue_gpu_destroy(surface);
    surface = null;
  }
  function start(request: VideoJob, assets: LoadedAssets): VideoSession {
    if (surface) throw new Error("Session already active");
    const gpu = loadRaster(bin, job.backend === "apple");
    raster = gpu;
    const root = gpu.tongue_gpu_attach();
    if (!root) throw failure("Raster initialization");
    surface = root;
    const output = driver.encoder_open_rate(current(), string0(request.out), request.width, request.height,
      request.qp, Number(request.codec === "hevc"), request.gop, request.fps);
    if (!output) throw failure("Encoder initialization");
    encoder = output;
    const live = () => {
      if (!surface || !encoder) throw new Error("Export session closed");
      return root;
    };
    function check(code: number) {
      if (code === 0) return;
      const at = gpu.tongue_gpu_error_ptr(root);
      const length = Number(gpu.tongue_gpu_error_len(root));
      throw new Error(at && length ? new TextDecoder().decode(toArrayBuffer(at, 0, length)) : "GPU raster error");
    }
    let decodeMs = 0;
    const events = new Uint32Array(7);
    function bindVideo(id: number, { asset, frame }: VideoFrameRequest) {
      const at = performance.now();
      const info = assets.videos.get(asset.name)?.info;
      const file = request.inputs[asset.name];
      if (!info || !file || !Number.isSafeInteger(frame) || frame < 0 || frame >= info.frames)
        throw new Error("Invalid frame request for " + asset.name);
      let decoder = lanes.get(id);
      if (!decoder) {
        if (lanes.size >= 32) throw new Error("Too many simultaneous video slots");
        const opened = driver.decoder_open(current(), string0(file), info.width, info.height, info.fps, Number(!!info.alpha));
        if (!opened) throw failure(asset.name);
        decoder = opened;
        lanes.set(id, decoder);
        counts.starts++;
      }
      const texture = gpu.tongue_gpu_video_texture(live(), id, info.width, info.height);
      if (!texture) throw new Error("Cannot allocate video slot for " + asset.name);
      if (driver.decoder_draw(decoder, frame, texture, events, events.length) < 0)
        throw failure(asset.name + " frame " + frame);
      counts.seeks += events[1] ?? 0;
      counts.hits += events[3] ?? 0;
      counts.holds += events[4] ?? 0;
      counts.skipped += events[5] ?? 0;
      if (info.alpha) counts.alphaFrames++;
      if (job.backend === "nvidia") cpuVp9Frames += events[6] ?? 0;
      decodeMs += performance.now() - at;
    }
    return {
      name: "gpu", bindVideo, dispose: release,
      beginFrame(images) {
        // Release both the decoder references and slot texture on a cut.
        // A returning clip repopulates its slot through hasImage().
        for (const [id, decoder] of lanes) {
          if (!images.has(id)) {
            gpu.tongue_gpu_release_video(live(), id);
            driver.decoder_close(decoder);
            lanes.delete(id);
          }
        }
      },
      get decodeMs() { return decodeMs; },
      init(w, h) {
        if (w !== request.width || h !== request.height) throw new Error("Unplanned frame geometry");
        check(gpu.tongue_gpu_init(live(), w, h));
      },
      defineGlyph(font: number, glyph: number, verbs: readonly PathVerb[]) {
        const bytes = encodeVerbs(verbs);
        check(gpu.tongue_gpu_define_glyph(live(), font, glyph, bytes, bytes.length));
      },
      hasGlyph: (font, glyph) => gpu.tongue_gpu_has_glyph(live(), font, glyph) === 1,
      hasImage: id => gpu.tongue_gpu_has_image(live(), id) === 1,
      loadImage: (id, bytes) => check(gpu.tongue_gpu_load_image(live(), id, bytes, bytes.length)),
      render: list => check(gpu.tongue_gpu_render(live(), list, list.length)),
      encode() {
        const target = gpu.tongue_gpu_output_texture(live());
        if (!target || driver.encoder_write(output, target) < 0) throw failure("Hardware encode");
      },
      finish() {
        live();
        if (driver.encoder_finish(output) < 0) throw failure("Hardware drain");
        release();
      },
      rgba8() { throw new Error("GPU export forbids RGBA readback"); },
      yuv420() { throw new Error("GPU export forbids YUV readback"); },
    };
  }
  return {
    start,
    preview(request) {
      const { width, height, file, frame, alpha, codec, segment, out, kind } = request;
      const pixels = kind === "poster" ? new Uint8Array(width * height * 4) : null;
      const result = driver.gpu_preview_rate(current(), string0(file), width, height, Number(alpha),
        kind === "proxy" ? -1 : frame, pixels, pixels?.length ?? 0, string0(out), segment, Number(codec === "hevc"), request.fps ?? 30);
      if (result < 0) throw failure(kind);
      return pixels ?? undefined;
    },
    metrics() {
      const stats = new Uint32Array(11);
      if (driver.gpu_metrics(current(), stats, stats.length) < 0) throw failure("Device metrics");
      const limits = new Uint32Array(job.backend === "nvidia" ? 4 : 2);
      if (job.kind === "probe" && driver.gpu_encode_limits(current(), Number(job.codec === "hevc"), limits) < 0)
        throw failure("Encoder limits");
      const driverName = driver.gpu_driver(current());
      if (!driverName) throw failure("Missing driver identity");
      return { ...counts,
        ...(job.backend === "nvidia" && job.kind === "export" ? { cpuVp9Frames } : {}),
        ...(job.kind === "probe" ? { encodeLimit: { width: limits[0] ?? 0, height: limits[1] ?? 0,
          ...(job.backend === "nvidia" ? { minWidth: limits[2] ?? 0, minHeight: limits[3] ?? 0 } : {}) } } : {}),
        driver: new CString(driverName).toString(), device: job.device,
        retainedSurfaces: stats[0] ?? -1, peakSurfaces: stats[1] ?? -1, surfaces: stats[2] ?? -1,
        imports: stats[3] ?? -1, waits: stats[4] ?? -1, encoded: stats[5] ?? -1, decoded: stats[6] ?? -1,
        hostFrames: stats[7] ?? -1, peakSurfaceKiB: stats[8] ?? -1, maxRssKiB: process.resourceUsage().maxRSS,
        peakVramKiB: stats[9] ?? -1, peakGttKiB: stats[10] ?? -1 };
    },
    close() {
      if (closed) return;
      release();
      driver.gpu_close(handle);
      closed = true;
    },
  };
}
