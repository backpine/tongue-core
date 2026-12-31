import { expect, test } from "bun:test";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { type Catalog, installBackend, selectPackage } from "../src/install.ts";
import { packageName } from "../src/backends/definitions.ts";

type Entry = typeof Catalog.Type.packages[number];
const hash = (data: string | Uint8Array) => new Bun.CryptoHasher("sha256").update(data).digest("hex");
const manifest = hash("video") + "  libtongue_cpu.so\n" + hash("input") + "  libtongue_input.so\n";
const cpu: Entry = {
  name: "@tongue-core/renderer-cpu", os: [process.platform], cpu: [process.arch], version: "0.1.0",
  tongue: { backend: "cpu", api: 1, render: 1, media: 1 }, file: "cpu.tgz", sha256: "", manifest: hash(manifest),
};

test("choose the newest compatible package across independent releases", () => {
  const later = { ...cpu, version: "0.10.0" };
  const future = { ...cpu, version: "2.0.0" };
  const packages = [later, { ...cpu, version: "0.9.0" }, { ...future, cpu: ["other"] }, { ...future, os: ["other"] },
    { ...future, name: "wrong" }, { ...cpu, version: "*" }, { ...future, tongue: { ...cpu.tongue, media: 2 } },
    { ...future, tongue: { ...cpu.tongue, render: 2 } }, { ...future, tongue: { ...cpu.tongue, api: 2 } }];
  expect(selectPackage({ format: 1, packages }, "cpu")).toEqual(later);
  expect(selectPackage({ format: 1, packages }, "amd")).toBeUndefined();
});

const archive = (pkg: Entry) => Effect.tryPromise(() => new Bun.Archive({
  "package/package.json": JSON.stringify(pkg),
  "package/target/bin/cpu.sha256": manifest,
  "package/target/bin/libtongue_cpu.so": "video",
  "package/target/bin/libtongue_input.so": "input",
  "package/target/bin/extra": "ignored",
}, { compress: "gzip" }).bytes());

test("verify before extraction, support concurrent installs, repair damage and isolate upgrades", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = yield* fs.makeTempDirectoryScoped();
    const path = join(root, "renderers.json");
    const home = join(root, "drivers");
    const tar = join(root, "tarballs", cpu.file);
    yield* fs.makeDirectory(join(root, "tarballs"));
    const install = (pin?: string) => installBackend("cpu", {
      TONGUE_RENDERER_HOME: home, TONGUE_RENDERER_CATALOG: path, TONGUE_RENDERER_SHA256: pin,
    });
    const catalog = Effect.fn("test.catalog")(function* (entry: Entry) {
      const content = JSON.stringify({ format: 1, packages: [entry] });
      yield* fs.writeFileString(path, content);
      return hash(content);
    });
    const bytes = yield* archive(cpu);
    const entry = { ...cpu, sha256: hash(bytes) };
    let pin = yield* catalog(entry);
    expect(yield* Effect.isSuccess(install())).toBe(false);
    expect(yield* Effect.isSuccess(install("wrong"))).toBe(false);
    yield* fs.writeFileString(tar, "bad");
    expect(yield* Effect.isSuccess(install(pin))).toBe(false);
    expect(yield* fs.exists(home)).toBe(false);
    yield* fs.writeFile(tar, bytes);
    const [one, two] = yield* Effect.all([install(pin), install(pin)], { concurrency: 2 });
    expect(one.bin).toBe(two.bin);
    expect(yield* fs.exists(join(one.bin, "extra"))).toBe(false);
    yield* fs.remove(tar);
    expect((yield* install(pin)).info.source).toBe("cache");
    yield* fs.writeFileString(join(one.bin, "libtongue_cpu.so"), "damaged");
    expect(yield* Effect.isSuccess(install(pin))).toBe(false);
    yield* fs.writeFile(tar, bytes);
    expect((yield* install(pin)).info.source).toBe("installed");
    const next = { ...cpu, version: "0.1.1" };
    const upgraded = yield* archive(next);
    yield* fs.writeFile(tar, upgraded);
    pin = yield* catalog({ ...entry, sha256: hash(upgraded) });
    expect(yield* Effect.isSuccess(install(pin))).toBe(false);
    pin = yield* catalog({ ...next, sha256: hash(upgraded) });
    const second = yield* install(pin);
    expect(second.info.version).toBe(next.version);
    expect(second.bin).not.toBe(one.bin);
    expect((yield* install(yield* catalog(entry))).bin).toBe(one.bin);
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))));

test("the NVIDIA catalog requires its own backend and output revision", () => {
  const entry: Entry = { ...cpu, name: packageName("nvidia"), tongue: { ...cpu.tongue, backend: "nvidia", output: 1 } };
  const wrong = { ...entry, version: "0.2.0", tongue: { ...entry.tongue, output: 2 } };
  const extension = { ...entry, version: "0.2.0", tongue: { ...entry.tongue, capabilities: 2 } };
  const future = { ...extension, version: "0.3.0", tongue: { ...entry.tongue, capabilities: 3 } };
  expect(selectPackage({ format: 1, packages: [future, entry, extension] }, "nvidia")).toEqual(extension);
  expect(selectPackage({ format: 1, packages: [cpu, wrong] }, "nvidia")).toBeUndefined();
  expect(selectPackage({ format: 1, packages: [entry, wrong] }, "nvidia")).toEqual(entry);
});

test("Apple exports require the bitrate-capable output protocol, even for cached packages", () => {
  const entry: Entry = { ...cpu, name: packageName("apple"), tongue: { ...cpu.tongue, backend: "apple", output: 2 } };
  const old = { ...entry, tongue: { ...entry.tongue, output: 1 } };
  expect(selectPackage({ format: 1, packages: [old] }, "apple")).toBeUndefined();
  expect(selectPackage({ format: 1, packages: [old, entry] }, "apple")).toEqual(entry);
});
