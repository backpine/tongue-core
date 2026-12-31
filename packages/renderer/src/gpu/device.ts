// Device implementation used only by the worker. Keep pointer ownership local to
// this file, including partially constructed decoders and interrupted sessions.
import { CString, toArrayBuffer, type Pointer } from "bun:ffi";
import { encodeVerbs, type LoadedAssets, type PathVerb, type VideoFrameRequest } from "@tongue-core/engine";
import { join } from "node:path";
import { backends, rasterLibrary } from "../backends/definitions.ts";
import { gpu as layout, deviceMetrics, capabilities, uploads } from "./layout.ts";
import { loadAppleEncoder } from "../apple/abi.ts";
import { loadCapabilities, loadDriver, loadRaster, loadSoftwareCounters, loadTimer, preloadDependencies } from "./abi.ts";
import { BACKEND_API } from "../video/protocol.ts";
import type { Job, VideoJob } from "../video/protocol.ts";

import type { VideoDevice, VideoSession } from "../video/device.ts";

function string0(value: string) {
  if (value.includes("\0")) throw new Error("Invalid media path");
  return Buffer.from(value + "\0");
}

export function openDevice(job: Job, bin: string): VideoDevice {
  if (job.backend === "cpu") throw new Error("Expected a GPU backend");
  const definition = backends[job.backend];
  const path = join(bin, definition.libraries[0]);
  preloadDependencies(bin, definition.libraries);
  const driver = loadDriver(path);
  if (BACKEND_API !== driver.gpu_protocol()) throw new Error("Incompatible GPU runtime");
  function failure(operation: string) {
    const reason = driver.gpu_error();
    return new Error(operation + " · " + (reason ? new CString(reason).toString() : "unknown device error"));
  }
  const extended = definition.capabilities !== undefined && job.capabilities === definition.capabilities;
  const timing = job.kind === "export" && job.gpuTiming;
  const timer = timing && extended && definition.timers ? loadTimer(path) : undefined;
  const handle = driver.gpu_open(string0(job.device), job.budgetMiB);
  if (!handle) throw failure("Device initialization");
  let closed = false;
  const current = () => {
    if (closed) throw new Error("Device already closed");
    return handle;
  };
  let softwareFrames = 0;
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
    const gpu = loadRaster(bin, rasterLibrary(job.backend));
    raster = gpu;
    const root = gpu.tongue_gpu_attach();
    if (!root) throw failure("Raster initialization");
    surface = root;
    const bps = request.appleH264Bps;
    const output = bps === undefined
      ? driver.encoder_open_rate(current(), string0(request.out), request.width, request.height,
          request.qp, Number(request.codec === "hevc"), request.gop, request.fps)
      : loadAppleEncoder(path)(current(), string0(request.out), request.width,
          request.height, bps, request.gop, request.fps);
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
    timer?.gpu_timing_begin();
    const events = new Uint32Array(layout.EVENTS);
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
      counts.seeks += events[layout.SEEK] ?? 0;
      counts.hits += events[layout.HIT] ?? 0;
      counts.holds += events[layout.HOLD] ?? 0;
      counts.skipped += events[layout.SKIP] ?? 0;
      if (info.alpha) counts.alphaFrames++;
      if (definition.softwareVp9) softwareFrames += events[layout.DETAIL] ?? 0;
      if (request.hardwareDecode && softwareFrames) throw new Error("Unexpected software video decode");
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
      render(list) {
        timer?.gpu_timing_draw(1);
        check(gpu.tongue_gpu_render(live(), list, list.length));
        timer?.gpu_timing_draw(0);
      },
      encode() {
        const target = gpu.tongue_gpu_output_texture(live());
        if (!target || driver.encoder_write(output, target) < 0) throw failure("Hardware encode");
      },
      finish() {
        live();
        if (driver.encoder_finish(output) < 0) throw failure("Hardware drain");
        release();
      },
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
      if (kind === "probe") {
        const gpu = loadRaster(bin, rasterLibrary(job.backend));
        const root = gpu.tongue_gpu_attach();
        if (!root) throw failure("Raster probe initialization");
        try {
          // v2 list with one opaque rectangle. Exercise the real draw path without readback.
          const one = 0x3f800000;
          const list = new Uint8Array(Uint32Array.from([0x4c444c52, 2, 128, 128, 0, 0, 0, 0,
            2, 0, 0, 0x42800000, 0x42800000, 0, 0, 0, 0, 0, one, 0, 0, one, 0]).buffer);
          if (gpu.tongue_gpu_init(root, 128, 128) || gpu.tongue_gpu_render(root, list, list.length) ||
              !gpu.tongue_gpu_output_texture(root)) throw failure("Raster probe");
        } finally { gpu.tongue_gpu_destroy(root); }
      }
      return pixels ?? undefined;
    },
    metrics() {
      const stats = new Uint32Array(layout.METRICS);
      if (driver.gpu_metrics(current(), stats, stats.length) < 0) throw failure("Device metrics");
      const limits = new Uint32Array(layout.CAPS);
      if (job.kind === "probe") {
        const hevc = Number(job.codec === "hevc");
        // Older drivers write only the first two or four words.
        const result = extended
          ? loadCapabilities(path).gpu_capabilities(current(), hevc, limits, limits.length, layout.CAPS_VERSION)
          : driver.gpu_encode_limits(current(), hevc, limits);
        if (result < 0) throw failure("Encoder limits");
      }
      const software = definition.softwareVp9 && extended ? new Uint32Array(2) : undefined;
      if (software && loadSoftwareCounters(path).gpu_software_video(current(), software, software.length) < 0)
        throw failure("Software decode counters");
      if (software && job.kind === "export" && software[1] !== softwareFrames)
        throw failure("Inconsistent video upload counts");
      const times = new Float64Array(6);
      const valid = timer?.gpu_timing_end(times, times.length);
      if (valid !== undefined && valid < 0) throw failure("GPU timing");
      const complete = valid === 1 && times[5] === stats[layout.ENCODED];
      const driverName = driver.gpu_driver(current());
      if (!driverName) throw failure("Missing driver identity");
      return { ...counts, ...deviceMetrics(stats),
        ...uploads(!!definition.softwareVp9, software?.[1] ?? softwareFrames, software?.[0]),
        ...(job.kind === "probe" ? capabilities(limits) : {}),
        timing: timing ? { wait: timer ? times[0] ?? null : null, submit: timer ? times[1] ?? null : null,
          drain: timer ? times[2] ?? null : null, draw: complete ? times[3] ?? null : null,
          convert: complete ? times[4] ?? null : null } : undefined,
        driver: new CString(driverName).toString(), device: job.device, maxRssKiB: process.resourceUsage().maxRSS };
    },
    close() {
      if (closed) return;
      release();
      driver.gpu_close(handle);
      closed = true;
    },
  };
}
