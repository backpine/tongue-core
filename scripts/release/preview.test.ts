import { expect, test } from "bun:test";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem } from "effect";
import { plan } from "./preview.ts";
import { publishManifest } from "./stage.ts";
import { ROOT, strings, workspaces } from "./workspace.ts";

test("each renderer and the CLI can patch independently", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const changes = yield* fs.makeTempDirectoryScoped();
    yield* fs.copyFile(join(ROOT, ".changeset/config.json"), join(changes, "config.json"));
    for (const name of ["@tongue-core/renderer-amd", "@tongue-core/renderer-cpu", "@tongue-core/cli"]) {
      yield* fs.writeFileString(join(changes, "one.md"), '---\n"' + name + '": patch\n---\n\nIndependent patch.\n');
      const { releases } = yield* plan(changes);
      expect(releases.map(r => r.name)).toEqual([name]);
      expect(releases[0]?.version).not.toBe(releases[0]?.previous);
    }
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer))), 30000);

test("public and private stages use independent versions and preserve dependency ranges", () => {
  const publicPackages = workspaces();
  const native = workspaces("native");
  expect(publicPackages.some(w => w.short.startsWith("renderer"))).toBe(false);
  expect(native.filter(w => w.short.startsWith("renderer"))).toHaveLength(3);
  for (const w of native) {
    const manifest = publishManifest(w);
    expect(manifest["version"]).toBe(w.version);
    expect(JSON.stringify(manifest)).not.toContain("workspace:");
    if (w.short === "cli") {
      const deps = strings(manifest, "dependencies");
      expect(deps.get("@tongue-core/renderer")).toMatch(/^\^/);
      expect(deps.has("@tongue-core/renderer-amd")).toBe(false);
      expect(deps.has("@tongue-core/renderer-cpu")).toBe(false);
    }
  }
});
