import { existsSync, readdirSync, readFileSync } from "node:fs";
import { posix, win32 } from "node:path";
import type { Native } from "./workspace.ts";

type Device = NonNullable<Native["device"]>;

export interface DeviceProbe {
  readonly platform: string;
  readonly arch: string;
  readonly list: (dir: string) => ReadonlyArray<string>;
  readonly read: (path: string) => string | null;
  readonly exists: (path: string) => boolean;
  readonly systemRoot: string;
}

function list(dir: string): ReadonlyArray<string> {
  try { return readdirSync(dir); } catch { return []; }
}

function read(path: string): string | null {
  try { return readFileSync(path, "utf8"); } catch { return null; }
}

const hostProbe = (): DeviceProbe => ({
  platform: process.platform,
  arch: process.arch,
  list,
  read,
  exists: existsSync,
  systemRoot: process.env["SystemRoot"] ?? "C:\\Windows",
});

// Inventory only. Missing permissions or broken drivers on a present device
// must still fail qualification. Building and packing depend on the host alone.
export function availableDevices(probe: DeviceProbe = hostProbe()): ReadonlySet<Device> {
  const devices = new Set<Device>();
  if (probe.platform === "darwin" && probe.arch === "arm64") devices.add("apple");
  if (probe.platform === "linux") {
    const drm = "/sys/class/drm";
    for (const node of probe.list(drm).filter(n => /^renderD\d+$/.test(n))) {
      if (probe.read(posix.join(drm, node, "device/vendor"))?.trim() === "0x1002") devices.add("amd");
    }
    if (probe.list("/proc/driver/nvidia/gpus").length || probe.list("/dev").some(n => /^nvidia\d+$/.test(n))) devices.add("nvidia");
  }
  if (probe.platform === "win32") {
    const system32 = win32.join(probe.systemRoot, "System32");
    if (probe.exists(win32.join(system32, "nvidia-smi.exe")) || probe.exists(win32.join(system32, "nvcuda.dll"))) devices.add("nvidia");
  }
  return devices;
}

export function missingDevice(native: Native | null, devices: ReadonlySet<Device>) {
  return native?.device !== undefined && !devices.has(native.device);
}
