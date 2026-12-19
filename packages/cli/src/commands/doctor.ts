import { Renderer } from "@tongue-core/sdk";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { loadRenderer, rendererFlags, withRenderer } from "../renderer.ts";
import { report } from "../root.ts";

export const doctor = Command.make("doctor", rendererFlags, Effect.fn("doctor")(function* ({ renderer }) {
  const provider = yield* Renderer;
  const backends = yield* provider.backends();
  const { backendPackage, id, protocol, device, native, fallbackReason } = provider;
  const plugin = native && process.platform === "linux" ? yield* loadRenderer(renderer) : undefined;
  const access = plugin ? yield* (id === "nvidia-linux-sdr" ? plugin.nvidiaAccess() : plugin.gpuAccess()) : undefined;
  yield* report({ access, backendPackage, qualification: provider.qualification, requested: renderer, provider: id, protocol, device, native, fallbackReason, backends }, [
    id + (device ? " · " + device : ""),
    ...(backendPackage ? [backendPackage.name + "@" + backendPackage.version + " · API " + backendPackage.api + " · " + backendPackage.source] : []),
    backends.auto.raster + " raster · " + backends.auto.encoder,
    ...backends.rasters.filter(r => r.available).map(r => r.summary),
    ...(access ? [access.name + " · " + (access.nodes.map(n => n.device + " " + n.status).join(", ") || "no AMD nodes")] : []),
    ...(fallbackReason ? ["Software selected because " + fallbackReason] : []),
  ].join("\n"));
}, (program, flags) => withRenderer(program, flags, undefined, true))).pipe(Command.withDescription("Probe the installed render pipeline and show the selected backend."));
