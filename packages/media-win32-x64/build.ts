// Builds target/bin for @tongue-core/media-win32-x64 on Windows x64: the same audio and inspect
// helpers as media-linux-x64, built with MSVC against libsndfile, soxr and fdk-aac from vcpkg.
// Windows has no rpath, so the helpers' DLLs sit beside them.
import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { msvcEnv, run, stage, vcpkg, type Env } from "../../scripts/msvc.ts";

const here = import.meta.dir;
const root = join(here, "../..");
const deps = join(here, "target/.deps");
mkdirSync(join(deps, "obj"), { recursive: true });
const env = msvcEnv();
const prefix = vcpkg(here, join(deps, "vcpkg"));
run("cargo", ["build", "--locked", "--release", "--manifest-path", join(root, "crates/media/Cargo.toml")]);
const audio = join(deps, "audio.exe");
run("cl", ["/nologo", "/std:c17", "/O2", "/MD", "/W3", "/D_CRT_SECURE_NO_WARNINGS", `/Fo${join(deps, "obj")}\\`,
  `/I${join(prefix, "include")}`, join(root, "crates/media/audio.c"), `/Fe${audio}`, "/link",
  ...["sndfile.lib", "soxr.lib", "fdk-aac.lib"].map(lib => join(prefix, "lib", lib))], { env });

// The vcpkg DLLs the helpers load, followed transitively.
function dependents(file: string, env: Env): string[] {
  const listing = run("dumpbin", ["/nologo", "/dependents", file], { env, capture: true });
  return listing.split(/\r?\n/).map(line => line.trim()).filter(name => /\.dll$/i.test(name));
}
const libraries = join(prefix, "bin");
const available = new Map(readdirSync(libraries).map(name => [name.toLowerCase(), name]));
const needed = new Set<string>();
const queue = [audio];
for (let file = queue.pop(); file; file = queue.pop()) {
  for (const dll of dependents(file, env)) {
    const name = available.get(dll.toLowerCase());
    if (!name || needed.has(name)) continue;
    needed.add(name);
    queue.push(join(libraries, name));
  }
}
if (/avcodec|avformat|avutil|swresample|postproc/i.test([...needed].join(" "))) throw new Error("FFmpeg libraries leaked into the payload");

const bin = join(here, "target/bin");
if (existsSync(bin)) rmSync(bin, { recursive: true });
const licenses = readdirSync(join(prefix, "share")).filter(port => existsSync(join(prefix, "share", port, "copyright")) &&
  !port.startsWith("vcpkg-"));
mkdirSync(join(bin, "licenses"), { recursive: true });
stage(bin, [
  [audio, "audio.exe"],
  [join(root, "crates/media/target/release/inspect.exe"), "inspect.exe"],
  ...[...needed].sort().map((name): [string, string] => [join(libraries, name), name]),
  ...licenses.map((port): [string, string] => [join(prefix, "share", port, "copyright"), `licenses/${port}.txt`]),
], "manifest.sha256");
