// The TypeScript side of the Rust raster: instantiates the embedded WebAssembly and moves bytes
// in and out of its memory. Works the same in Bun, browsers and web workers.
import type { PathVerb } from "../text/font-types.ts";
import { encodeVerbs } from "../paint/list.ts";
import type { RasterBackend } from "./backend.ts";
import { rasterWasmBase64 } from "./wasm-bytes.ts";

export class RasterError extends Error {
  override name = "RasterError";
}

type WasmFn = (...args: ReadonlyArray<number>) => number;
type WasmProc = (...args: ReadonlyArray<number>) => void;

interface Exports {
  readonly memory: WebAssembly.Memory;
  readonly alloc: WasmFn;
  readonly free: WasmProc;
  readonly init: WasmFn;
  readonly define_glyph: WasmFn;
  readonly has_glyph: WasmFn;
  readonly load_image: WasmFn;
  readonly has_image: WasmFn;
  readonly render: WasmFn;
  readonly error_ptr: WasmFn;
  readonly error_len: WasmFn;
  readonly rgba8: WasmFn;
  readonly yuv420: WasmFn;
  readonly png: WasmFn;
  readonly png_ptr: WasmFn;
}

/** Narrows one export to a numeric function. WebAssembly returns i32/f32 results as numbers;
 *  anything else means the binary and this wrapper disagree. */
function fn(exports: WebAssembly.Exports, name: string): WasmFn {
  const f = exports[name];
  if (typeof f !== "function") throw new RasterError(`raster.wasm does not export ${name}`);
  return (...args) => {
    const out: unknown = f(...args);
    if (typeof out !== "number") throw new RasterError(`raster.wasm ${name} returned ${typeof out}`);
    return out;
  };
}

/** Narrows an export that returns nothing. */
function proc(exports: WebAssembly.Exports, name: string): WasmProc {
  const f = exports[name];
  if (typeof f !== "function") throw new RasterError(`raster.wasm does not export ${name}`);
  return (...args) => {
    f(...args);
  };
}

function bind(exports: WebAssembly.Exports): Exports {
  const memory = exports["memory"];
  if (!(memory instanceof WebAssembly.Memory)) throw new RasterError("raster.wasm does not export its memory");
  return {
    memory,
    alloc: fn(exports, "alloc"),
    free: proc(exports, "free"),
    init: fn(exports, "init"),
    define_glyph: fn(exports, "define_glyph"),
    has_glyph: fn(exports, "has_glyph"),
    load_image: fn(exports, "load_image"),
    has_image: fn(exports, "has_image"),
    render: fn(exports, "render"),
    error_ptr: fn(exports, "error_ptr"),
    error_len: fn(exports, "error_len"),
    rgba8: fn(exports, "rgba8"),
    yuv420: fn(exports, "yuv420"),
    png: fn(exports, "png"),
    png_ptr: fn(exports, "png_ptr"),
  };
}

/** Base64 → bytes with `atob`, which every target has (Buffer is Node-only). */
function decodeBase64(text: string): Uint8Array<ArrayBuffer> {
  const binary = atob(text);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

let compiled: Promise<WebAssembly.Module> | undefined;

export class Raster implements RasterBackend {
  readonly name = "wasm";
  private width = 0;
  private height = 0;

  private constructor(private readonly x: Exports) {}

  /** A new, independent raster instance. The module is compiled once and shared. */
  static async create(module?: WebAssembly.Module): Promise<Raster> {
    // Runtimes that may not compile WebAssembly from bytes (Cloudflare Workers) pass the module
    // they imported; everywhere else the embedded bytes are compiled once and shared.
    const instance = await WebAssembly.instantiate(module ?? (await (compiled ??= WebAssembly.compile(decodeBase64(rasterWasmBase64)))), {});
    return new Raster(bind(instance.exports));
  }

  get size(): { readonly width: number; readonly height: number } {
    return { width: this.width, height: this.height };
  }

  private fail(what: string, code: number): never {
    const ptr = this.x.error_ptr();
    const len = this.x.error_len();
    const message = new TextDecoder().decode(new Uint8Array(this.x.memory.buffer, ptr, len));
    throw new RasterError(`${what} failed (${code}): ${message}`);
  }

  /** Copies `bytes` into wasm memory, runs `call(ptr, len)`, frees the copy. */
  private withBytes(bytes: Uint8Array, call: (ptr: number, len: number) => number): number {
    const len = Math.max(bytes.length, 1);
    const ptr = this.x.alloc(len);
    new Uint8Array(this.x.memory.buffer, ptr, bytes.length).set(bytes);
    try {
      return call(ptr, bytes.length);
    } finally {
      this.x.free(ptr, len);
    }
  }

  /** Allocates the frame. Must be called before rendering, and again to change size. */
  init(width: number, height: number): void {
    const code = this.x.init(width, height);
    if (code !== 0) this.fail("init", code);
    this.width = width;
    this.height = height;
  }

  /** Uploads one glyph outline: em units, y up. */
  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>): void {
    const code = this.withBytes(encodeVerbs(verbs), (ptr, len) => this.x.define_glyph(font, glyph, ptr, len));
    if (code !== 0) this.fail(`defineGlyph(${font}, ${glyph})`, code);
  }

  hasGlyph(font: number, glyph: number): boolean {
    return this.x.has_glyph(font, glyph) === 1;
  }

  /** Uploads an image as a QOI file. */
  loadImage(id: number, qoi: Uint8Array): void {
    const code = this.withBytes(qoi, (ptr, len) => this.x.load_image(id, ptr, len));
    if (code !== 0) this.fail(`loadImage(${id})`, code);
  }

  hasImage(id: number): boolean {
    return this.x.has_image(id) === 1;
  }

  /** The raster's WebAssembly memory. It grows to its high-water mark and stays there; what is freed
   *  inside it is used again. */
  get memoryBytes(): number {
    return this.x.memory.buffer.byteLength;
  }

  /** Executes a display list into the frame. */
  render(list: Uint8Array): void {
    const code = this.withBytes(list, (ptr, len) => this.x.render(ptr, len));
    if (code !== 0) this.fail("render", code);
  }

  private copy(ptr: number, len: number, what: string): Uint8Array {
    if (ptr === 0) this.fail(what, -1);
    return new Uint8Array(this.x.memory.buffer, ptr, len).slice();
  }

  /** The frame as straight-alpha RGBA8, dithered. */
  rgba8(): Uint8Array {
    return this.copy(this.x.rgba8(), this.width * this.height * 4, "rgba8");
  }

  /** The frame as BT.709 limited-range I420 (Y plane, then U, then V). */
  yuv420(): Uint8Array {
    return this.copy(this.x.yuv420(), (this.width * this.height * 3) / 2, "yuv420");
  }

  /** Nothing to free: the instance's memory goes with it. */
  dispose(): void {}

  /** The frame as a PNG file. */
  png(): Uint8Array {
    const len = this.x.png();
    if (len === 0) this.fail("png", -1);
    return this.copy(this.x.png_ptr(), len, "png");
  }
}
