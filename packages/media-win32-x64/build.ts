// Builds target/bin for @tongue-core/media-win32-x64 on Windows x64: the same audio and inspect
// helpers as media-linux-x64, built with MSVC against libsndfile, soxr and fdk-aac from vcpkg.
// Windows has no rpath, so the helpers' DLLs sit beside them.
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { cargoEnv, msvcEnv, run, sha256, stage, vcpkg, vcpkgRoot, type Env } from "../../scripts/msvc.ts";

const here = import.meta.dir;
const root = join(here, "../..");
const deps = join(here, "target/.deps");
mkdirSync(join(deps, "obj"), { recursive: true });
const env = msvcEnv();
const prefix = vcpkg(here, join(deps, "vcpkg"));
run("cargo", ["build", "--locked", "--release", "--manifest-path", join(root, "crates/media/Cargo.toml")], { env: cargoEnv() });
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

// Stage corresponding source archives and vcpkg port patches for libraries whose licences require
// source availability alongside binaries: libsndfile (LGPL-2.1), soxr (LGPL-2.1+) and fdk-aac
// (Fraunhofer FDK AAC licence). FLAC, ogg, opus and vorbis are BSD-3-Clause (notices in licenses/).
const manifestRaw: unknown = JSON.parse(readFileSync(join(here, "vcpkg.json"), "utf8"));
const baseline = typeof manifestRaw === "object" && manifestRaw !== null && !Array.isArray(manifestRaw)
  ? Reflect.get(manifestRaw, "builtin-baseline") : undefined;
if (typeof baseline !== "string" || !baseline) throw new Error("vcpkg.json is missing builtin-baseline");
const sources = join(here, "target/sources");
mkdirSync(sources, { recursive: true });
const pinned = readFileSync(join(here, "audio-sources.sha256"), "utf8").split(/\r?\n/)
  .map(line => line.trim()).filter(Boolean)
  .map((line): readonly [string, string] => {
    const [hash, file] = line.split(/\s+/);
    if (!hash || !file) throw new Error(`Invalid line in audio-sources.sha256: ${line}`);
    return [hash, file];
  });
const expectedSources = new Set(pinned.map(([, file]) => file));
for (const entry of readdirSync(sources)) {
  if (!expectedSources.has(entry)) rmSync(join(sources, entry), { recursive: true, force: true });
}
const vcpkgDir = vcpkgRoot();
const portSuffix = "-vcpkg-port.tar.gz";
for (const [hash, file] of pinned) {
  const dest = join(sources, file);
  if (file.endsWith(portSuffix)) {
    const port = file.slice(0, -portSuffix.length);
    run("git", ["-C", vcpkgDir, "archive", "--format=tar.gz", "-o", dest, baseline, "--", `ports/${port}`]);
  } else if (!existsSync(dest) || sha256(dest) !== hash) {
    const downloaded = join(vcpkgDir, "downloads", file);
    if (!existsSync(downloaded)) throw new Error(`Missing vcpkg source archive: ${downloaded}`);
    copyFileSync(downloaded, dest);
  }
  const actual = sha256(dest);
  if (actual !== hash) throw new Error(`Checksum mismatch for target/sources/${file}: got ${actual}, expected ${hash}`);
}
