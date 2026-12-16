// Worker-local software codec handles. The raster receives one packed I420 or
// I420A slot at a time, exactly like the existing CPU render path.
import { CString, dlopen, FFIType, type Pointer } from "bun:ffi";
import { join } from "node:path";
import { Raster, writeYuvHeader, YUV_HEADER, yuvSize, type RasterBackend } from "@tongue-core/engine";
import { NativeRaster } from "@tongue-core/sdk";
import type { VideoDevice } from "../video/device.ts";
import { BACKEND_API } from "../video/protocol.ts";
import type { Job, Metrics } from "../video/protocol.ts";

function codecs(bin: string) {
  const { i32, ptr, u64 } = FFIType;
  return dlopen(join(bin, "libtongue_cpu.so"), {
    cpu_protocol: { args: [], returns: i32 },
    cpu_error: { args: [], returns: ptr },
    cpu_open: { args: [ptr, i32, i32, i32], returns: ptr },
    cpu_frames: { args: [ptr], returns: i32 },
    cpu_read: { args: [ptr, i32, ptr, u64, ptr], returns: i32 },
    cpu_close: { args: [ptr], returns: FFIType.void },
    cpu_encoder: { args: [ptr, i32, i32, i32, i32, ptr, i32, i32, i32], returns: ptr },
    cpu_write: { args: [ptr, ptr, u64], returns: i32 },
    cpu_finish: { args: [ptr], returns: i32 },
    cpu_poster: { args: [ptr, u64, i32, i32, ptr, u64], returns: i32 },
  }).symbols;
}

function string0(value: string) {
  if (value.includes("\0")) throw new Error("Invalid codec argument");
  return Buffer.from(value + "\0");
}

