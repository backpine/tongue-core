import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BackendUnavailable, InvalidRequest, rendererLayer, type VideoOptions } from "@tongue-core/sdk";
import { Effect, Option, Schema } from "effect";
import { Flag } from "effect/cli";

// Public releases without the separate package keep their existing default.
// An installed native package must qualify, even if its binaries are damaged.
function defaultRenderer(): "auto" | "ffmpeg" {
  const native = Schema.Struct({ dependencies: Schema.Struct({ "@tongue-core/renderer": Schema.String }) });
  const pkg = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  if (Option.isSome(Schema.decodeUnknownOption(Schema.fromJsonString(native))(pkg)) ||
      process.env["TONGUE_RENDERER_CATALOG"] || process.env["TONGUE_RENDERER_SHA256"]) return "auto";
  try {
    const entry = Bun.resolveSync("@tongue-core/renderer/native", import.meta.dir);
    const built = ["cpu", "amd"].some(id => existsSync(join(dirname(entry), "../../renderer-" + id, "target/bin", id + ".sha256")));
    return entry.endsWith(".js") || built ? "auto" : "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}

export const rendererFlags = {
  renderer: Flag.Literals("renderer", ["auto", "amd", "cpu", "ffmpeg"]).pipe(
    Flag.withDefault(defaultRenderer()),
    Flag.withDescription("auto selects native AMD or software. Pin amd or cpu, or explicitly use the FFmpeg reference.")),
  device: Flag.String("device").pipe(Flag.withDescription("Require this AMD render node"), Flag.optional),
};

interface Flags {
  readonly renderer: "auto" | "amd" | "cpu" | "ffmpeg";
  readonly device: Option.Option<string>;
}

export const loadRenderer = (backend: string) => Effect.tryPromise({
  try: () => import("@tongue-core/renderer/native"),
  catch: cause => new BackendUnavailable({ backend, message: "Cannot load @tongue-core/renderer. " + String(cause) }),
});

export function withRenderer<A, E, R>(program: Effect.Effect<A, E, R>, flags: Flags, video?: VideoOptions, refresh = false) {
  return Effect.gen(function* () {
    const { renderer } = flags;
    const device = Option.getOrUndefined(flags.device);
    if (renderer === "ffmpeg") {
      if (device !== undefined) return yield* new InvalidRequest({ message: "--device requires a native AMD renderer" });
      return yield* program;
    }
    const plugin = yield* loadRenderer(renderer);
    const provider = yield* plugin.nativeRenderer({ renderer, device, video, refresh });
    return yield* program.pipe(Effect.provide(rendererLayer({
      provider, policy: { native: true, gpuVideo: renderer === "amd" || device !== undefined, device },
    })));
  });
}
