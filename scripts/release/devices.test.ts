import { expect, test } from "bun:test";
import { availableDevices, missingDevice, type DeviceProbe } from "./devices.ts";
import { nativeOf } from "./workspace.ts";
import { missingExports } from "./gpu.ts";

const probe = (overrides: Partial<DeviceProbe>): DeviceProbe => ({
  platform: "linux",
  arch: "x64",
  list: () => [],
  read: () => null,
  exists: () => false,
  systemRoot: "C:\\Windows",
  ...overrides,
});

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

test("availableDevices detects NVIDIA on win32 from System32 driver files without hardware", () => {
  expect([...availableDevices(probe({ platform: "win32" }))]).toEqual([]);
  expect([...availableDevices(probe({
    platform: "win32",
    exists: p => p === "C:\\Windows\\System32\\nvidia-smi.exe",
  }))]).toEqual(["nvidia"]);
  expect([...availableDevices(probe({
    platform: "win32",
    exists: p => p === "C:\\Windows\\System32\\nvcuda.dll",
  }))]).toEqual(["nvidia"]);
  expect([...availableDevices(probe({
    platform: "win32",
    systemRoot: "D:\\Win",
    exists: p => p === "D:\\Win\\System32\\nvcuda.dll",
  }))]).toEqual(["nvidia"]);
  expect([...availableDevices(probe({ platform: "darwin", arch: "arm64" }))]).toEqual(["apple"]);
  expect([...availableDevices(probe({ platform: "darwin", arch: "x64" }))]).toEqual([]);
  expect([...availableDevices(probe({
    platform: "linux",
    list: d => d === "/sys/class/drm" ? ["renderD128"] : d === "/dev" ? ["nvidia0"] : [],
    read: p => p === "/sys/class/drm/renderD128/device/vendor" ? "0x1002\n" : null,
  }))].sort()).toEqual(["amd", "nvidia"]);
});
