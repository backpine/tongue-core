import { Effect, FileSystem } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import reference from "./reference.json";
import { expect, test } from "bun:test";
import { catalog, inventory } from "./catalog.ts";
import { createBundle, validateCases } from "./bundle.ts";

test("the first profile exercises every declared behavior with a named check", () => {
  expect(validateCases(catalog)).toBeUndefined();
  expect(catalog.length).toBeGreaterThanOrEqual(30);
  for (const [feature, assertion] of Object.entries(inventory)) {
    expect(catalog.some(c => c.features.includes(feature))).toBe(true);
    expect(assertion.length).toBeGreaterThan(10);
  }
  for (const c of catalog) {
    expect(c.features.every(f => Object.hasOwn(inventory, f))).toBe(true);
    expect(c.files["film.tsx"]).toBeDefined();
  }
});

test("reference inventory accounts for every case and pins the exact bundle", async () => {
  const check = Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const tmp = yield* fs.makeTempDirectoryScoped();
    expect(yield* createBundle(tmp + "/bundle", catalog)).toBe(reference.digest);
    expect(Object.keys(reference.hashes).sort()).toEqual(catalog.map(c => c.id).sort());
  });
  await Effect.runPromise(check.pipe(Effect.scoped, Effect.provide(TongueServices.layer)));
});
