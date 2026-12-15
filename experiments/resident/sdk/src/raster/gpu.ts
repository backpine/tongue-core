import { dlopen, FFIType, toArrayBuffer, type Pointer } from "bun:ffi";
import { encodeVerbs, RasterError, type PathVerb, type RasterBackend } from "@tongue-core/engine";
import type { DirectRasterBackend, PixelFormat } from "./direct.ts";
import { hasRenderNode } from "./library.ts";
import { existsSync } from "node:fs";
import { join } from "node:path";
const path = join(import.meta.dir, "../../../gpu-raster/target/release/libgpu_raster.so");

// The GPU rasterizer (crates/gpu-raster: headless EGL + OpenGL ES 3.1 on a DRM render node, no
// display server), behind the same calls as the wasm raster, through bun:ffi. For render servers.
//
// Its frames are not byte-identical to the CPU raster's (GPU float math and half-float surfaces),
// only within a few levels (max channel difference 7, SSIM 0.9997 on the demo), far below encoder
// noise. It is never chosen automatically.

const { ptr, u32, i32, u64 } = FFIType;

function open(path: string) {
  return dlopen(path, {
    tongue_resident_init: { args: [ptr, u32, u32], returns: i32 },
    tongue_resident_root: { args: [ptr], returns: u32 },
    tongue_resident_video: { args: [ptr, u32, u32, u32], returns: u32 },
    tongue_gpu_create: { args: [], returns: ptr },
    tongue_gpu_destroy: { args: [ptr], returns: FFIType.void },
    tongue_gpu_init: { args: [ptr, u32, u32], returns: i32 },
    tongue_gpu_define_glyph: { args: [ptr, u32, u32, ptr, u64], returns: i32 },
    tongue_gpu_has_glyph: { args: [ptr, u32, u32], returns: i32 },
    tongue_gpu_load_image: { args: [ptr, u32, ptr, u64], returns: i32 },
    tongue_gpu_has_image: { args: [ptr, u32], returns: i32 },
    tongue_gpu_render: { args: [ptr, ptr, u64], returns: i32 },
    tongue_gpu_yuv420: { args: [ptr], returns: ptr },
    tongue_gpu_rgba8: { args: [ptr], returns: ptr },
    tongue_gpu_error_ptr: { args: [ptr], returns: ptr },
    tongue_gpu_error_len: { args: [ptr], returns: u64 },
  });
}

type GpuLibrary = ReturnType<typeof open>;

/** Whether there is a GPU raster library and a render node for it (whether the driver answers is up to `create`). */
export const gpuRasterAvailable = (): boolean => existsSync(path) && hasRenderNode();

export class GpuRaster implements RasterBackend, DirectRasterBackend {
  readonly name = "gpu";
  private width = 0;
  private height = 0;

  private constructor(private readonly lib: GpuLibrary, private handle: Pointer | null) {}

  /** A GPU raster on this machine's render node; fails when there is no library or no GPU. */
  static async create(): Promise<GpuRaster> {
    if (!existsSync(path)) throw new RasterError("Run bash build.sh in experiments/resident");
    const lib = open(path);
    const handle = lib.symbols.tongue_gpu_create();
    if (handle === null) throw new RasterError("No GPU context (EGL surfaceless + GLES 3.1) on this machine.");
    return new GpuRaster(lib, handle);
  }

  get size(): { readonly width: number; readonly height: number } {
    return { width: this.width, height: this.height };
  }

  private live(): Pointer {
    if (this.handle === null) throw new RasterError("The GPU raster was used after dispose().");
    return this.handle;
  }

  private check(what: string, code: number): void {
    if (code === 0) return;
    const h = this.live();
    const at = this.lib.symbols.tongue_gpu_error_ptr(h);
    const len = Number(this.lib.symbols.tongue_gpu_error_len(h));
    const message = at === null || len === 0 ? "unknown error" : new TextDecoder().decode(new Uint8Array(toArrayBuffer(at, 0, len)));
    throw new RasterError(`${what} failed: ${message}`);
  }

  initResident(width: number, height: number): void {
    this.check("initResident", this.lib.symbols.tongue_resident_init(this.live(), width, height));
    this.width = width;
    this.height = height;
  }

  composite(): number {
    return this.lib.symbols.tongue_resident_root(this.live());
  }

  videoTexture(id: number, width: number, height: number): number {
    const texture = this.lib.symbols.tongue_resident_video(this.live(), id, width, height);
    if (!texture) throw new RasterError("Invalid video texture");
    return texture;
  }

  init(width: number, height: number): void {
    this.check("init", this.lib.symbols.tongue_gpu_init(this.live(), width, height));
    this.width = width;
    this.height = height;
  }

  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>): void {
    const bytes = encodeVerbs(verbs);
    this.check(`defineGlyph(${font}, ${glyph})`, this.lib.symbols.tongue_gpu_define_glyph(this.live(), font, glyph, bytes, bytes.length));
  }

  hasGlyph(font: number, glyph: number): boolean {
    return this.lib.symbols.tongue_gpu_has_glyph(this.live(), font, glyph) === 1;
  }

  loadImage(id: number, qoi: Uint8Array): void {
    this.check(`loadImage(${id})`, this.lib.symbols.tongue_gpu_load_image(this.live(), id, qoi, qoi.length));
  }

  hasImage(id: number): boolean {
    return this.lib.symbols.tongue_gpu_has_image(this.live(), id) === 1;
  }

  render(list: Uint8Array): void {
    this.check("render", this.lib.symbols.tongue_gpu_render(this.live(), list, list.length));
  }

  /** A view of the library's mapped frame: valid only until the next call on this raster. */
  private mapped(at: Pointer | null, len: number, what: string): Uint8Array {
    if (at === null) throw new RasterError(`${what} returned nothing`);
    return new Uint8Array(toArrayBuffer(at, 0, len));
  }

  /** The library keeps one mapped frame, which the next render overwrites: copied into `out`. */
  renderInto(list: Uint8Array, format: PixelFormat, out: Uint8Array): void {
    this.render(list);
    out.set(format === "yuv420p"
      ? this.mapped(this.lib.symbols.tongue_gpu_yuv420(this.live()), (this.width * this.height * 3) / 2, "yuv420")
      : this.mapped(this.lib.symbols.tongue_gpu_rgba8(this.live()), this.width * this.height * 4, "rgba8"));
  }

  rgba8(): Uint8Array {
    return this.mapped(this.lib.symbols.tongue_gpu_rgba8(this.live()), this.width * this.height * 4, "rgba8").slice();
  }

  yuv420(): Uint8Array {
    return this.mapped(this.lib.symbols.tongue_gpu_yuv420(this.live()), (this.width * this.height * 3) / 2, "yuv420").slice();
  }

  dispose(): void {
    if (this.handle !== null) this.lib.symbols.tongue_gpu_destroy(this.handle);
    this.handle = null;
  }
}
