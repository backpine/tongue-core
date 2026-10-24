// Packs every published package for a release, at one shared version. It never publishes: it
// writes the tarballs and prints the commands, so a person decides when they go out.
//   bun scripts/release.ts                      pack at the current version (after `bun run verify`)
//   bun scripts/release.ts --version 0.2.0      set every package to 0.2.0 first
//   bun scripts/release.ts --no-verify          skip the checks (for trying the script)
// Published packages are packages/* not marked private. Workspace dependencies become the exact
// shared version in the tarballs (bun pm pack), and every tarball is checked for it.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = join(import.meta.dir, "..");
const out = join(root, "dist", "packages");
const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] ?? null : null;
};

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
function readJson(path: string): Record<string, unknown> {
  const value: unknown = JSON.parse(readFileSync(path, "utf8"));
  if (!isRecord(value)) throw new Error(`${path} is not a JSON object`);
  return value;
}
function fail(message: string): never {
  console.error(`release: ${message}`);
  process.exit(1);
}
function run(cmd: ReadonlyArray<string>, cwd: string): string {
  const r = Bun.spawnSync([...cmd], { cwd, stdout: "pipe", stderr: "pipe" });
  const text = new TextDecoder().decode(r.stdout) + new TextDecoder().decode(r.stderr);
  if (r.exitCode !== 0) fail(`${cmd.join(" ")} failed in ${cwd}:\n${text.trim()}`);
  return text;
}

const rootPkgPath = join(root, "package.json");
const rootPkg = readJson(rootPkgPath);
const packages = readdirSync(join(root, "packages"))
  .map((dir) => ({ dir: join(root, "packages", dir), path: join(root, "packages", dir, "package.json") }))
  .filter((p) => existsSync(p.path))
  .map((p) => ({ ...p, pkg: readJson(p.path) }))
  .filter((p) => p.pkg["private"] !== true);

const wanted = flag("--version");
if (wanted !== null) {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(wanted)) fail(`"${wanted}" isn't a version (1.2.3 or 1.2.3-rc.1).`);
  for (const { path, pkg } of [{ path: rootPkgPath, pkg: rootPkg }, ...packages]) {
    pkg["version"] = wanted;
    writeFileSync(path, `${JSON.stringify(pkg, null, 2)}\n`);
  }
  console.log(`set ${packages.length} packages and the root to ${wanted}`);
}
const version = String(rootPkg["version"]);

// Lockstep: one version everywhere, and what every package ships is there.
for (const { dir, pkg } of packages) {
  const name = String(pkg["name"]);
  if (pkg["version"] !== version) fail(`${name} is at ${String(pkg["version"])}, the release is ${version}; run with --version ${version}.`);
  if (!existsSync(join(dir, "README.md"))) fail(`${name} has no README.md.`);
  if (!Array.isArray(pkg["files"])) fail(`${name} has no "files" list, so it would publish everything.`);
}
const rasters = join(root, "packages/raster-linux-x64/lib");
for (const lib of ["libtongue_raster.so", "libtongue_gpu_raster.so"]) {
  if (!existsSync(join(rasters, lib))) fail(`packages/raster-linux-x64/lib/${lib} is missing: run \`bun run build:rasters\` first.`);
}

if (!args.includes("--no-verify")) {
  console.log("verifying (bun run verify)…");
  run(["bun", "scripts/verify.ts"], root);
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
const tarballs: Array<string> = [];
for (const { dir, pkg } of packages) {
  run(["bun", "pm", "pack", "--destination", out, "--quiet"], dir);
  const name = String(pkg["name"]).replace(/^@/, "").replace("/", "-");
  const tarball = join(out, `${name}-${version}.tgz`);
  if (!existsSync(tarball)) fail(`expected ${tarball}`);
  const manifest = run(["tar", "-xOzf", tarball, "package/package.json"], root);
  if (manifest.includes("workspace:")) fail(`${tarball} still has a workspace: dependency.`);
  tarballs.push(tarball);
}

console.log(`\n${tarballs.length} packages at ${version} in dist/packages:`);
for (const t of tarballs) console.log(`  ${t.slice(root.length + 1)}  ${(Bun.file(t).size / 1024).toFixed(0)} KB`);
console.log(`\nTo publish (in dependency order):\n${["film", "engine", "player", "raster-linux-x64", "sdk", "cli"]
  .map((n) => `  bun publish dist/packages/tongue-${n}-${version}.tgz --access public`).join("\n")}`);
