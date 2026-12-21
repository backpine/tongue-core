import { expect, test } from "bun:test";
import { missingDevice } from "./devices.ts";
import { nativeOf } from "./workspace.ts";
import { missingExports } from "./gpu.ts";

test("native builds require exact GPU exports on ELF and Mach-O", () => {
  const names = ["gpu_open", "gpu_close"];
  expect(missingExports(names, "000100 T gpu_open\n0002 T gpu_close_old", false)).toEqual(["gpu_close"]);
  expect(missingExports(names, "_gpu_close\n_gpu_open", true)).toEqual([]);
  expect(missingExports(names, "_gpu_close\n_gpu_open", false)).toEqual(names);
});

test("architecture and GPU availability are separate constraints", () => {
  const nvidia = nativeOf({ native: { inputs: ["src"], device: "nvidia" } });
  expect(missingDevice(nvidia, new Set(["amd"]))).toBe(true);
  expect(missingDevice(nvidia, new Set(["nvidia", "amd"]))).toBe(false);
  expect(missingDevice({ inputs: ["cpu"] }, new Set())).toBe(false);
  expect(() => nativeOf({ native: { inputs: ["src"], device: "typo" } })).toThrow("device");
});
