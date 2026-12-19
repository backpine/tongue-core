import { Effect, Option } from "effect";
import { Command, Flag } from "effect/cli";
import { loadRenderer, rendererFlags } from "../renderer.ts";
import { report } from "../root.ts";

const install = Command.make("install", {
  renderer: Flag.Literals("renderer", ["auto", "apple", "amd", "nvidia", "cpu"]).pipe(Flag.withDefault("auto")),
  device: rendererFlags.device,
}, Effect.fn("renderer.install")(function* ({ renderer, device }) {
  const plugin = yield* loadRenderer(renderer);
  const provider = yield* plugin.nativeRenderer({ renderer, device: Option.getOrUndefined(device), refresh: true });
  const { backendPackage, id, qualification, fallbackReason } = provider;
  yield* report({ requested: renderer, provider: id, device: provider.device, backendPackage, qualification, fallbackReason }, [
    id + (provider.device ? " · " + provider.device : ""),
    ...(backendPackage ? [backendPackage.name + "@" + backendPackage.version + " · " + backendPackage.source, backendPackage.directory] : []),
    ...(fallbackReason ? ["Software selected because " + fallbackReason] : []),
  ].join("\n"));
})).pipe(Command.withDescription("Install and qualify the newest compatible native backend in this bundle."));

export const renderer = Command.make("renderer").pipe(
  Command.withDescription("Manage local Tongue renderers."),
  Command.withSubcommands([install]),
);
