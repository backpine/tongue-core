import { expect, test } from "bun:test";
import { appleManifest, applePackages } from "./apple-pack.ts";
import { strings, workspaces } from "./workspace.ts";

test("Mac publication is restricted to the provider, discovery host and CLI", () => {
  const all = workspaces();
  const scope = applePackages(all);
  expect(scope.map(w => w.short)).toEqual(["renderer-apple", "renderer", "cli"]);
  for (const member of scope) expect(() => applePackages(all.filter(w => w !== member))).toThrow();
  for (const w of scope.map(appleManifest)) {
    if (w.short === "renderer-apple") continue;
    expect(strings(w.manifest, "dependencies").get("@tongue-core/sdk")).toBe("^0.1.0-rc.15");
    const optional = strings(w.manifest, "optionalDependencies");
    expect(optional.has("@tongue-core/media-linux-x64")).toBe(false);
    if (w.short === "renderer") {
      expect(optional.get("tongue-linux-runtime")).toBe("npm:@tongue-core/renderer@0.1.0-rc.16");
      expect(optional.get("@tongue-core/renderer-apple")).toBeTruthy();
    } else expect(optional.get("@tongue-core/renderer")).toBeTruthy();
  }
});
