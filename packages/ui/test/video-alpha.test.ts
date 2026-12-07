import { expect, test } from "bun:test";
import { YUV_HEADER } from "@tongue-core/engine";
import { unpackAlphaProxy } from "../src/player/video.ts";

test("software and hardware proxy layouts recover the same color and fractional alpha", () => {
  const y = [32, 64, 96, 128, 32, 64, 96, 128];
  const mask = [16, 71, 126, 235, 16, 71, 126, 235];
  // U and V belonging to the mask have arbitrary values. They must never leak into the color.
  const planar = unpackAlphaProxy("I420", 4, 2, Uint8Array.from([...y, ...mask, 32, 96, 128, 128, 64, 160, 128, 128]));
  const nv12 = unpackAlphaProxy("NV12", 4, 2, Uint8Array.from([...y, ...mask, 32, 64, 96, 160, 128, 128, 128, 128]));
  expect(nv12).toEqual(planar);
  expect(planar.width).toBe(4);
  expect(planar.height).toBe(2);
  expect([...planar.image.subarray(YUV_HEADER)]).toEqual([...y, 32, 96, 64, 160, 0, 64, 128, 255, 0, 64, 128, 255]);
});
