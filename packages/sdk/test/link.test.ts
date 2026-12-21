import { afterAll, describe, expect, test } from "bun:test";
import { copyFile, link } from "node:fs/promises";
import { lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BunServices } from "@effect/platform-bun";
import { TYPES_LINK } from "@tongue-core/project";
import { Effect, FileSystem } from "effect";
import { buildForWork, linkFilmTypes, writeBuildFiles } from "../src/build/build.ts";
import { initProject } from "../src/init.ts";
import { linkDir, linkFileAsync, linkTarget, type FileLinkOps } from "../src/link.ts";
import { openProject } from "../src/project.ts";

// The links the SDK makes: directories as junctions (no privileges needed on Windows), files as
// symbolic links with a hard link or a copy where Windows refuses those, and the two builds steps
// that link (a project's editor types, a kept build's assets) run again over their own links.

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) => Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)));
const scratch = mkdtempSync(join(tmpdir(), "tongue-links-"));
afterAll(() => rmSync(scratch, { recursive: true, force: true }));
let n = 0;
const fresh = (): string => {
  const dir = join(scratch, `case-${n++}`);
  mkdirSync(dir, { recursive: true });
  return dir;
};

const errno = (code: string): Error => Object.assign(new Error(`${code}: operation not permitted`), { code });
const recording = (failing: ReadonlyArray<keyof FileLinkOps>, code = "EPERM") => {
  const calls: Array<keyof FileLinkOps> = [];
  const step = (name: keyof FileLinkOps) => async (): Promise<void> => {
    calls.push(name);
    if (failing.includes(name)) throw errno(code);
  };
  const ops: FileLinkOps = { symlink: step("symlink"), link: step("link"), copyFile: step("copyFile") };
  return { calls, ops };
};

describe("file links", () => {
  test("a symbolic link when the platform allows one", async () => {
    const { calls, ops } = recording([]);
    await linkFileAsync("a", "b", { platform: "win32", ops });
    expect(calls).toEqual(["symlink"]);
  });

  test("on Windows without symlink rights, a hard link", async () => {
    const { calls, ops } = recording(["symlink"]);
    await linkFileAsync("a", "b", { platform: "win32", ops });
    expect(calls).toEqual(["symlink", "link"]);
  });

  test("and a copy when a hard link fails too", async () => {
    const { calls, ops } = recording(["symlink", "link"]);
    await linkFileAsync("a", "b", { platform: "win32", ops });
    expect(calls).toEqual(["symlink", "link", "copyFile"]);
  });

  test("other failures, and failures elsewhere than Windows, are not hidden", async () => {
    await expect(linkFileAsync("a", "b", { platform: "win32", ops: recording(["symlink"], "ENOENT").ops })).rejects.toThrow("ENOENT");
    await expect(linkFileAsync("a", "b", { platform: "linux", ops: recording(["symlink"]).ops })).rejects.toThrow("EPERM");
  });

  test("the fallback leaves a readable file in place", async () => {
    const dir = fresh();
    writeFileSync(join(dir, "source.txt"), "media");
    const ops: FileLinkOps = { symlink: async () => { throw errno("EPERM"); }, link, copyFile };
    await linkFileAsync(join(dir, "source.txt"), join(dir, "placed.txt"), { platform: "win32", ops });
    expect(readFileSync(join(dir, "placed.txt"), "utf8")).toBe("media");
  });
});

describe("directory links", () => {
  test("read back as the folder they were made from, and go without taking it along", async () => {
    const dir = fresh();
    mkdirSync(join(dir, "target"));
    writeFileSync(join(dir, "target", "a.txt"), "a");
    await run(linkDir(join(dir, "target"), join(dir, "link")));
    expect(await run(linkTarget(join(dir, "link")))).toBe(join(dir, "target"));
    expect(readFileSync(join(dir, "link", "a.txt"), "utf8")).toBe("a");
    await run(Effect.gen(function* () {
      yield* (yield* FileSystem.FileSystem).remove(join(dir, "link"), { recursive: true, force: true });
    }));
    expect(readdirSync(join(dir, "target"))).toEqual(["a.txt"]);
  });

  test("linkTarget is null for what isn't a link", async () => {
    const dir = fresh();
    expect(await run(linkTarget(join(dir, "missing")))).toBeNull();
    expect(await run(linkTarget(dir))).toBeNull();
  });
});

describe("the links a build makes", () => {
  const filmPackage = dirname(dirname(fileURLToPath(import.meta.resolve("@tongue-core/film"))));

  test("linkFilmTypes points .tongue/types/film at the SDK's film package, once", async () => {
    const root = fresh();
    const link = join(root, TYPES_LINK);
    await run(linkFilmTypes(root));
    expect(await run(linkTarget(link))).toBe(filmPackage);
    expect(lstatSync(link).isSymbolicLink()).toBe(true);
    const made = lstatSync(link).ino;
    await run(linkFilmTypes(root));
    expect(lstatSync(link).ino).toBe(made);
  });

  test("linkFilmTypes replaces a link to another film package", async () => {
    const root = fresh();
    const link = join(root, TYPES_LINK);
    mkdirSync(join(root, "elsewhere"));
    mkdirSync(dirname(link), { recursive: true });
    symlinkSync(join(root, "elsewhere"), link, "junction");
    await run(linkFilmTypes(root));
    expect(await run(linkTarget(link))).toBe(filmPackage);
    expect(readdirSync(root)).toContain("elsewhere");
  });

  test("writeBuildFiles links a build's assets, again over its own link, and leaves them whole", async () => {
    const root = join(fresh(), "film");
    await run(initProject(root, { template: "blank" }));
    const built = await run(Effect.flatMap(openProject(root), (project) => buildForWork(project)));
    const assets = join(root, "imported");
    mkdirSync(assets);
    writeFileSync(join(assets, "kept.txt"), "kept");
    const out = join(dirname(root), "build");
    const assetsDir = join(out, built.build.manifest.assets.dir);
    for (let i = 0; i < 2; i++) {
      await run(writeBuildFiles(out, built.build, { kind: "link", to: assets }));
      expect(await run(linkTarget(assetsDir))).toBe(assets);
      expect(readFileSync(join(assetsDir, "kept.txt"), "utf8")).toBe("kept");
    }
    // Pruning a kept build removes its folder, link included, and never what the link reached.
    rmSync(out, { recursive: true, force: true });
    expect(readdirSync(assets)).toEqual(["kept.txt"]);
  }, 60_000);
});
