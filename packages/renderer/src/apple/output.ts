// Conservative SDR limits. The encoder owns internal padding and must signal the visible crop.
import { frameSize, supportedRate } from "../gpu/output.ts";
import type { EncodeLimit } from "../video/protocol.ts";
export function supportsApple({ width, height }: EncodeLimit, fps: number, limit?: EncodeLimit) {
  return supportedRate(fps) && frameSize(width, height) && width >= 128 && height >= 128 &&
    width <= (limit?.width ?? 4096) && height <= (limit?.height ?? 4096) &&
    Math.ceil(width / 16) * Math.ceil(height / 16) <= 256 * 135;
}
