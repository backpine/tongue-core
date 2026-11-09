// Shared shapes for the import-time codecs (png.ts, jpeg.ts, qoi.ts, resize.ts, wav.ts).

/** 8-bit RGBA, straight (not premultiplied) alpha, rows top to bottom, no padding. */
export interface RgbaImage {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8Array;
}

/** Planar float audio in -1..1. Every channel has the same length. */
export interface PcmAudio {
  /** Source sample represented by channels[0][0], for a window decoded from segmented audio. */
  readonly offset?: number;
  readonly sampleRate: number;
  readonly channels: ReadonlyArray<Float32Array>;
}
