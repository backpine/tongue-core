// Presentation limits shared by automatic selection and strict AMD planning.
// VA advertises each axis separately. Bound the coded picture as well so a
// 4096-wide device never implies that a 4096-square movie is qualified.
import type { EncodeLimit } from "../video/protocol.ts";

export interface AMDOutputs {
  readonly h264: EncodeLimit;
  readonly hevc: EncodeLimit;
}

export function amdRate(fps: number) {
  return fps === 24 || fps === 25 || fps === 30 || fps === 50 || fps === 60;
}

export function amdSize(width: number, height: number) {
  return width > 0 && height > 0 && width <= 4096 && height <= 4096 &&
    width % 2 === 0 && height % 2 === 0 && width * height <= 4096 * 2160;
}

function codedWidth(width: number, hevc: boolean) {
  return hevc ? Math.max(192, Math.ceil(width / 64) * 64) : Math.ceil(width / 16) * 16;
}

export function supportsAMD(size: EncodeLimit, fps: number, hevc: boolean, outputs?: AMDOutputs) {
  const { width, height } = size;
  const limit = outputs?.[hevc ? "hevc" : "h264"];
  if (!amdRate(fps) || width < 128 || height < 128 || !amdSize(width, height)) return false;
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
