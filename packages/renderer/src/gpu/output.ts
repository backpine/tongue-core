// Presentation limits shared by automatic selection and strict AMD planning.
// VA advertises each axis separately. Bound the coded picture as well so a
// 4096-wide device never implies that a 4096-square movie is qualified.
import type { EncodeLimit } from "../video/protocol.ts";

export interface EncodeLimits {
  readonly h264: EncodeLimit;
  readonly hevc?: EncodeLimit;
  readonly vp9?: EncodeLimit;
}

// NVENC can report odd minima even though 4:2:0 output must be even.
export function minimumSize(limit?: EncodeLimit) {
  const even = (value = 128) => Math.max(128, 2 * Math.ceil(value / 2));
  return { width: even(limit?.minWidth), height: even(limit?.minHeight) };
}

export function supportedRate(fps: number) {
  return fps === 24 || fps === 25 || fps === 30 || fps === 50 || fps === 60;
}

export function frameSize(width: number, height: number) {
  return width > 0 && height > 0 && width <= 4096 && height <= 4096 &&
    width % 2 === 0 && height % 2 === 0 && width * height <= 4096 * 2160;
}

function codedWidth(width: number, hevc: boolean) {
  return hevc ? Math.max(192, Math.ceil(width / 64) * 64) : Math.ceil(width / 16) * 16;
}

export function supportsAMD(size: EncodeLimit, fps: number, hevc: boolean, outputs?: EncodeLimits) {
  const { width, height } = size;
  const limit = outputs?.[hevc ? "hevc" : "h264"];
  if (!supportedRate(fps) || width < 128 || height < 128 || !frameSize(width, height)) return false;
  const columns = codedWidth(width, hevc);
  const codedHeight = Math.ceil(height / 16) * 16;
  return columns * codedHeight <= (hevc ? 8912896 : 4096 * 2160) &&
    (!limit || (columns <= limit.width && codedHeight <= limit.height));
}

export function surfaceBudget(width: number, height: number, inputPixels: number, hevc: boolean) {
  // Seven NV12 encoder surfaces, up to 16 reference/cache surfaces for
  // each of the two largest inputs. Keep the existing floor for small jobs.
  const output = codedWidth(width, hevc) * Math.ceil(height / 16) * 16;
  const bytes = (7 * output + 16 * inputPixels) * 1.5;
  return Math.max(256, Math.ceil(bytes / 1048576) + 32);
}
