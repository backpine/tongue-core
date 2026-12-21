// Keep the released API 1 offsets stable. The native parity test checks every
// word against native/include/gpu.h, including vendor detail and buffer sizes.
export const gpu = {
  API: 1, DECODED: 0, SEEK: 1, REWIND: 2, HIT: 3, HOLD: 4, SKIP: 5, DETAIL: 6, EVENTS: 7,
  LIVE: 0, PEAK: 1, TOTAL: 2, IMPORTS: 3, WAITS: 4, ENCODED: 5, FRAMES: 6, READBACKS: 7,
  SURFACE_KIB: 8, VRAM_KIB: 9, GTT_KIB: 10, METRICS: 11,
  MAX_W: 0, MAX_H: 1, MIN_W: 2, MIN_H: 3,
  VP9_MIN_W: 4, VP9_MIN_H: 5, VP9_MAX_W: 6, VP9_MAX_H: 7, CAPS: 8, CAPS_VERSION: 2,
};

export function capabilities(values: Uint32Array) {
  if (values.length !== gpu.CAPS) throw new Error("Invalid GPU capability buffer");
  const encodeLimit = { width: values[gpu.MAX_W] ?? 0, height: values[gpu.MAX_H] ?? 0,
    minWidth: values[gpu.MIN_W] || 128, minHeight: values[gpu.MIN_H] || 128 };
  if (encodeLimit.width < encodeLimit.minWidth || encodeLimit.height < encodeLimit.minHeight)
    throw new Error("Invalid GPU encoder limits");
  const width = values[gpu.VP9_MAX_W], height = values[gpu.VP9_MAX_H];
  const vp9Limit = width && height ? { width, height,
    minWidth: values[gpu.VP9_MIN_W] || 1, minHeight: values[gpu.VP9_MIN_H] || 1 } : undefined;
  return { encodeLimit, vp9Limit };
}

export function deviceMetrics(stats: Uint32Array) {
  if (stats.length !== gpu.METRICS) throw new Error("Invalid GPU metrics buffer");
  return {
    retainedSurfaces: stats[gpu.LIVE] ?? -1, peakSurfaces: stats[gpu.PEAK] ?? -1, surfaces: stats[gpu.TOTAL] ?? -1,
    imports: stats[gpu.IMPORTS] ?? -1, waits: stats[gpu.WAITS] ?? -1, encoded: stats[gpu.ENCODED] ?? -1,
    decoded: stats[gpu.FRAMES] ?? -1, hostFrames: stats[gpu.READBACKS] ?? -1, peakSurfaceKiB: stats[gpu.SURFACE_KIB] ?? -1,
    peakVramKiB: stats[gpu.VRAM_KIB] ?? -1, peakGttKiB: stats[gpu.GTT_KIB] ?? -1,
  };
}

export function uploads(softwareVp9: boolean, frames: number, decoded?: number) {
  return {
    ...(softwareVp9 ? { cpuVp9Frames: frames } : {}),
    softwareVideoFrames: softwareVp9 ? decoded : 0,
    videoUploads: frames ? [{ reason: "vp9-below-decoder-minimum", frames }] : [],
  };
}
