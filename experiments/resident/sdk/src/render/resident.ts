import { emptySurfaceStats } from "./surfaces.ts";
import { CString, dlopen, FFIType, type Pointer } from "bun:ffi";
import { join } from "node:path";
import {
  writeYuvHeader,
  YUV_HEADER,
  type LoadedAssets,
  type PathVerb,
  type RasterBackend,
  type VideoFrameSource,
} from "@tongue-core/engine";
import type { VideoAsset } from "@tongue-core/film";
import { GpuRaster } from "../raster/gpu.ts";

const { ptr, i32, f64, u32 } = FFIType;
const decode = process.env["TONGUE_DIRECT_DECODE"] === "1";
if (decode && ["TONGUE_NATIVE_INPUT", "TONGUE_NATIVE_AV", "TONGUE_DIRECT_VA"].some(k => process.env[k] !== "1"))
  throw new Error("Direct decode requires native input, audio, MP4 and direct VA encoding");
const media = dlopen(join(import.meta.dir, "../../../.deps", decode ? "vld.so" : "media.so"), {
  resident_open: { args: [ptr], returns: ptr },
  resident_error: { args: [], returns: ptr },
  resident_close: { args: [ptr], returns: FFIType.void },
  decoder_ticks: { args: [ptr, f64], returns: i32 },
  decoder_open: { args: [ptr, ptr, i32, i32, f64, i32], returns: ptr },
  decoder_draw: { args: [ptr, i32, u32, ptr, u32], returns: i32 },
  decoder_close: { args: [ptr], returns: FFIType.void },
  encoder_open: { args: [ptr, ptr, i32, i32, f64, i32, i32], returns: ptr },
  encoder_write: { args: [ptr, u32], returns: i32 },
  encoder_finish: { args: [ptr], returns: i32 },
  encoder_close: { args: [ptr], returns: FFIType.void },
}).symbols;

function error(label: string): Error {
  const p = media.resident_error();
  return new Error(label + " · " + (p === null ? "unknown native failure" : new CString(p).toString()));
}
function string0(s: string) {
  if (s.includes("\0")) throw new Error("NUL in media path");
  return Buffer.from(s + "\0");
}

// Preserve the complete duration of sparse sources in the shared engine's
// frameAtSeconds clamp. Leave source metadata and production imports alone.
export function timelineAssets(assets: LoadedAssets, sources: Readonly<Record<string, string>>): LoadedAssets {
  const videos = new Map(assets.videos);
  for (const [name, video] of videos) {
    const { info } = video;
    const path = sources[name];
    if (!path || Math.round(info.duration * info.fps) === info.frames) continue;
    const frames = media.decoder_ticks(string0(path), info.fps);
    if (frames < 0) throw error(name);
    if (frames > 0) videos.set(name, { ...video, info: { ...info, frames } });
  }
  return { ...assets, videos };
}

interface Request {
  readonly asset: VideoAsset;
  readonly index: number;
}
interface Lane {
  readonly file: string;
  readonly assetName: string;
  readonly handle: Pointer;
}

/** One thread and context own all native handles. Hand the engine only dimensions
 * and an identity token. No pixel data is read into the frame source. */
