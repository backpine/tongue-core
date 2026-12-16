// A private local install set. Driver archives stay passive until selected.
import { cpSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Schema } from "effect";
import { BackendManifest, Catalog, compatible } from "../packages/renderer/src/install.ts";
import { digest } from "../packages/renderer/src/index.ts";
import { packAll } from "./release/pack.ts";
import { stageAll } from "./release/stage.ts";
import { must } from "./release/shell.ts";
import { ROOT, forHost, readJsonObject, strings, workspaces } from "./release/workspace.ts";

const pack = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const out = join(ROOT, "dist/native-" + process.platform + "-" + process.arch);
  const bundle = join(out, "bundle");
  yield* fs.remove(bundle, { recursive: true, force: true });
  const packages = yield* Effect.try(() => {
    const staged = stageAll(forHost(workspaces("native")), console.log, out);
    return packAll(staged, console.log, join(bundle, "tarballs"));
  });
  const overrides: Record<string, string> = {};
  const backends = [];
  for (const p of packages) {
    // Different local builds of the same version must have distinct cache keys.
    const sha256 = yield* digest(p.tarball);
    const file = basename(p.tarball, ".tgz") + "-" + sha256.slice(0, 20) + ".tgz";
    yield* fs.rename(p.tarball, join(bundle, "tarballs", file));
    if (p.staged.workspace.short.startsWith("renderer-")) {
      const meta = yield* Schema.decodeUnknownEffect(BackendManifest)(p.staged.manifest);
      const id = meta.tongue.backend;
      if (!compatible(meta, id)) return yield* Effect.fail(new Error("Incompatible backend " + p.name));
      const manifest = yield* digest(join(p.staged.dir, "target/bin", id + ".sha256"));
      backends.push({ ...meta, file, sha256, manifest });
    } else overrides[p.name] = "file:./tarballs/" + file;
  }
  const catalog = yield* Schema.decodeUnknownEffect(Catalog)({ format: 1, packages: backends });
  const path = join(bundle, "renderers.json");
  yield* fs.writeFileString(path, JSON.stringify(catalog, null, 2) + "\n");
  const dependencies = Object.fromEntries(packages.filter(p => ["cli", "film", "project"].includes(p.staged.workspace.short))
    .map(p => [p.name, overrides[p.name]]));
  const patches = strings(readJsonObject(join(ROOT, "package.json")), "patchedDependencies");
  for (const path of patches.values()) {
    yield* fs.makeDirectory(join(bundle, dirname(path)), { recursive: true });
    yield* fs.copyFile(join(ROOT, path), join(bundle, path));
  }
  const manifest = { name: "tongue-native-local", private: true, type: "module", dependencies, overrides,
    patchedDependencies: Object.fromEntries(patches),
    tongueRenderers: { sha256: yield* digest(path) } };
  yield* fs.writeFileString(join(bundle, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  yield* fs.copyFile(join(ROOT, "scripts/release/native.md"), join(bundle, "README.md"));

  // Install outside the monorepo so workspace resolution cannot hide missing packages.
  const tmp = yield* fs.makeTempDirectoryScoped();
  yield* fs.copy(bundle, tmp);
  yield* Effect.try(() => must(["bun", "install", "--ignore-scripts"], { cwd: tmp }));
  yield* fs.copyFile(join(tmp, "bun.lock"), join(bundle, "bun.lock"));
  const installed = join(out, "installed");
  yield* fs.remove(installed, { recursive: true, force: true });
  yield* Effect.try(() => cpSync(tmp, installed, { recursive: true, verbatimSymlinks: true }));
  yield* Console.log("Offline CLI at " + join(installed, "node_modules/.bin/tongue"));
});

await Effect.runPromise(pack.pipe(Effect.scoped, Effect.provide(BunServices.layer)));
