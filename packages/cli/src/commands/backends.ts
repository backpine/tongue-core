import { listBackends } from "@tongue/sdk";
import { Effect } from "effect";
import { Command } from "effect/cli";
import { report } from "../root.ts";

export const backends = Command.make("backends", {}, Effect.fn("backends")(function* () {
  const result = yield* listBackends();
  const mark = (available: boolean) => (available ? "✓" : "·");
  const text = [
    "Rasters (who draws):",
    ...result.rasters.map((r) => `  ${mark(r.available)} ${r.name.padEnd(20)} ${r.summary}`),
    "Encoders (who encodes):",
    ...result.encoders.map((e) => `  ${mark(e.available)} ${e.name.padEnd(20)} ${e.summary}`),
    `auto here: ${result.auto.raster} raster, ${result.auto.encoder ?? "no encoder"} encoder`,
  ].join("\n");
  yield* report(result, text);
})).pipe(
  Command.withDescription("List the rasters and encoders this machine can render with (each is tried for real)."),
);
