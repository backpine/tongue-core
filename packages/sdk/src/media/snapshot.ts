import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import type { AssetFile } from "@tongue-core/project";
import { Effect, FileSystem } from "effect";
import { linkFile } from "../link.ts";
import { mediaCacheDir, type MediaOptions } from "./cache.ts";

/** Expose a complete immutable directory once, including when multiple callers prepare it. */
export const assetSnapshot = <E, R>(snapshot: string, populate: (directory: string) => Effect.Effect<void, E, R>) => Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  if (yield* fs.exists(join(snapshot, ".complete"))) return;
  const parent = dirname(snapshot);
  yield* fs.makeDirectory(parent, { recursive: true });
  yield* Effect.acquireUseRelease(
    fs.makeTempDirectory({ directory: parent, prefix: ".writing-" }),
    (temporary) => Effect.gen(function* () {
      yield* populate(temporary);
      yield* fs.writeFileString(join(temporary, ".complete"), "ready\n");
      yield* fs.rename(temporary, snapshot).pipe(Effect.catch((error) => Effect.gen(function* () {
        if (!(yield* fs.exists(join(snapshot, ".complete")))) return yield* error;
      })));
    }),
    (temporary) => fs.remove(temporary, { recursive: true, force: true }).pipe(Effect.orDie),
  );
});

/** Build workers retain immutable bindings while later versions update the project's imports. */
export const snapshotAssets = Effect.fn("snapshotAssets")(function* (source: string, files: ReadonlyArray<AssetFile>, remoteFiles: ReadonlyArray<AssetFile>, options: MediaOptions) {
  const fs = yield* FileSystem.FileSystem;
  const parent = join(mediaCacheDir(options), "build-assets");
  const snapshot = join(parent, createHash("sha256").update(JSON.stringify(files)).digest("hex"));
  const remote = new Set(remoteFiles.map((file) => file.path));
  yield* assetSnapshot(snapshot, (temporary) => Effect.gen(function* () {
    for (const file of files) {
      const input = join(source, file.path), output = join(temporary, file.path);
      yield* fs.makeDirectory(dirname(output), { recursive: true });
      if (remote.has(file.path)) yield* linkFile(yield* fs.realPath(input), output);
      else yield* fs.copyFile(input, output);
    }
  }));
  return snapshot;
});
