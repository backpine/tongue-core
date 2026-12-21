import { benchmarkCases } from "./benchmark.ts";
import { variants } from "./matrix.ts";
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

test("the render matrix pairs 750 distinct trims and encoding settings across both providers", () => {
  const seen = new Set<string>();
  for (const [index, studio] of catalog.entries()) {
    const cpu = variants(studio, index, "cpu");
    for (const [i, request] of variants(studio, index, "amd").entries()) {
      if (i * catalog.length + index >= 750) continue;
      const { from, to, scale, audioBitrate, workers } = request;
      expect(cpu[i]).toMatchObject({ from, to, scale, audioBitrate, workers });
      expect(from).toBeGreaterThanOrEqual(0);
      expect(to).toBeLessThanOrEqual(studio.frames);
      expect(to).toBeGreaterThan(from ?? 0);
      seen.add(JSON.stringify([studio.id, from, to, scale, audioBitrate]));
    }
  }
  expect(seen.size).toBe(750);
});

test("matrix and installed benchmark agree on native device selection", () => {
  const studio = catalog[0];
  if (!studio) throw new Error("Missing reference studio");
  for (const backend of ["apple", "amd", "nvidia"]) {
    const cases = benchmarkCases(backend, true, true);
    expect(cases).toHaveLength(1);
    const selected = cases[0];
    if (!selected?.backend) throw new Error("Missing backend");
    expect(selected.flags).toContain("--gpu-timing");
    const [request] = variants(studio, 0, selected.backend);
    expect(request?.encoder).toBe(backend === "apple" ? "videotoolbox-h264" : backend === "amd" ? "vaapi-h264" : "nvenc-h264");
    expect(selected.flags.includes("--qp")).toBe(backend !== "apple");
    expect(request?.settings?.qp !== undefined).toBe(backend !== "apple");
  }
});
