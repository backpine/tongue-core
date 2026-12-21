import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { Native } from "./workspace.ts";

type Device = NonNullable<Native["device"]>;

function list(dir: string) {
  try { return readdirSync(dir); } catch { return []; }
}

// Inventory only. Missing permissions or broken drivers on a present device
// must still fail qualification. Building and packing depend on the host alone.
export function availableDevices(): ReadonlySet<Device> {
  const devices = new Set<Device>();
  if (process.platform === "darwin" && process.arch === "arm64") devices.add("apple");
  if (process.platform === "linux") {
    const drm = "/sys/class/drm";
    for (const node of list(drm).filter(n => /^renderD\d+$/.test(n))) {
      try {
        if (readFileSync(join(drm, node, "device/vendor"), "utf8").trim() === "0x1002") devices.add("amd");
      } catch { /* Device disappeared. */ }
    }
    if (list("/proc/driver/nvidia/gpus").length || list("/dev").some(n => /^nvidia\d+$/.test(n))) devices.add("nvidia");
  }
  return devices;
}

export function missingDevice(native: Native | null, devices: ReadonlySet<Device>) {
  return native?.device !== undefined && !devices.has(native.device);
}
