// All binaries must consume the same display-list grammar, including invalid operands.
import { expect, test } from "bun:test";
import { Raster } from "../../engine/src/raster/raster.ts";
import { GpuRaster } from "../../sdk/src/raster/gpu.ts";
import { NativeRaster } from "../../sdk/src/raster/native.ts";

function list(instructions: number[]) {
  return new Uint8Array(Uint32Array.from([0x4c444c52, 2, 128, 128, 0, 0, 0, 0, ...instructions, 0]).buffer);
}
const one = 0x3f800000;
const path = (rule: number) => [5, rule, 0, one, 0, 0, one, 0];
const layer = (mode: number) => [10, 0, 0, one, one, one, one, one, 0, one, one, 0, 0, 11, mode,
  one, 0, 0, 0, one, 0, 0, 0, one];

for (const backend of [Raster, NativeRaster, GpuRaster]) {
  test(backend.name + " validates the entire instruction stream", async () => {
    const raster = await backend.create();
    try {
      raster.init(128, 128);
      raster.render(list([...path(0), ...path(1), ...layer(1)]));
      expect(() => raster.render(list(path(2)))).toThrow(/fill rule/);
      expect(() => raster.render(list(layer(2)))).toThrow(/POP_LAYER/);
      expect(() => raster.render(list([0]))).toThrow(/after END/);
      raster.render(list([]));
    } finally { raster.dispose(); }
  });
}
