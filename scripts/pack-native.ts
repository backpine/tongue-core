// A private local install set. The ordinary release and publish commands never include this renderer.
import { basename, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem } from "effect";
import { packAll } from "./release/pack.ts";
import { stageAll } from "./release/stage.ts";
import { releaseVersion, ROOT, workspaces } from "./release/workspace.ts";

const pack = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const out = join(ROOT, "dist/native-linux-x64");
  const bundle = join(out, "bundle");
  const packages = yield* Effect.try(() => {
    const version = releaseVersion();
    const staged = stageAll(workspaces("native"), version, console.log, out);
    return packAll(staged, version, console.log, join(bundle, "tarballs"));
  });
  // Bun can reuse a local tarball across clean installs when its path is
  // unchanged. Private rebuilds intentionally keep the release version.
  const entries = yield* Effect.forEach(packages, p => Effect.gen(function* () {
    const bytes = yield* fs.readFile(p.tarball);
    const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex").slice(0, 20);
    const file = basename(p.tarball, ".tgz") + "-" + hash + ".tgz";
    yield* fs.rename(p.tarball, join(bundle, "tarballs", file));
    return { name: p.name, spec: "file:./tarballs/" + file };
  }));
  const overrides = Object.fromEntries(entries.map(e => [e.name, e.spec]));
  const dependencies = Object.fromEntries(packages.filter(p => ["cli", "film", "project"].includes(p.staged.workspace.short))
    .map(p => [p.name, overrides[p.name]]));
  const manifest = { name: "tongue-native-local", private: true, type: "module", dependencies, overrides };
  yield* fs.writeFileString(join(bundle, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  yield* Console.log("Copy " + bundle + " to a clean directory, run bun install, then node_modules/.bin/tongue doctor.");
});

await Effect.runPromise(pack.pipe(Effect.provide(BunServices.layer)));
