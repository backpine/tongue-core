import { dirname, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Console, Effect, FileSystem, Schema } from "effect";
import { packAll } from "./pack.ts";
import { distTag, parseVersion } from "./semver.ts";
import { must } from "./shell.ts";
import { stageAll } from "./stage.ts";
import { OUT, ROOT, forHost, workspaces } from "./workspace.ts";

const attempt = <A>(run: () => A) => Effect.try({ try: run, catch: e => e instanceof Error ? e : new Error(String(e)) });

// Run the actual version planner in a disposable manifest tree. No workspace
// source, changelog, lockfile, tag or pending Changeset is modified by preview.
export const plan = Effect.fn("Release.plan")(function* (changes = join(ROOT, ".changeset")) {
  const fs = yield* FileSystem.FileSystem;
  const pending = (yield* fs.readDirectory(changes)).some(name => name.endsWith(".md") && name !== "README.md");
  if (!pending) return { proposed: workspaces(), releases: [] };
  const cwd = yield* fs.makeTempDirectoryScoped();
  const root = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Struct({ workspaces: Schema.Array(Schema.String) })))(
    yield* fs.readFileString(join(ROOT, "package.json")));
  const paths = root.workspaces.flatMap(pattern => [...new Bun.Glob(pattern + "/package.json").scanSync({ cwd: ROOT })]);
  for (const path of paths) {
    yield* fs.makeDirectory(join(cwd, dirname(path)), { recursive: true });
    yield* fs.copyFile(join(ROOT, path), join(cwd, path));
  }
  yield* fs.copyFile(join(ROOT, "package.json"), join(cwd, "package.json"));
  yield* fs.copyFile(join(ROOT, "bun.lock"), join(cwd, "bun.lock"));
  yield* fs.copy(changes, join(cwd, ".changeset"));
  yield* fs.symlink(join(ROOT, "node_modules"), join(cwd, "node_modules"));
  yield* attempt(() => must([join(ROOT, "node_modules/.bin/changeset"), "version"], { cwd }));
  return yield* attempt(() => {
    const current = new Map(workspaces().map(w => [w.name, w.version]));
    const proposed = workspaces("public", cwd);
    const releases = proposed.filter(w => w.version !== current.get(w.name))
      .map(w => ({ name: w.name, previous: current.get(w.name), version: w.version }));
    return { proposed, releases };
  });
});

const previewPackages = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const { proposed, releases } = yield* plan();
  const cwd = yield* fs.makeTempDirectoryScoped();
  if (releases.length) {
    yield* fs.symlink(join(ROOT, "node_modules"), join(cwd, "node_modules"));
    yield* attempt(() => {
      const local = process.platform === "darwin" ? forHost(proposed) : proposed;
      for (const w of proposed) if (!local.includes(w)) console.log("  requires Linux staging " + w.name);
      const staged = stageAll(local, console.log, cwd);
      for (const pkg of packAll(staged, console.log, join(cwd, "tarballs"), proposed)) {
        if (!releases.some(r => r.name === pkg.name)) continue;
        const version = pkg.staged.workspace.version;
        const tag = distTag(parseVersion(version));
        must(["npm", "publish", pkg.tarball, "--dry-run", "--offline", "--ignore-scripts", "--access", "public", "--tag", tag], { cwd });
        console.log("  npm dry run passed " + pkg.name + "@" + version);
      }
    });
  }
  yield* fs.makeDirectory(OUT, { recursive: true });
  yield* fs.writeFileString(join(OUT, "preview.json"), JSON.stringify({ releases }, null, 2) + "\n");
  yield* Console.log(releases.length + " version(s) planned. No changes published.");
});

export const preview = () => Effect.runPromise(previewPackages.pipe(Effect.scoped, Effect.provide(BunServices.layer)));
