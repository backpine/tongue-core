import { afterAll, describe, expect, test } from "bun:test";
import { copyFile, link } from "node:fs/promises";
import { linkSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { BunServices } from "@effect/platform-bun";
import { importedPath } from "@tongue-core/engine";
import { font } from "@tongue-core/film";
import { TYPES_LINK } from "@tongue-core/project";
import { Effect, FileSystem } from "effect";
import { buildForWork, linkFilmTypes, writeBuildFiles } from "../src/build/build.ts";
import { importLocalAssets } from "../src/import/local.ts";
import { initProject } from "../src/init.ts";
import { linkDir, linkFileAsync, linkTarget, windowsLinkPath, type FileLinkOps } from "../src/link.ts";
import { openProject } from "../src/project.ts";

// The links the SDK makes: directories as junctions (no privileges needed on Windows), files as
// symbolic links with a hard link or a copy where Windows refuses those, and the two build steps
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
    const { calls, ops } = recording(["symlink"]);
    const broken = { ...ops, link: async () => { throw errno("EIO"); } };
    await expect(linkFileAsync("a", "b", { platform: "win32", ops: broken })).rejects.toThrow("EIO");
    expect(calls).not.toContain("copyFile");
  });

  test("a hard link survives removal of the original path", async () => {
    const dir = fresh();
    writeFileSync(join(dir, "source.txt"), "media");
    const ops: FileLinkOps = { symlink: async () => { throw errno("EPERM"); }, link, copyFile };
    await linkFileAsync(join(dir, "source.txt"), join(dir, "placed.txt"), { platform: "win32", ops });
    expect(lstatSync(join(dir, "source.txt")).nlink).toBe(2);
    rmSync(join(dir, "source.txt"));
    expect(readFileSync(join(dir, "placed.txt"), "utf8")).toBe("media");
  });

  test("a cross-volume copy never overwrites an existing destination", async () => {
    const dir = fresh();
    const source = join(dir, "source"), target = join(dir, "target");
    const ops: FileLinkOps = {
      symlink: async () => { throw errno("EPERM"); },
      link: async () => { throw errno("EXDEV"); },
      copyFile,
    };
    writeFileSync(source, "first");
    await linkFileAsync(source, target, { platform: "win32", ops });
    writeFileSync(source, "second");
    await expect(linkFileAsync(source, target, { platform: "win32", ops })).rejects.toMatchObject({ code: "EEXIST" });
    expect(readFileSync(target, "utf8")).toBe("first");
  });

  test("a relative cache path resolves from the working directory", async () => {
    const dir = fresh();
    const source = join(dir, "source"), target = join(dir, "assets", "target");
    writeFileSync(source, "media");
    mkdirSync(dirname(target));
    await linkFileAsync(relative(process.cwd(), source), target);
    expect(readFileSync(target, "utf8")).toBe("media");
  });

  test("reimporting a linked asset from a local file preserves the cached bytes", async () => {
    const root = fresh();
    const assetsDir = join(root, "assets");
    const asset = font(join(import.meta.dir, "fixtures/tiny/fonts/Figtree.woff2"), { name: "face" });
    const target = join(assetsDir, importedPath(asset)), cached = join(root, "cached");
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(cached, "previous");
    linkSync(cached, target);
    await run(importLocalAssets({ kind: "module", root, assetsDir, workDir: root, outDir: root, film: "" }, [asset]));
    expect(readFileSync(cached, "utf8")).toBe("previous");
    expect(readFileSync(target).length).toBeGreaterThan(8);
  });
});

describe("directory links", () => {
  test("Windows link targets keep their drive or network share", () => {
    expect(windowsLinkPath("\\\\?\\C:\\film")).toBe("C:\\film");
    expect(windowsLinkPath("\\\\?\\UNC\\server\\share\\film")).toBe("\\\\server\\share\\film");
    expect(windowsLinkPath("\\\\server\\share\\film")).toBe("\\\\server\\share\\film");
  });

  test("read back as the folder they were made from, and go without taking it along", async () => {
    const dir = fresh();
    mkdirSync(join(dir, "target"));
    writeFileSync(join(dir, "target", "a.txt"), "a");
    await run(linkDir(relative(process.cwd(), join(dir, "target")), join(dir, "link")));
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

  test("concurrent builds can install the same editor link", async () => {
    const root = fresh();
    await Promise.all(Array.from({ length: 8 }, () => run(linkFilmTypes(root))));
    expect(await run(linkTarget(join(root, TYPES_LINK)))).toBe(filmPackage);
  });

  test("linkFilmTypes leaves a conflicting regular file untouched", async () => {
    const root = fresh();
    const link = join(root, TYPES_LINK);
    mkdirSync(dirname(link), { recursive: true });
    writeFileSync(link, "keep");
    const error = await run(Effect.flip(linkFilmTypes(root)));
    expect(error.reason._tag).toBe("AlreadyExists");
    expect(readFileSync(link, "utf8")).toBe("keep");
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
