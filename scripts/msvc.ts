// Shared steps for the Windows x64 platform packages' build.ts scripts: the MSVC environment,
// vcpkg dependencies pinned by each package's vcpkg.json, import libraries for driver DLLs
// and the payload checksum manifest. Windows only; Linux and macOS packages use build.sh.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export type Env = Record<string, string>;

export function run(cmd: string, args: readonly string[], options: { cwd?: string; env?: Env; capture?: boolean } = {}): string {
  const env = options.env ?? currentEnv();
  // Resolve tools such as cl.exe on the given environment's PATH, not this process's.
  const exe = Bun.which(cmd, { PATH: env["PATH"] ?? env["Path"] ?? "" }) ?? cmd;
  const result = Bun.spawnSync([exe, ...args], {
    cwd: options.cwd, env, stdin: "ignore",
    stdout: options.capture ? "pipe" : "inherit", stderr: "inherit",
  });
  if (result.exitCode !== 0) throw new Error(`${cmd} ${args.join(" ")} exited with ${result.exitCode}`);
  return options.capture ? (result.stdout?.toString() ?? "") : "";
}

function currentEnv(): Env {
  const env: Env = {};
  for (const [key, value] of Object.entries(process.env)) if (value !== undefined) env[key] = value;
  return env;
}

/** The environment for cargo: rustc rewrites the builder's home folder (the Cargo registry and
 *  rustup sources, which panic messages embed) to `~`, so published binaries carry no user name. */
export function cargoEnv(): Env {
  const env = currentEnv();
  const flags = env["CARGO_ENCODED_RUSTFLAGS"]?.split("\x1f") ?? env["RUSTFLAGS"]?.split(" ") ?? [];
  env["CARGO_ENCODED_RUSTFLAGS"] = [...flags.filter(Boolean), `--remap-path-prefix=${homedir()}=~`].join("\x1f");
  delete env["RUSTFLAGS"];
  return env;
}

let cachedMsvcEnv: Env | undefined;

/** The environment of vcvars64.bat from the newest Visual Studio with the x64 C++ tools. */
export function msvcEnv(): Env {
  if (cachedMsvcEnv) return cachedMsvcEnv;
  if (process.platform !== "win32" || process.arch !== "x64") throw new Error("Build this package on Windows x64");
  const vswhere = join(process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)", "Microsoft Visual Studio\\Installer\\vswhere.exe");
  if (!existsSync(vswhere)) throw new Error("Install Visual Studio Build Tools 2022 with the C++ workload (vswhere.exe is missing)");
  const install = run(vswhere, ["-latest", "-products", "*", "-requires", "Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
    "-property", "installationPath"], { capture: true }).trim();
  const vcvars = join(install, "VC\\Auxiliary\\Build\\vcvars64.bat");
  if (!install || !existsSync(vcvars)) throw new Error("The Visual Studio C++ x64 tools are missing");
  // cmd.exe quoting does not survive argv escaping, so call vcvars from a batch file.
  const script = join(tmpdir(), `tongue-vcvars-${process.pid}.bat`);
  writeFileSync(script, `@call "${vcvars}" >nul\r\n@set\r\n`);
  const dump = run("cmd.exe", ["/d", "/c", script], { capture: true });
  rmSync(script, { force: true });
  const env: Env = {};
  for (const line of dump.split(/\r?\n/)) {
    const at = line.indexOf("=");
    if (at > 0) env[line.slice(0, at)] = line.slice(at + 1);
  }
  cachedMsvcEnv = env;
  return env;
}

/** The full path of an MSVC tool such as dumpbin.exe, for callers that keep their own environment. */
export function msvcTool(name: string): [string] {
  const env = msvcEnv();
  const exe = Bun.which(name, { PATH: env["PATH"] ?? env["Path"] ?? "" });
  if (!exe) throw new Error(`${name} is not in the MSVC environment`);
  return [exe];
}

export function vcpkgRoot(): string {
  return process.env["VCPKG_ROOT"] ?? "C:\\tools\\vcpkg";
}

/** Install the package's vcpkg.json dependencies (x64-windows) and return the prefix. */
export function vcpkg(manifestDir: string, installRoot: string): string {
  const root = vcpkgRoot();
  const tool = join(root, "vcpkg.exe");
  if (!existsSync(tool)) throw new Error(`vcpkg not found at ${root}. Install it and set VCPKG_ROOT.`);
  run(tool, ["install", "--triplet", "x64-windows", "--x-manifest-root", manifestDir, "--x-install-root", installRoot, "--disable-metrics"]);
  return join(installRoot, "x64-windows");
}

/** An import library for a system DLL whose SDK ships no .lib (NVIDIA's driver libraries). */
export function importLibrary(dll: string, out: string, env: Env): string {
  const name = dll.replace(/^.*[\\/]/, "").replace(/\.dll$/i, "");
  const listing = run("dumpbin", ["/nologo", "/exports", dll], { env, capture: true });
  const names: string[] = [];
  let table = false;
  for (const line of listing.split(/\r?\n/)) {
    if (/ordinal\s+hint\s+RVA\s+name/.test(line)) table = true;
    const fields = line.trim().split(/\s+/);
    if (table && fields.length >= 4 && /^\d+$/.test(fields[0] ?? "")) names.push(fields[3] ?? "");
  }
  if (!names.length) throw new Error(`No exports in ${dll}`);
  const def = join(out, name + ".def");
  writeFileSync(def, `LIBRARY ${name}.dll\nEXPORTS\n${names.join("\n")}\n`);
  const lib = join(out, name + ".lib");
  run("lib", ["/nologo", "/machine:x64", `/def:${def}`, `/out:${lib}`], { env });
  return lib;
}

export const sha256 = (file: string) => createHash("sha256").update(readFileSync(file)).digest("hex");

/** Copy files into bin and write `<manifest>` in sha256sum format, like the Linux packages. */
export function stage(bin: string, files: ReadonlyArray<readonly [from: string, name: string]>, manifest: string) {
  mkdirSync(bin, { recursive: true });
  for (const [from, name] of files) copyFileSync(from, join(bin, name));
  const lines = files.map(([, name]) => `${sha256(join(bin, name))}  ${name}`);
  writeFileSync(join(bin, manifest), lines.join("\n") + "\n");
}

/** Download a pinned file once and check it against its SHA-256. */
export async function fetchPinned(url: string, file: string, hash: string) {
  if (!existsSync(file) || sha256(file) !== hash) {
    const response = await fetch(url);
    if (!response.ok) throw new Error(`${url}: HTTP ${response.status}`);
    writeFileSync(file, new Uint8Array(await response.arrayBuffer()));
  }
  if (sha256(file) !== hash) throw new Error(`Checksum mismatch for ${file}`);
}
