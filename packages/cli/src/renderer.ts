import { existsSync, readFileSync } from "node:fs";
import { release } from "node:os";
import { dirname, join } from "node:path";
import { BackendUnavailable, InvalidRequest, rendererLayer, type VideoOptions } from "@tongue-core/sdk";
import { Effect, Option, Schema } from "effect";
import { Flag } from "effect/cli";

// Keep the CLI usable without installing or importing any native runtime.
export const nativeNames = Schema.Literals(["apple", "amd", "nvidia", "cpu"]).literals;
type NativeName = typeof nativeNames[number];

// Public releases without the separate package keep their existing default.
// An installed native package must qualify, even if its binaries are damaged.
function defaultRenderer(platform: NodeJS.Platform): "auto" | "ffmpeg" {
  const native = Schema.Struct({ dependencies: Schema.Struct({ "@tongue-core/renderer": Schema.String }) });
  const pkg = readFileSync(new URL("../package.json", import.meta.url), "utf8");
  if (Option.isSome(Schema.decodeUnknownOption(Schema.fromJsonString(native))(pkg)) ||
      process.env["TONGUE_RENDERER_CATALOG"] || process.env["TONGUE_RENDERER_SHA256"]) return "auto";
  if (!(platform === "darwin" && process.arch === "arm64" && parseInt(release(), 10) >= 23 || platform === "linux" && process.arch === "x64")) return "ffmpeg";
  try {
    const entry = Bun.resolveSync("@tongue-core/renderer/native", import.meta.dir);
    const built = nativeNames.some(id => existsSync(join(dirname(entry), "../../renderer-" + id, "target/bin", id + ".sha256")));
    return entry.endsWith(".js") || built ? "auto" : "ffmpeg";
  } catch {
    return "ffmpeg";
  }
}

export const rendererFlags = {
  renderer: Flag.Literals("renderer", ["auto", ...nativeNames, "ffmpeg"]).pipe(
    Flag.optional,
    Flag.withDescription("auto qualifies Metal on Apple silicon, NVIDIA on Windows, and AMD, then NVIDIA, then software on Linux. Pin apple, amd, nvidia or cpu, or explicitly use the FFmpeg reference.")),
  device: Flag.String("device").pipe(Flag.withDescription("Require this Metal identifier, AMD render node or NVIDIA PCI address"), Flag.optional),
};

interface Flags {
  readonly renderer: Option.Option<"auto" | NativeName | "ffmpeg">;
  readonly device: Option.Option<string>;
}

/** Explicit --renderer wins; otherwise --device or --hardware-decode asks for native auto, else the host default.
 *  On Windows an NVENC pin also asks for native auto, which selects NVIDIA: the native package works
 *  with older drivers than FFmpeg's own NVENC, which needs the newest API. */
export function resolveRenderer(flags: Flags, video?: VideoOptions, platform: NodeJS.Platform = process.platform): "auto" | NativeName | "ffmpeg" {
  const explicit = Option.getOrUndefined(flags.renderer);
  if (explicit !== undefined) return explicit;
  if (Option.isSome(flags.device) || video?.hardwareDecode) return "auto";
  if (platform === "win32" && video?.encoder?.startsWith("nvenc-")) return "auto";
  return defaultRenderer(platform);
}

export const loadRenderer = (backend: string) => Effect.tryPromise({
  try: () => import("@tongue-core/renderer/native"),
  catch: cause => new BackendUnavailable({ backend, message: "Cannot load @tongue-core/renderer. " + String(cause) }),
});

export function withRenderer<A, E, R>(program: Effect.Effect<A, E, R>, flags: Flags, video?: VideoOptions, refresh = false) {
  return Effect.gen(function* () {
    const renderer = resolveRenderer(flags, video);
    const device = Option.getOrUndefined(flags.device);
    if (renderer === "ffmpeg") {
      if (video?.hardwareDecode) return yield* new InvalidRequest({ message: "--hardware-decode requires a native GPU renderer" });
      if (device !== undefined) return yield* new InvalidRequest({ message: "--device requires a native GPU renderer" });
      return yield* program;
    }
    const plugin = yield* loadRenderer(renderer);
    // macOS has no native CPU package. Explicit software settings use the
    // standalone path before import. A GPU pin is always strict.
    if (process.platform === "darwin" && renderer === "auto" && device === undefined &&
        plugin.requiredBackend(video ?? {}) === "cpu") return yield* program;
    const provider = yield* plugin.nativeRenderer({ renderer, device, video, refresh });
    return yield* program.pipe(Effect.provide(rendererLayer({
      provider, policy: { native: true, gpuVideo: (renderer !== "auto" && renderer !== "cpu") || device !== undefined, device },
    })));
  });
}
