import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

// The monorepo as a release sees it: the packages that are published (packages/* not marked
// private), their independent versions and the order
// they go out in (each after the packages it depends on).

export const ROOT = join(import.meta.dir, "../..");
/** Everything a release writes: the staged packages, their tarballs, the install check. */
export const OUT = join(ROOT, "dist/release");
export const SCOPE = "@tongue-core";

export class ReleaseError extends Error {}

export type Json = null | boolean | number | string | ReadonlyArray<Json> | JsonObject;
export interface JsonObject {
  readonly [key: string]: Json;
}

/** `value` checked to be JSON all the way down (what JSON.parse returns, now typed). */
export function toJson(value: unknown): Json {
  if (value === null || typeof value === "boolean" || typeof value === "number" || typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(toJson);
  if (typeof value === "object") {
    const out: Record<string, Json> = {};
    for (const [k, v] of Object.entries(value)) out[k] = toJson(v);
    return out;
  }
  throw new ReleaseError(`not JSON: ${String(value)}`);
}

export const isJsonObject = (v: Json | undefined): v is JsonObject => typeof v === "object" && v !== null && !Array.isArray(v);

export function readJsonObject(path: string): JsonObject {
  const value = toJson(JSON.parse(readFileSync(path, "utf8")));
  if (!isJsonObject(value)) throw new ReleaseError(`${path} is not a JSON object`);
  return value;
}

export const writeJson = (path: string, value: Json): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);

export const text = (o: JsonObject, key: string): string | null => {
  const v = o[key];
  return typeof v === "string" ? v : null;
};

/** A manifest's map of names to strings (dependencies, exports, bin), or empty. */
export function strings(o: JsonObject, key: string): ReadonlyMap<string, string> {
  const v = o[key];
  const out = new Map<string, string>();
  if (isJsonObject(v)) for (const [k, s] of Object.entries(v)) if (typeof s === "string") out.set(k, s);
  return out;
}

export interface Workspace {
  /** The folder under packages/ ("film"). */
  readonly short: string;
  readonly dir: string;
  readonly manifestPath: string;
  readonly manifest: JsonObject;
  readonly name: string;
  readonly version: string;
  /** The other published packages it depends on (dependencies, optional and peer). */
  readonly internal: ReadonlyArray<string>;
}

const DEPENDENCY_FIELDS = ["dependencies", "optionalDependencies", "peerDependencies"];

/** The published packages, each after everything it depends on (ties by name). */
export function workspaces(mode: "public" | "native" = "public", manifests = ROOT): ReadonlyArray<Workspace> {
  const found = readdirSync(join(ROOT, "packages"))
    .map((short) => ({ short, dir: join(ROOT, "packages", short), manifestPath: join(manifests, "packages", short, "package.json") }))
    .filter((w) => existsSync(w.manifestPath))
    .map((w) => ({ ...w, manifest: readJsonObject(w.manifestPath) }))
    .filter((w) => w.manifest["private"] !== true)
    .map((w) => {
      // The offline kit supplies pinned archives instead of installing backends
      // into node_modules. The npm host uses normal package dependencies.
      if (mode === "native" && w.short === "renderer") {
        const optionalDependencies = Object.fromEntries([...strings(w.manifest, "optionalDependencies")]
          .filter(([name]) => !name.startsWith("@tongue-core/renderer-")));
        return { ...w, manifest: { ...w.manifest, optionalDependencies, tongueCatalog: true } };
      }
      if (mode !== "native" || w.short !== "cli") return w;
      const runtime = strings(w.manifest, "optionalDependencies").get("@tongue-core/renderer");
      if (!runtime) throw new ReleaseError("CLI needs a renderer compatibility range");
      const dependencies = { ...Object.fromEntries(strings(w.manifest, "dependencies")), "@tongue-core/renderer": runtime };
      return { ...w, manifest: { ...w.manifest, dependencies, optionalDependencies: {}, private: true } };
    });
  const names = new Set(found.map((w) => text(w.manifest, "name") ?? ""));
  const all = found.map((w): Workspace => {
    const name = text(w.manifest, "name");
    const version = text(w.manifest, "version");
    if (!name || !version) throw new ReleaseError(`${w.manifestPath} needs a name and a version`);
    if (!name.startsWith(`${SCOPE}/`)) throw new ReleaseError(`${name} is outside ${SCOPE}; every published package is in the scope.`);
    const internal = new Set<string>();
    for (const field of DEPENDENCY_FIELDS) for (const dep of strings(w.manifest, field).keys()) if (names.has(dep)) internal.add(dep);
    return { ...w, name, version, internal: [...internal].sort() };
  });
  return dependencyOrder(all);
}

function dependencyOrder(all: ReadonlyArray<Workspace>): ReadonlyArray<Workspace> {
  const byName = new Map(all.map((w) => [w.name, w]));
  const done = new Set<string>();
  const visiting = new Set<string>();
  const out: Array<Workspace> = [];
  const visit = (w: Workspace, path: ReadonlyArray<string>) => {
    if (done.has(w.name)) return;
    if (visiting.has(w.name)) throw new ReleaseError(`the packages depend on each other in a circle: ${[...path, w.name].join(" → ")}`);
    visiting.add(w.name);
    for (const dep of w.internal) {
      const d = byName.get(dep);
      if (d) visit(d, [...path, w.name]);
    }
    visiting.delete(w.name);
    done.add(w.name);
    out.push(w);
  };
  for (const w of [...all].sort((a, b) => a.name.localeCompare(b.name))) visit(w, []);
  return out;
}

/** "@tongue-core/film" at 0.1.0 → "tongue-core-film-0.1.0.tgz" (what packing names it). */
export const tarballName = (name: string, version: string): string => `${name.replace(/^@/, "").replace("/", "-")}-${version}.tgz`;

export const shortName = (name: string): string => basename(name);

// A native kit or local consumer only needs this platform's artifacts.
// The publishing build still stages all platforms and validates every range.
export function forHost(packages: readonly Workspace[]) {
  return packages.filter(({ manifest }) => {
    const os = manifest["os"], cpu = manifest["cpu"];
    return (!Array.isArray(os) || os.includes(process.platform)) && (!Array.isArray(cpu) || cpu.includes(process.arch));
  });
}
