import { Renderer } from "@tongue-core/sdk";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { rendererFlags, resolveRenderer, withRenderer } from "../renderer.ts";
import { report } from "../root.ts";

export const doctor = Command.make("doctor", rendererFlags, Effect.fn("doctor")(function* (flags) {
  const renderer = resolveRenderer(flags);
  const provider = yield* Renderer;
  const backends = yield* provider.backends();
  const { backendPackage, id, protocol, device, native, fallbackReason } = provider;
  const access = provider.access;
  yield* report({ access, backendPackage, qualification: provider.qualification, requested: renderer, provider: id, protocol, device, native, fallbackReason, backends }, [
    id + (device ? " · " + device : ""),
    ...(backendPackage ? [backendPackage.name + "@" + backendPackage.version + " · API " + backendPackage.api + " · " + backendPackage.source] : []),
    backends.auto.raster + " raster · " + backends.auto.encoder,
    ...backends.rasters.filter(r => r.available).map(r => r.summary),
    ...(access ? [access.name + " · " + (access.nodes.map(n => n.device + " " + n.status).join(", ") || "no devices")] : []),
    ...(fallbackReason ? ["Software selected because " + fallbackReason] : []),
  ].join("\n"));
}, (program, flags) => withRenderer(program, flags, undefined, true))).pipe(Command.withDescription("Probe the installed render pipeline and show the selected backend."));