export async function openSoftware(job: Job, bin: string): Promise<VideoDevice> {
  const api = codecs(bin);
  if (api.cpu_protocol() !== BACKEND_API) throw new Error("Incompatible CPU runtime");
  const raster: RasterBackend | undefined = job.kind !== "export" ? undefined :
    job.raster === "native" ? await NativeRaster.create({ threads: 1 }) : await Raster.create();
  function error(operation: string) {
    const message = api.cpu_error();
    return new Error(operation + (message ? " · " + new CString(message).toString() : ""));
  }
  const counts = { decoded: 0, encoded: 0, seeks: 0, hits: 0, starts: 0, skipped: 0, alphaFrames: 0, holds: 0, hostFrames: 0 };
  const lanes = new Map<number, ReturnType<typeof decoder>>();
  let encoder: Pointer | bigint | null = null;
  function decoder(file: string, width: number, height: number, alpha: boolean) {
    const buffer = new Uint8Array(YUV_HEADER + yuvSize(width, height) + (alpha ? width * height : 0));
    writeYuvHeader(buffer, alpha ? "I420A" : "I420", width, height);
    const data = buffer.subarray(YUV_HEADER);
    const ptr = api.cpu_open(string0(file), width, height, Number(alpha));
    if (!ptr) throw error("Open " + file);
    const stats = new Uint32Array(4);
    counts.starts++;
    return {
      frames: api.cpu_frames(ptr), data,
      read(frame: number) {
        const [decoded = 0, seeks = 0, hits = 0] = stats;
        if (!Number.isInteger(frame) || frame < 0 || api.cpu_read(ptr, frame, data, data.length, stats) !== 0)
          throw error(file + " frame " + frame);
        const added = (stats[0] ?? 0) - decoded;
        counts.decoded += added;
        counts.skipped += Math.max(0, added - 1);
        counts.seeks += (stats[1] ?? 0) - seeks;
        counts.hits += (stats[2] ?? 0) - hits;
        counts.holds += stats[3] ?? 0;
        if (alpha) counts.alphaFrames++;
        return buffer;
      },
      close: () => api.cpu_close(ptr),
    };
  }
  function start(path: string, w: number, h: number, fps: number, crf: number, preset: string, gop: number, threads: number) {
    encoder = api.cpu_encoder(string0(path), w, h, fps, crf, string0(preset), gop, threads, Number(job.codec === "hevc"));
    if (!encoder) throw error("Software encoder");
  }
  function write(data: Uint8Array) {
    if (!encoder || api.cpu_write(encoder, data, data.length) !== 0) throw error("Encode frame");
    counts.hostFrames++;
  }
  function finish() {
    if (!encoder) throw new Error("Encoder already closed");
    const n = api.cpu_finish(encoder);
    encoder = null;
    if (n < 1) throw new Error("Incomplete encoded output");
    counts.encoded += n;
  }
  function release() {
    for (const lane of lanes.values()) lane.close();
    lanes.clear();
    if (encoder) api.cpu_finish(encoder);
    encoder = null;
  }
  return {
    start(request, assets) {
      if (!raster || request.raster !== raster.name) throw new Error("Wrong software raster");
      start(request.out, request.width, request.height, request.fps, request.qp, request.preset, request.gop, request.threads);
      let decodeMs = 0;
      return {
        name: raster.name,
        get decodeMs() { return decodeMs; },
        beginFrame(images) {
          for (const [id, lane] of lanes) if (!images.has(id)) {
            lane.close();
            lanes.delete(id);
          }
        },
        bindVideo(id, { asset, frame }) {
          const before = performance.now();
          const info = assets.videos.get(asset.name)?.info;
          if (!info) throw new Error("Missing metadata for " + asset.name);
          let lane = lanes.get(id);
          if (!lane) {
            const file = request.inputs[asset.name];
            if (!file || lanes.size >= 32) throw new Error("Cannot open slot " + asset.name);
            lane = decoder(file, info.width, info.height, !!info.alpha);
            lanes.set(id, lane);
          }
          // A film opened on AMD can later select software for an unsupported
          // export. Its frame indices use the original source clock.
          const tick = info.fps === 30 ? frame : Math.min(lane.frames - 1, Math.round(frame * 30 / info.fps));
          const image = lane.read(tick);
          decodeMs += performance.now() - before;
          raster.loadImage(id, image);
        },
        init: (w, h) => raster.init(w, h),
        hasGlyph: (font, glyph) => raster.hasGlyph(font, glyph),
        defineGlyph: (font, glyph, verbs) => raster.defineGlyph(font, glyph, verbs),
        hasImage: id => raster.hasImage(id),
        loadImage: (id, data) => raster.loadImage(id, data),
        render: list => raster.render(list),
        rgba8: () => raster.rgba8(),
        yuv420: () => raster.yuv420(),
        encode: () => write(raster.yuv420()),
        dispose: release,
        finish() { finish(); release(); },
      };
    },
    preview({ kind, file, width, height, alpha, frame, out, segment }) {
      const lane = decoder(file, width, height, alpha);
      lanes.set(0, lane);
      const area = width * height;
      if (kind === "poster") {
        const pixels = new Uint8Array(area * 4);
        lane.read(Math.min(frame, lane.frames - 1));
        if (api.cpu_poster(lane.data, lane.data.length, width, height, pixels, pixels.length) !== 0)
          throw new Error("Invalid poster");
        counts.hostFrames++;
        release();
        return pixels;
      }
      const packed = alpha ? new Uint8Array(3 * area).fill(128) : lane.data;
      const frames = kind === "probe" ? 1 : lane.frames;
      for (let i = 0; i < frames; i++) {
        if (i % segment === 0) {
          const path = join(out, String(i / segment).padStart(5, "0") + ".bin");
          start(path, width, alpha ? height * 2 : height, 30, alpha ? 17 : 22, "veryfast", 15, 2);
        }
        lane.read(i);
        if (alpha) {
          // Stack limited-range grayscale below the color picture.
          packed.set(lane.data.subarray(0, area));
          const mask = lane.data.subarray(area * 3/2);
          for (let j = 0; j < area; j++) packed[area + j] = 16 + Math.round((mask[j] ?? 0) * 219/255);
          packed.set(lane.data.subarray(area, area * 5/4), area * 2);
          packed.set(lane.data.subarray(area * 5/4, area * 3/2), area * 5/2);
        }
        write(packed);
        if ((i + 1) % segment === 0 || i + 1 === frames) finish();
      }
      release();
      return undefined;
    },
    metrics(): Metrics {
      return { ...counts, device: job.device, driver: job.codec === "hevc" ? "libx265" : "libx264",
        retainedSurfaces: lanes.size, peakSurfaces: 0, surfaces: 0, imports: 0, waits: 0,
        peakSurfaceKiB: 0, peakVramKiB: 0, peakGttKiB: 0, maxRssKiB: process.resourceUsage().maxRSS };
    },
    close() { release(); raster?.dispose(); },
  };
}
