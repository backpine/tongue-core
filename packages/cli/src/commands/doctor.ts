import { Renderer } from "@tongue-core/sdk";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { rendererFlags, withRenderer } from "../renderer.ts";
import { report } from "../root.ts";

export const doctor = Command.make("doctor", rendererFlags, Effect.fn("doctor")(function* ({ renderer }) {
  const provider = yield* Renderer;
  const backends = yield* provider.backends();
  const { id, protocol, device, native, fallbackReason } = provider;
  yield* report({ requested: renderer, provider: id, protocol, device, native, fallbackReason, backends }, [
    id + (device ? " · " + device : ""),
    backends.auto.raster + " raster · " + backends.auto.encoder,
    ...backends.rasters.filter(r => r.available).map(r => r.summary),
    ...(fallbackReason ? ["Software selected because " + fallbackReason] : []),
  ].join("\n"));
}, withRenderer)).pipe(Command.withDescription("Probe the installed render pipeline and show the selected backend."));
