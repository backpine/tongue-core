import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildNative, inputsDigest, nativeState, readRecord, stampTested, type Platform } from "./native.ts";
import { must } from "./shell.ts";

// A payload's life in a throwaway repo: the "build" copies a source file into target/bin.

const root = mkdtempSync(join(tmpdir(), "tongue-native-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
const dir = join(root, "packages/fake");
mkdirSync(join(dir, "native"), { recursive: true });
const manifest = {
  name: "@tongue-core/fake", version: "0.1.0", files: ["target/bin/x", "README.md"],
  scripts: { build: "mkdir -p target/bin && cp native/a target/bin/x" }, native: { inputs: ["packages/fake/native"] },
};
writeFileSync(join(dir, "package.json"), JSON.stringify(manifest));
writeFileSync(join(dir, "native/a"), "one\n");
writeFileSync(join(root, ".gitignore"), "target\n");
must(["git", "init", "-q"], { cwd: root });
const fake: Platform = { name: manifest.name, manifest, native: manifest.native, dir };
const quiet = { force: false, log: () => {}, root };
const state = () => nativeState(fake, root).kind;

test("source line endings are portable and binary inputs stay byte-exact", () => {
  const file = join(dir, "native/a");
  const original = readFileSync(file);
  const digest = () => inputsDigest(fake, root);
  try {
    writeFileSync(file, "one\ntwo\n");
    const lf = digest();
    writeFileSync(file, "one\r\ntwo\n");
    expect(digest()).toBe(lf);
    writeFileSync(file, "one\0\ntwo");
    const binary = digest();
    writeFileSync(file, "one\0\r\ntwo");
    expect(digest()).not.toBe(binary);
  } finally {
    writeFileSync(file, original);
  }
});

test("unbuilt, then built and untested, then ready once its tests pass", () => {
  expect(state()).toBe("unbuilt");
  expect(buildNative(fake, quiet)).toBe(true);
  expect(state()).toBe("untested");
  expect(buildNative(fake, quiet)).toBe(false);
  stampTested(fake, root);
  expect(state()).toBe("ready");
  expect(readRecord(fake)?.tested?.host).toBe(process.platform + "-" + process.arch);
  writeFileSync(join(dir, "target/bin/x"), "one\r\n");
  expect(state()).toBe("modified");
  writeFileSync(join(dir, "target/bin/x"), "one\n");
  expect(state()).toBe("ready");
});

test("a source change makes it stale; identical rebuilt bytes keep the test stamp", () => {
  writeFileSync(join(dir, "native/a"), "two");
  expect(state()).toBe("stale");
  expect(() => stampTested(fake, root)).toThrow("stale");
  buildNative(fake, quiet);
  expect(state()).toBe("untested");
  stampTested(fake, root);
  expect(state()).toBe("ready");
  expect(buildNative(fake, { ...quiet, force: true })).toBe(true);
  expect(state()).toBe("ready");
}, 15_000);

test("an untracked new source file counts; a payload edited by hand is caught", () => {
  writeFileSync(join(dir, "native/b"), "new");
  expect(state()).toBe("stale");
  rmSync(join(dir, "native/b"));
  expect(state()).toBe("ready");
  writeFileSync(join(dir, "target/bin/x"), "edited");
  expect(state()).toBe("modified");
  expect(buildNative(fake, quiet)).toBe(true);
  expect(readFileSync(join(dir, "target/bin/x"), "utf8")).toBe("two");
  expect(state()).toBe("ready");
});
