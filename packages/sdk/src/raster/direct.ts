import type { RasterBackend } from "@tongue-core/engine";

// The zero-copy path the render pipeline uses: a backend that draws a display list straight into
// a frame buffer the caller owns (I420 for an encoder, RGBA for stills), instead of returning a
// fresh array per frame.

/** The frame layouts a direct backend writes. */
export type PixelFormat = "yuv420p" | "rgba";

export interface DirectRasterBackend extends RasterBackend {
  /** Draws `list` and writes the frame into `out` (width·height·3/2 bytes for I420, ·4 for RGBA). */
  renderInto(list: Uint8Array, format: PixelFormat, out: Uint8Array): void;
}

export const rendersInto = (backend: RasterBackend): backend is DirectRasterBackend =>
  "renderInto" in backend && typeof backend.renderInto === "function";

/** Bytes in one frame of `format`. */
export const frameBytes = (width: number, height: number, format: PixelFormat): number =>
  format === "yuv420p" ? (width * height * 3) / 2 : width * height * 4;