export class Resident implements RasterBackend, VideoFrameSource {
  readonly name = "resident";
  private readonly requests = new WeakMap<Uint8Array, Request>();
  private readonly lanes = new Map<number, Lane>();
  private device: Pointer | null;
  private encoder: Pointer | null = null;
  private readonly counters = new Uint32Array(7);
  readonly stats = emptySurfaceStats();
  private constructor(
    private gpu: GpuRaster,
    device: Pointer,
    private assets: LoadedAssets,
    private sources: Readonly<Record<string, string>>,
  ) {
    this.device = device;
  }
  static async create(assets: LoadedAssets, sources: Readonly<Record<string, string>>) {
    const gpu = await GpuRaster.create();
    const node = process.env["TONGUE_VAAPI_DEVICE"] ?? "/dev/dri/renderD128";
    const device = media.resident_open(string0(node));
    if (device === null) {
      gpu.dispose();
      throw error("Resident initialization");
    }
    return new Resident(gpu, device, assets, sources);
  }
  private live(): Pointer {
    if (this.device === null) throw new Error("Closed media session");
    return this.device;
  }
  init(w: number, h: number) {
    this.live();
    this.gpu.initResident(w, h);
  }
  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>) {
    this.gpu.defineGlyph(font, glyph, verbs);
  }
  hasGlyph(font: number, glyph: number) {
    return this.gpu.hasGlyph(font, glyph);
  }
  hasImage(id: number) {
    return this.gpu.hasImage(id);
  }
  render(list: Uint8Array) {
    this.gpu.render(list);
  }
  rgba8(): never {
    throw new Error("Resident renders cannot read back RGBA");
  }
  yuv420(): never {
    throw new Error("Resident renders cannot read back I420");
  }

  frame(asset: VideoAsset, index: number) {
    const info = this.assets.videos.get(asset.name)?.info;
    if (!info || !Number.isSafeInteger(index) || index < 0 || index > 2147483647 || index >= info.frames)
      throw new Error("Unsupported or missing video frame " + asset.name + " #" + index);
    if (info.alpha && info.alpha !== "vp9")
      throw new Error("GPU transparency requires VP9 WebM, got " + info.alpha + " for " + asset.name);
    const token = new Uint8Array(YUV_HEADER);
    writeYuvHeader(token, info.alpha ? "I420A" : "NV12", info.width, info.height);
    this.requests.set(token, { asset, index });
    return token;
  }
  loadImage(id: number, image: Uint8Array) {
    const request = this.requests.get(image);
    if (!request) {
      this.gpu.loadImage(id, image);
      return;
    }
    const { asset, index } = request;
    const info = this.assets.videos.get(asset.name)?.info;
    const file = this.sources[asset.name];
    if (!info || !file) throw new Error("No original for " + asset.name);
    const { width, height, fps } = info;
    let lane = this.lanes.get(id);
    if (lane && (lane.file !== file || lane.assetName !== asset.name)) {
      media.decoder_close(lane.handle);
      this.lanes.delete(id);
      lane = undefined;
    }
    if (!lane) {
      const handle = media.decoder_open(this.live(), string0(file), width, height, fps, info.alpha ? 1 : 0);
      if (handle === null) throw error(asset.name);
      lane = { file, assetName: asset.name, handle };
      this.lanes.set(id, lane);
      this.stats.starts++;
    }
    const target = this.gpu.videoTexture(id, width, height);
    if (media.decoder_draw(lane.handle, index, target, this.counters, this.counters.length) < 0)
      throw error(asset.name + " #" + index);
    const [decoded = 0, seeks = 0, rewinds = 0, hits = 0, holds = 0, skipped = 0, resized = 0] = this.counters;
    if (info.alpha) {
      this.stats.alphaDecoded += decoded;
      this.stats.alphaImports++;
    }
    this.stats.decoded += decoded;
    this.stats.seeks += seeks;
    this.stats.rewinds += rewinds;
    this.stats.cacheHits += hits;
    this.stats.holds += holds;
    this.stats.skipped += skipped;
    this.stats.resized += resized;
    this.stats.imports++;
  }

  start(out: string, w: number, h: number, fps: number, qp: number, hevc: boolean) {
    if (this.encoder !== null) throw new Error("Encoder already started");
    this.encoder = media.encoder_open(this.live(), string0(out), w, h, fps, qp, hevc ? 1 : 0);
    if (this.encoder === null) throw error("Open VAAPI encoder");
  }
  encode() {
    if (this.encoder === null) throw new Error("Encoder closed");
    if (media.encoder_write(this.encoder, this.gpu.composite()) < 0) throw error("Encode resident frame");
    this.stats.outputs++;
  }
  finish() {
    if (this.encoder === null) throw new Error("No active encode");
    if (media.encoder_finish(this.encoder) < 0) throw error("Drain VAAPI");
    media.encoder_close(this.encoder);
    this.encoder = null;
  }
  dispose() {
    if (this.device === null) return;
    if (this.encoder !== null) media.encoder_close(this.encoder);
    this.encoder = null;
    for (const lane of this.lanes.values()) media.decoder_close(lane.handle);
    this.lanes.clear();
    media.resident_close(this.device);
    this.device = null;
    this.gpu.dispose();
  }
}
