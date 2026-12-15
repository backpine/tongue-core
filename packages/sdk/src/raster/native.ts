import { dlopen, FFIType, type Library, type Pointer } from "bun:ffi";
import { encodeVerbs, RasterError, type PathVerb, type RasterBackend } from "@tongue-core/engine";
import type { DirectRasterBackend, PixelFormat } from "./direct.ts";
import { cpuRunsNativeBuild, rasterLibraryHint, rasterLibraryPath } from "./library.ts";

// The CPU rasterizer as a native library, for servers: the same Rust crate as the WebAssembly
// build, compiled for x86-64-v3 (AVX2) and called through bun:ffi. Frames are byte-identical to
// the wasm raster's. Each instance owns its own renderer, which draws a frame in horizontal bands
// sized to stay in a core's cache and can split them across threads.

/** One native function's signature; the const type parameters keep the exact FFI types. */
const sig = <const A extends ReadonlyArray<FFIType>, const R extends FFIType>(args: A, returns: R) => ({ args, returns });

const symbols = {
  tongue_raster_new: sig([], FFIType.ptr),
  tongue_raster_drop: sig([FFIType.ptr], FFIType.void),
  tongue_raster_init: sig([FFIType.ptr, FFIType.u32, FFIType.u32], FFIType.i32),
  tongue_raster_threads: sig([FFIType.ptr, FFIType.u32], FFIType.i32),
  tongue_raster_bands: sig([FFIType.ptr, FFIType.i32], FFIType.i32),
  tongue_raster_define_glyph: sig([FFIType.ptr, FFIType.u32, FFIType.u32, FFIType.ptr, FFIType.u64], FFIType.i32),
  tongue_raster_has_glyph: sig([FFIType.ptr, FFIType.u32, FFIType.u32], FFIType.i32),
  tongue_raster_load_image: sig([FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u64], FFIType.i32),
  tongue_raster_has_image: sig([FFIType.ptr, FFIType.u32], FFIType.i32),
  tongue_raster_render: sig([FFIType.ptr, FFIType.ptr, FFIType.u64], FFIType.i32),
  tongue_raster_rgba8_into: sig([FFIType.ptr, FFIType.ptr, FFIType.u64], FFIType.i32),
  tongue_raster_yuv420_into: sig([FFIType.ptr, FFIType.ptr, FFIType.u64], FFIType.i32),
  tongue_raster_render_yuv420: sig([FFIType.ptr, FFIType.ptr, FFIType.u64, FFIType.ptr, FFIType.u64], FFIType.i32),
  tongue_raster_error_len: sig([FFIType.ptr], FFIType.u64),
  tongue_raster_error_copy: sig([FFIType.ptr, FFIType.ptr, FFIType.u64], FFIType.u64),
};

type NativeLibrary = Library<typeof symbols>;

let library: NativeLibrary | undefined;

function load(): NativeLibrary {
  if (library) return library;
  const path = rasterLibraryPath("native");
  if (!path) throw new RasterError(`No native raster library here; ${rasterLibraryHint("native")}.`);
  if (!cpuRunsNativeBuild()) throw new RasterError("This CPU lacks AVX2/BMI2/FMA (x86-64-v3), which the native raster is built for; use the wasm raster.");
  library = dlopen(path, symbols);
  return library;
}

/** Whether this machine has a native raster it can run. */
export const nativeRasterAvailable = (): boolean => rasterLibraryPath("native") !== null && cpuRunsNativeBuild();

const big = (v: number | bigint): number => (typeof v === "bigint" ? Number(v) : v);

export interface NativeRasterOptions {
  /** Threads per frame (default 1). For throughput run one renderer per core instead. */
  readonly threads?: number;
  /** Band height in rows, "auto" (sized to the cache, the default) or "off" (whole frames). All give the same bytes. */
  readonly bands?: number | "auto" | "off";
}

export class NativeRaster implements RasterBackend, DirectRasterBackend {
  readonly name = "native";
  private width = 0;
  private height = 0;
  private disposed = false;

  private constructor(private readonly lib: NativeLibrary, private readonly handle: Pointer | bigint) {}

  static async create(options: NativeRasterOptions = {}): Promise<NativeRaster> {
    const lib = load();
    const handle = lib.symbols.tongue_raster_new();
    if (handle === null) throw new RasterError("The native raster could not allocate a renderer.");
    const raster = new NativeRaster(lib, handle);
    if (options.threads !== undefined) raster.check("threads", lib.symbols.tongue_raster_threads(handle, options.threads));
    const bands = options.bands ?? "auto";
    raster.check("bands", lib.symbols.tongue_raster_bands(handle, bands === "auto" ? -1 : bands === "off" ? 0 : Math.max(2, Math.round(bands))));
    return raster;
  }

  get size(): { readonly width: number; readonly height: number } {
    return { width: this.width, height: this.height };
  }

  private live(): Pointer | bigint {
    if (this.disposed) throw new RasterError("The native raster was used after dispose().");
    return this.handle;
  }

  private check(what: string, code: number): void {
    if (code === 0) return;
    const s = this.lib.symbols;
    const len = big(s.tongue_raster_error_len(this.handle));
    const buf = new Uint8Array(Math.max(len, 1));
    const n = big(s.tongue_raster_error_copy(this.handle, buf, buf.length));
    throw new RasterError(`${what} failed (${code}): ${new TextDecoder().decode(buf.subarray(0, n))}`);
  }

  init(width: number, height: number): void {
    this.check("init", this.lib.symbols.tongue_raster_init(this.live(), width, height));
    this.width = width;
    this.height = height;
  }

  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>): void {
    const bytes = encodeVerbs(verbs);
    this.check(`defineGlyph(${font}, ${glyph})`, this.lib.symbols.tongue_raster_define_glyph(this.live(), font, glyph, bytes, bytes.length));
  }

  hasGlyph(font: number, glyph: number): boolean {
    return this.lib.symbols.tongue_raster_has_glyph(this.live(), font, glyph) === 1;
  }

  loadImage(id: number, qoi: Uint8Array): void {
    this.check(`loadImage(${id})`, this.lib.symbols.tongue_raster_load_image(this.live(), id, qoi, qoi.length));
  }

  hasImage(id: number): boolean {
    return this.lib.symbols.tongue_raster_has_image(this.live(), id) === 1;
  }

  render(list: Uint8Array): void {
    this.check("render", this.lib.symbols.tongue_raster_render(this.live(), list, list.length));
  }

  /** Draws and converts to I420 in one pass, band by band while each band is in cache. */
  renderInto(list: Uint8Array, format: PixelFormat, out: Uint8Array): void {
    if (format === "yuv420p") {
      this.check("render", this.lib.symbols.tongue_raster_render_yuv420(this.live(), list, list.length, out, out.length));
      return;
    }
    this.render(list);
    this.check("rgba8", this.lib.symbols.tongue_raster_rgba8_into(this.live(), out, out.length));
  }

  rgba8(): Uint8Array {
    const out = new Uint8Array(this.width * this.height * 4);
    this.check("rgba8", this.lib.symbols.tongue_raster_rgba8_into(this.live(), out, out.length));
    return out;
  }

  yuv420(): Uint8Array {
    const out = new Uint8Array((this.width * this.height * 3) / 2);
    this.check("yuv420", this.lib.symbols.tongue_raster_yuv420_into(this.live(), out, out.length));
    return out;
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lib.symbols.tongue_raster_drop(this.handle);
  }
}
