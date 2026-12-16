import { dirname, join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { Effect, FileSystem, Schema } from "effect";
import { must } from "./shell.ts";
import { ROOT, workspaces } from "./workspace.ts";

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
      .map(w => ({ name: w.name, previous: current.get(w.name) ?? null, version: w.version }));
    return { proposed, releases };
  });
});

export const proposals = () => Effect.runPromise(plan().pipe(Effect.scoped, Effect.provide(BunServices.layer)));
