import { existsSync, mkdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { must } from "./shell.ts";
import type { Staged } from "./stage.ts";
import type { Published } from "./registry.ts";
import { isJsonObject, OUT, ReleaseError, ROOT, SCOPE, strings, workspaces, tarballName, text, toJson, type JsonObject } from "./workspace.ts";

// Packing the staged packages into the tarballs that are published, and checking each one: its
// name and version, every path its manifest names is in it, no source or workspace: ranges, and
// every Tongue package it depends on within its declared range.

export const TARBALLS = join(OUT, "tarballs");

export interface Packed {
  readonly staged: Staged;
  readonly name: string;
  readonly tarball: string;
  readonly bytes: number;
  readonly files: number;
}

/** The repo's own versions, as `available` for a local pack (the offline kit, `release pack`). */
export const repoVersions = (): Published => new Map(workspaces().map(w => [w.name, new Set([w.version])]));

/** Packs each staged package and checks its tarball. Each Tongue dependency's published range must
 *  be met by a version in `available` (what npm has, for a release) or by a package staged here. */
export function packAll(staged: ReadonlyArray<Staged>, log: (line: string) => void, tarballs = TARBALLS, available: Published = repoVersions()): ReadonlyArray<Packed> {
  rmSync(tarballs, { recursive: true, force: true });
  mkdirSync(tarballs, { recursive: true });
  const versions = new Map<string, ReadonlySet<string>>(available);
  for (const s of staged) versions.set(s.workspace.name, new Set([...versions.get(s.workspace.name) ?? [], s.workspace.version]));
  return staged.map((s) => {
    const { name, version } = s.workspace;
    must(["bun", "pm", "pack", "--destination", tarballs, "--quiet"], { cwd: s.dir });
    const tarball = join(tarballs, tarballName(name, version));
    if (!existsSync(tarball)) throw new ReleaseError(`packing ${name} didn't write ${tarball}`);
    const entries = must(["tar", "-tzf", tarball], { cwd: ROOT, env: { LC_ALL: "C" } }).split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
    const manifest = toJson(JSON.parse(must(["tar", "-xOzf", tarball, "package/package.json"], { cwd: ROOT, env: { LC_ALL: "C" } })));
    if (!isJsonObject(manifest)) throw new ReleaseError(`${tarball}: package.json isn't an object`);
    const problems = check(name, version, entries, manifest, versions);
    if (problems.length > 0) throw new ReleaseError(`${tarballName(name, version)}:\n  ${problems.join("\n  ")}`);
    const packed: Packed = { staged: s, name, tarball, bytes: statSync(tarball).size, files: entries.length };
    log(`  packed ${name.padEnd(28)} ${String(packed.files).padStart(4)} files  ${(packed.bytes / 1024).toFixed(0).padStart(5)} KB`);
    return packed;
  });
}

function check(name: string, version: string, entries: ReadonlyArray<string>, manifest: JsonObject, versions: Published): ReadonlyArray<string> {
  const problems: Array<string> = [];
  const has = new Set(entries);
  const need = (path: string, why: string) => {
    if (!has.has(`package/${path.replace(/^\.\//, "")}`)) problems.push(`${why} ${path} isn't in the tarball`);
  };
  if (text(manifest, "name") !== name) problems.push(`its name is ${text(manifest, "name") ?? "missing"}`);
  if (text(manifest, "version") !== version) problems.push(`its version is ${text(manifest, "version") ?? "missing"}, not ${version}`);
  if (JSON.stringify(manifest).includes("workspace:")) problems.push("a dependency is still a workspace: range");
  need("README.md", "the readme");
  need("LICENSE", "the licence");
  if (text(manifest, "license") !== "MIT") problems.push(`its licence is ${text(manifest, "license") ?? "missing"}, not MIT`);
  const exports = manifest["exports"];
  if (isJsonObject(exports)) {
    for (const [key, target] of Object.entries(exports)) {
      if (typeof target === "string") need(target, `export "${key}"`);
      else if (isJsonObject(target)) for (const [condition, path] of Object.entries(target)) if (typeof path === "string") need(path, `export "${key}" (${condition})`);
    }
  }
  // A listed folder that packed nothing (raster-linux-x64's lib/ before the rasters are built).
  const files = manifest["files"];
  if (Array.isArray(files)) {
    for (const f of files) {
      if (typeof f === "string" && !entries.some((e) => e === `package/${f}` || e.startsWith(`package/${f}/`))) problems.push(`"files" lists ${f}, and nothing of it is in the tarball`);
    }
  }
  for (const [bin, path] of strings(manifest, "bin")) need(path, `the ${bin} command`);
  for (const field of ["main", "types"]) {
    const path = text(manifest, field);
    if (path) need(path, `"${field}"`);
  }
  for (const field of ["dependencies", "optionalDependencies", "peerDependencies"]) {
    for (const [dep, range] of strings(manifest, field)) {
      if (!dep.startsWith(SCOPE + "/")) continue;
      const known = [...versions.get(dep) ?? []];
      if (range === "*" || !known.some(v => Bun.semver.satisfies(v, range)))
        problems.push(field + " requires " + dep + " " + range + ", and neither npm nor this release has one (" + (known.join(", ") || "none") + ")");
    }
  }
  for (const entry of entries) {
    const path = entry.slice("package/".length);
    if (path.startsWith("node_modules/")) problems.push(`it holds ${path}`);
    else if (path.startsWith("src/")) problems.push(`it holds source (${path}); dist/ is what is published`);
    // Template projects are TypeScript on purpose: `tongue init` copies them.
    else if (/\.tsx?$/.test(path) && !path.endsWith(".d.ts") && !path.startsWith("templates/")) problems.push(`it holds TypeScript outside templates/ (${path})`);
  }
  return problems;
}
