import { Effect, Predicate } from "effect";

// The Tongue version: this package's (every Tongue package shares one version). Builds record it.

export const sdkVersion: Effect.Effect<string> = Effect.promise(async () => {
  const pkg: unknown = await Bun.file(new URL("../package.json", import.meta.url)).json();
  const version = Predicate.isObject(pkg) ? pkg["version"] : undefined;
  return typeof version === "string" ? version : "0.0.0";
});
