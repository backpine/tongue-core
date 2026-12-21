import { expect, test } from "bun:test";
import { workerReason } from "../src/video/run.ts";

test("a failed worker reports its innermost error, not Bun's source excerpt", () => {
  const log = [
    "797 |   const catcher = typeof options === \"function\" ? cause => new UnknownError(cause) : options.catch;",
    "error: An error occurred in Effect.tryPromise",
    "      at evaluate (effect.js:425:23)",
    "28 |     return new Error(operation + \" · \" + reason);",
    "error: Device initialization · Cannot enumerate CUDA devices",
    "      at failure (device.ts:28:12)",
    "",
    "Bun v1.5.0 (Windows x64)",
  ].join("\r\n");
  expect(workerReason(log)).toBe("Device initialization · Cannot enumerate CUDA devices");
  expect(workerReason("  segfault\n")).toBe("segfault");
});
