import { expect, test } from "bun:test";
import { Effect, FileSystem } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { createBundle, readBundle, validateCases, type Studio } from "./bundle.ts";
import { catalog } from "./catalog.ts";

test("reject ambiguous case IDs, empty ranges and paths escaping the bundle", () => {
  const item: Studio = { id: "one", frames: 2, features: ["time"], width: 320, height: 180, fps: 30 };
  expect(validateCases([item])).toBeUndefined();
  for (const bad of [[item, item], [], [{ ...item, id: "../one" }], [{ ...item, frames: 0 }], [{ ...item, features: [] }]]) {
    expect(validateCases(bad)).toBeDefined();
  }
});

test("bundle digest is location independent and covers every input", async () => {
  const check = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const a = yield* createBundle(root + "/a", catalog);
    const b = yield* createBundle(root + "/b", catalog);
    expect(a).toEqual(b);
    expect((yield* readBundle(root + "/a", b)).cases.length).toBe(catalog.length);
    yield* fs.writeFileString(root + "/a/clock/film.tsx", "changed");
    expect(yield* Effect.isFailure(readBundle(root + "/a", a))).toBe(true);
    expect(yield* Effect.isFailure(readBundle(root + "/b", "wrong"))).toBe(true);
    expect(yield* Effect.isFailure(createBundle(root + "/b", catalog))).toBe(true);
  });
  await Effect.runPromise(check.pipe(Effect.scoped, Effect.provide(TongueServices.layer)));
});

test("a valid output cannot stand in for an omitted case or another build's bundle", async () => {
  const { readRun } = await import("./reference.ts");
  const check = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped();
    const run = { version: 1, digest: "a", build: "b", platform: "linux", bun: "1", results: [] };
    yield* fs.writeFileString(dir + "/run.json", JSON.stringify(run));
    expect(yield* Effect.isFailure(readRun(dir, "a", catalog))).toBe(true);
    expect(yield* Effect.isFailure(readRun(dir, "old", []))).toBe(true);
  });
  await Effect.runPromise(check.pipe(Effect.scoped, Effect.provide(TongueServices.layer)));
});
