import { Predicate } from "effect";

// Read the CLI's own package version.

export async function cliVersion(): Promise<string> {
  const pkg: unknown = await Bun.file(new URL("../package.json", import.meta.url)).json();
  const version = Predicate.isObject(pkg) ? pkg["version"] : undefined;
  return typeof version === "string" ? version : "0.0.0";
}
