// Apple output protocol 2 adds rate-controlled H.264 without changing the shared GPU ABI.
import { dlopen, FFIType } from "bun:ffi";

const { ptr, i32 } = FFIType;
export const appleEncoderSymbol = "apple_encoder_open_h264";
export function loadAppleEncoder(path: string) {
  return dlopen(path, {
    [appleEncoderSymbol]: { args: [ptr, ptr, i32, i32, i32, i32, i32], returns: ptr },
  }).symbols[appleEncoderSymbol];
}
