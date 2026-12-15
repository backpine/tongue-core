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
const media = dlopen(join(import.meta.dir, "../../../.deps/media.so"), {
  resident_open: { args: [ptr], returns: ptr },
  resident_error: { args: [], returns: ptr },
  resident_close: { args: [ptr], returns: FFIType.void },
  decoder_open: { args: [ptr, ptr, i32, i32, f64], returns: ptr },
  decoder_draw: { args: [ptr, i32, u32], returns: i32 },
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

interface Request {
  readonly asset: VideoAsset;
  readonly index: number;
}
interface Lane {
  readonly file: string;
  readonly handle: Pointer;
  next: number;
}

/** One thread and context own all native handles. Hand the engine only dimensions
 * and an identity token. No pixel data is read into the frame source. */
export class Resident implements RasterBackend, VideoFrameSource {
  readonly name = "resident";
  private readonly requests = new WeakMap<Uint8Array, Request>();
  private readonly lanes = new Map<number, Lane>();
  private device: Pointer | null;
  private encoder: Pointer | null = null;
  readonly stats = { imports: 0, outputs: 0, skipped: 0, rewinds: 0, starts: 0 };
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
    if (!info || info.alpha || !Number.isSafeInteger(index) || index < 0 || index > 2147483647 || index >= info.frames)
      throw new Error("Unsupported or missing video frame " + asset.name + " #" + index);
    const token = new Uint8Array(YUV_HEADER);
    writeYuvHeader(token, "NV12", info.width, info.height);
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
    if (lane && lane.file !== file) {
      media.decoder_close(lane.handle);
      this.lanes.delete(id);
      lane = undefined;
    }
    if (!lane) {
      const handle = media.decoder_open(this.live(), string0(file), width, height, fps);
      if (handle === null) throw error(asset.name);
      lane = { file, handle, next: 0 };
      this.lanes.set(id, lane);
      this.stats.starts++;
    }
    if (index < lane.next - 1) {
      this.stats.rewinds++;
      lane.next = 0;
    }
    this.stats.skipped += Math.max(0, index - lane.next);
    const target = this.gpu.videoTexture(id, width, height);
    if (media.decoder_draw(lane.handle, index, target) < 0) throw error(asset.name + " #" + index);
    lane.next = index + 1;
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
    if (media.encoder_finish(this.encoder) < 0) throw error("Drain H.264 VAAPI");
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
