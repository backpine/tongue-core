import { expect, test } from "bun:test";
import { dependents, members, owners, testCommand } from "./graph.ts";
import { SCOPE } from "./workspace.ts";

const all = members();
const name = (short: string) => SCOPE + "/" + short;
const shorts = (names: Iterable<string>) => [...names].map(n => n.replace(SCOPE + "/", "")).sort();

test("the chain above a package includes the hardware tests that exercise it", () => {
  const film = dependents([name("film")], all);
  for (const short of ["film", "engine", "sdk", "cli", "renderer", "renderer-cpu", "renderer-amd", "renderer-apple", "renderer-nvidia", "renderer-nvidia-win32-x64", "media-linux-x64", "media-win32-x64", "raster-linux-x64"])
    expect(film.has(name(short))).toBe(true);
  const cli = shorts(dependents([name("cli")], all));
  expect(cli).toContain("cli");
  expect(cli).toContain("renderer-cpu");
  expect(cli).not.toContain("sdk");
  expect(shorts(dependents([name("renderer-apple")], all))).toEqual(expect.arrayContaining(["renderer-apple", "renderer", "cli"]));
});

test("a changed file belongs to its workspace and to the platform packages built from it", () => {
  expect(shorts(owners(["packages/cli/src/main.ts"], all))).toEqual(["cli"]);
  expect(shorts(owners(["crates/media/src/lib.rs"], all))).toEqual(["media-linux-x64", "media-win32-x64", "renderer-amd", "renderer-apple", "renderer-cpu", "renderer-nvidia", "renderer-nvidia-win32-x64"]);
  expect(shorts(owners(["crates/raster/src/paint.rs"], all))).toEqual(["raster-linux-x64", "renderer-amd", "renderer-apple", "renderer-nvidia", "renderer-nvidia-win32-x64"]);
  expect(shorts(owners(["packages/renderer-cpu/build.sh"], all))).toEqual(["renderer-cpu"]);
  expect(shorts(owners(["native/gles/convert.c"], all))).toEqual(["renderer-amd", "renderer-nvidia", "renderer-nvidia-win32-x64"]);
  expect(shorts(owners(["native/include/gpu.h"], all))).toEqual(["renderer-amd", "renderer-apple", "renderer-nvidia", "renderer-nvidia-win32-x64"]);
  expect(shorts(owners(["packages/renderer-amd/native/encode.c"], all))).toEqual(["renderer-amd"]);
  expect(shorts(owners(["scripts/msvc.ts"], all))).toEqual(["media-win32-x64", "renderer-nvidia-win32-x64"]);
  expect(shorts(owners(["scripts/verify.ts", "RELEASING.md"], all))).toEqual([]);
});

test("platform packages run their own test script; portable ones bun test", () => {
  const find = (short: string) => {
    const m = all.find(m => m.name === name(short));
    if (!m) throw new Error("Missing " + short);
    return m;
  };
  expect(testCommand(find("renderer-cpu"))).toEqual(["bun", "run", "test"]);
  expect(testCommand(find("film"))).toEqual(["bun", "test"]);
  for (const m of all.filter(m => m.native)) expect(testCommand(m)).not.toBeNull();
});
