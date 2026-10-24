import { Predicate } from "effect";

// The CLI's version: its package.json's (every Tongue package shares one version).

export async function cliVersion(): Promise<string> {
  const pkg: unknown = await Bun.file(new URL("../package.json", import.meta.url)).json();
  const version = Predicate.isObject(pkg) ? pkg["version"] : undefined;
  return typeof version === "string" ? version : "0.0.0";
}
