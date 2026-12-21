import { expect, test } from "bun:test";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem } from "effect";
import { proposeVersions } from "./versions.ts";
import { distTag, parseVersion } from "./semver.ts";
import { publishManifest, versionsOf } from "./stage.ts";
import { ROOT, strings, workspaces } from "./workspace.ts";

test("RCs stay on next and stable releases go to latest", () => {
  for (const candidate of ["0.1.0-rc.14", "0.1.0-rc.15", "0.1.0-rc.16"])
    expect(distTag(parseVersion(candidate))).toBe("next");
  expect(distTag(parseVersion("0.1.0"))).toBe("latest");
});

test("each renderer and the CLI can patch independently", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const changes = yield* fs.makeTempDirectoryScoped();
    yield* fs.copyFile(join(ROOT, ".changeset/config.json"), join(changes, "config.json"));
    expect((yield* proposeVersions(changes)).releases).toEqual([]);
    for (const name of ["@tongue-core/renderer", "@tongue-core/renderer-apple", "@tongue-core/renderer-amd", "@tongue-core/renderer-cpu", "@tongue-core/renderer-nvidia", "@tongue-core/renderer-nvidia-win32-x64", "@tongue-core/media-win32-x64", "@tongue-core/cli"]) {
      yield* fs.writeFileString(join(changes, "one.md"), '---\n"' + name + '": patch\n---\n\nIndependent patch.\n');
      const { proposed, releases } = yield* proposeVersions(changes);
      expect(proposed.some(w => w.manifest["private"] === true)).toBe(false);
      expect(releases.map(r => r.name)).toEqual([name]);
      expect(releases[0]?.version).not.toBe(releases[0]?.previous);
    }
  }).pipe(Effect.scoped, Effect.provide(BunServices.layer))), 30000);

test("npm and offline builds include all public renderers and preserve independent versions", () => {
  for (const packages of [workspaces(), workspaces("native")]) {
    const renderers = packages.filter(w => w.short.startsWith("renderer"));
    expect(renderers.map(w => w.short).sort()).toEqual(["renderer", "renderer-amd", "renderer-apple", "renderer-cpu", "renderer-nvidia", "renderer-nvidia-win32-x64"]);
    for (const w of packages) {
      const manifest = publishManifest(w);
      expect(manifest["version"]).toBe(w.version);
      expect(JSON.stringify(manifest)).not.toContain("workspace:");
      if (w.short.startsWith("renderer")) {
        expect(manifest["private"]).not.toBe(true);
        expect(manifest["publishConfig"]).toEqual({ access: "public" });
      }
    }
  }
});

test("only the offline CLI requires the native host", () => {
  for (const native of [false, true]) {
    const packages = workspaces(native ? "native" : "public");
    const host = packages.find(w => w.short === "renderer");
    if (!host) throw new Error("Missing native host");
    const runtime = publishManifest(host);
    expect(runtime["tongueCatalog"] === true).toBe(native);
    for (const name of ["@tongue-core/renderer-amd", "@tongue-core/renderer-apple", "@tongue-core/renderer-cpu", "@tongue-core/renderer-nvidia", "@tongue-core/renderer-nvidia-win32-x64"])
      expect(strings(runtime, "optionalDependencies").has(name)).toBe(!native);
    const cli = packages.find(w => w.short === "cli");
    if (!cli) throw new Error("Missing CLI");
    const manifest = publishManifest(cli);
    const deps = strings(manifest, "dependencies");
    expect(strings(manifest, "optionalDependencies").has("@tongue-core/renderer")).toBe(!native);
    expect(manifest["private"] === true).toBe(native);
    if (native) expect(deps.get("@tongue-core/renderer")).toMatch(/^\^/);
    else expect(deps.has("@tongue-core/renderer")).toBe(false);
    expect(deps.has("@tongue-core/renderer-amd")).toBe(false);
    expect(deps.has("@tongue-core/renderer-cpu")).toBe(false);
  }
});

test("published ranges: code dependencies pin the version in the repo, platform binaries keep theirs", () => {
  const all = workspaces();
  const versions = versionsOf(all);
  const version = (name: string) => versions.get(name) ?? "missing";
  const renderer = all.find(w => w.short === "renderer");
  const cli = all.find(w => w.short === "cli");
  if (!renderer || !cli) throw new Error("Missing renderer or CLI");
  const host = publishManifest(renderer, versions);
  expect(strings(host, "dependencies").get("@tongue-core/sdk")).toBe("^" + version("@tongue-core/sdk"));
  expect(strings(host, "optionalDependencies").get("@tongue-core/renderer-apple")).toBe("^0.1.0");
  for (const name of ["@tongue-core/renderer-nvidia-win32-x64", "@tongue-core/media-win32-x64"]) {
    const range = strings(host, "optionalDependencies").get(name);
    expect(range).toMatch(/^\^\d+\.\d+\.\d+$/);
    expect(Bun.semver.satisfies(version(name), range ?? "")).toBe(true);
  }
  expect(strings(publishManifest(cli, versions), "optionalDependencies").get("@tongue-core/renderer")).toBe("^" + version("@tongue-core/renderer"));
  for (const w of all.filter(w => w.native)) {
    const manifest = publishManifest(w, versions);
    expect(manifest["native"]).toBeUndefined();
    expect(manifest["devDependencies"]).toBeUndefined();
    expect(manifest["scripts"]).toBeUndefined();
  }
});
