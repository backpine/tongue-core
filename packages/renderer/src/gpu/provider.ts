import { Effect } from "effect";
import { BackendUnavailable } from "@tongue-core/sdk";
import { installBackend } from "../install.ts";
import { backends } from "../backends/definitions.ts";
import { qualifiedProvider, type DeviceOptions } from "../backends/provider.ts";
import { gpuAccess } from "./access.ts";
import { nvidiaAccess } from "./nvidia.ts";

export type LinuxGPUOptions = DeviceOptions;

/** Resolve the whole profile before any film import. A pinned device is never substituted. */
const install = Effect.fn("LinuxGPU.install")(function* (backend: "amd" | "nvidia", options: LinuxGPUOptions) {
  const nvidia = backend === "nvidia";
  const { id: profile, vendor, host } = backends[backend];
  const unavailable = (message: string) => new BackendUnavailable({ backend: profile, message });
  if (process.platform + "-" + process.arch !== host)
    return yield* unavailable("Requires " + vendor + (nvidia ? " on Linux or Windows x86-64" : " Linux x86-64"));
  const access = yield* (nvidia ? nvidiaAccess(options.device) : gpuAccess(options.device));
  const { nodes } = access;
  if (!nodes.length) return yield* unavailable((nvidia ? "No NVIDIA PCI device available" : "No AMD render node available") + (options.device ? " at " + options.device : ""));
  const failures = nodes.filter(n => n.status !== "ready").map(n => n.message);
  if (failures.length === nodes.length) return yield* unavailable(failures.join("\n"));
  const installation = yield* installBackend(backend);
  for (const { device, status } of nodes) {
    if (status !== "ready") continue;
    const qualified = yield* Effect.result(qualifiedProvider(backend, device, installation, options, access));
    if (qualified._tag === "Success") return qualified.success;
    failures.push(device + " · " + qualified.failure.message);
  }
  return yield* unavailable(failures.join("\n"));
}, (effect, backend) => Effect.mapError(effect, e => new BackendUnavailable({ backend: backends[backend].id, message: e.message })));

export type AMDOptions = LinuxGPUOptions;
export const amdRenderer = (options: AMDOptions = {}) => install("amd", options);
export const nvidiaRenderer = (options: LinuxGPUOptions = {}) => install("nvidia", options);
