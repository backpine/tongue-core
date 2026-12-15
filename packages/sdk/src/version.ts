import { Effect, Predicate } from "effect";

// Project manifests and builds record the SDK version.

export const sdkVersion: Effect.Effect<string> = Effect.promise(async () => {
  const pkg: unknown = await Bun.file(new URL("../package.json", import.meta.url)).json();
  const version = Predicate.isObject(pkg) ? pkg["version"] : undefined;
  return typeof version === "string" ? version : "0.0.0";
});
