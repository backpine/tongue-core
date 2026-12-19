import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { canOpen } from "./access.ts";

// A CUDA ordinal can change across processes. Pin the PCI address and let
// the worker match it against the EGL device's CUDA ordinal before use.
export const nvidiaAddress = /^[0-9a-f]{4}:[0-9a-f]{2}:[0-9a-f]{2}\.[0-7]$/i;
export const nvidiaAccess = Effect.fn("NVIDIA.access")(function* (pin?: string) {
  const fs = yield* FileSystem.FileSystem;
  const root = "/proc/driver/nvidia/gpus";
  const entries = yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => []));
  const nodes = [];
  for (const device of entries.filter(name => nvidiaAddress.test(name)).sort()) {
    if (pin !== undefined && device.toLowerCase() !== pin.toLowerCase()) continue;
    const info = yield* fs.readFileString(join(root, device, "information")).pipe(Effect.orElseSucceed(() => ""));
    const minor = /^Device Minor:\s*(\d+)$/m.exec(info)?.[1];
    if (minor === undefined) {
      nodes.push({ device, status: "blocked", message: "Missing NVIDIA device identity for " + device });
      continue;
    }
    const path = "/dev/nvidia" + minor;
    const ready = (yield* canOpen(path)) && (yield* canOpen("/dev/nvidiactl"));
    nodes.push({ device, status: ready ? "ready" : "blocked",
      message: ready ? "Read/write access to " + path : "Check NVIDIA driver access for " + device });
  }
  return { name: "NVIDIA", nodes };
});
