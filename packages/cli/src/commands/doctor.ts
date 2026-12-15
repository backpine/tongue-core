import { Renderer } from "@tongue-core/sdk";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { loadRenderer, rendererFlags, withRenderer } from "../renderer.ts";
import { report } from "../root.ts";

export const doctor = Command.make("doctor", rendererFlags, Effect.fn("doctor")(function* ({ renderer }) {
  const provider = yield* Renderer;
  const backends = yield* provider.backends();
  const { id, protocol, device, native, fallbackReason } = provider;
  const access = native ? yield* (yield* loadRenderer(renderer)).gpuAccess() : undefined;
  yield* report({ access, qualification: provider.qualification, requested: renderer, provider: id, protocol, device, native, fallbackReason, backends }, [
    id + (device ? " · " + device : ""),
    backends.auto.raster + " raster · " + backends.auto.encoder,
    ...backends.rasters.filter(r => r.available).map(r => r.summary),
    ...(access ? [access.name + " · " + (access.nodes.map(n => n.device + " " + n.status).join(", ") || "no AMD nodes")] : []),
    ...(fallbackReason ? ["Software selected because " + fallbackReason] : []),
  ].join("\n"));
}, (program, flags) => withRenderer(program, flags, undefined, true))).pipe(Command.withDescription("Probe the installed render pipeline and show the selected backend."));
