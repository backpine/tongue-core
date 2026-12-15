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
  const overrides = Object.fromEntries(packages.map(p => [p.name, "file:./tarballs/" + basename(p.tarball)]));
  const dependencies = Object.fromEntries(packages.filter(p => ["cli", "film", "project"].includes(p.staged.workspace.short))
    .map(p => [p.name, overrides[p.name]]));
  const manifest = { name: "tongue-native-local", private: true, type: "module", dependencies, overrides };
  yield* fs.writeFileString(join(bundle, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  yield* Console.log("Copy " + bundle + " to a clean directory, run bun install, then node_modules/.bin/tongue doctor.");
});

await Effect.runPromise(pack.pipe(Effect.provide(BunServices.layer)));
