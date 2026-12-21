import type { PathVerb } from "../text/font-types.ts";

// The seam between the engine and whatever turns display lists into pixels. The embedded
// WebAssembly raster (raster.ts) is the reference; the SDK adds native and GPU ones.

export interface DrawingBackend {
  /** "wasm", "native", "gpu"… */
  readonly name: string;
  /** Allocates the frame. Called before the first render and again to change size. */
  init(width: number, height: number): void;
  hasGlyph(font: number, glyph: number): boolean;
  /** One glyph outline in em units, y up. */
  defineGlyph(font: number, glyph: number, verbs: ReadonlyArray<PathVerb>): void;
  hasImage(id: number): boolean;
  /** Device rasters can bind a compressed source to an image slot without a host pixel buffer. */
  bindVideo?(id: number, request: import("../media/video.ts").VideoFrameRequest): void;
  /** An image as a QOI file or a YUV frame (encodeYuvImage); loading an id again replaces it. */
  loadImage(id: number, image: Uint8Array): void;
  /** Executes a display list into the frame. */
  render(list: Uint8Array): void;
  /** Frees native or GPU resources. A no-op for wasm. */
  dispose(): void;
}

export interface RasterBackend extends DrawingBackend {
  /** Straight-alpha RGBA8. CPU backends match the wasm raster byte for byte. */
  rgba8(): Uint8Array;
  /** BT.709 limited-range I420: the Y plane, then U, then V. */
  yuv420(): Uint8Array;
}

export type RasterFactory = () => Promise<RasterBackend>;
