import { expect, test } from "bun:test";
import { missingDevice } from "./devices.ts";
import { nativeOf } from "./workspace.ts";

test("architecture and GPU availability are separate constraints", () => {
  const nvidia = nativeOf({ native: { inputs: ["src"], device: "nvidia" } });
  expect(missingDevice(nvidia, new Set(["amd"]))).toBe(true);
  expect(missingDevice(nvidia, new Set(["nvidia", "amd"]))).toBe(false);
  expect(missingDevice({ inputs: ["cpu"] }, new Set())).toBe(false);
  expect(() => nativeOf({ native: { inputs: ["src"], device: "typo" } })).toThrow("device");
});
