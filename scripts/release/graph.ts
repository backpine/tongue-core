import { existsSync } from "node:fs";
import { join } from "node:path";
import { isJsonObject, nativeOf, readJsonObject, ReleaseError, ROOT, strings, text, type JsonObject, type Native } from "./workspace.ts";

// Every workspace in the repo (published packages and private apps) and how they use each other,
// for deciding what to test. A change to a workspace can break everything that uses it, so the
// tests to run are the changed workspaces and everything above them ("the chain"). Unlike the
// publish order, devDependencies count here: a platform package's hardware tests exercise the
// renderer and CLI it lists as devDependencies, so a renderer change pulls those tests in.

export interface Member {
  readonly name: string;
  /** Its folder, relative to the repo root: "packages/cli", "apps/demo". */
  readonly path: string;
  readonly manifest: JsonObject;
  /** The workspaces it uses, devDependencies included. */
  readonly uses: ReadonlyArray<string>;
  readonly native: Native | null;
  readonly private: boolean;
}

const FIELDS = ["dependencies", "optionalDependencies", "peerDependencies", "devDependencies"];

/** The root package.json's workspace folders, each with a package.json. */
export function members(root: string = ROOT): ReadonlyArray<Member> {
  const rootManifest = readJsonObject(join(root, "package.json"));
  const patterns = rootManifest["workspaces"];
  if (!Array.isArray(patterns)) throw new ReleaseError("the root package.json lists no workspaces");
  const found: Array<{ readonly path: string; readonly manifest: JsonObject }> = [];
  for (const pattern of patterns) {
    if (typeof pattern !== "string") continue;
    for (const manifestPath of new Bun.Glob(pattern + "/package.json").scanSync({ cwd: root })) {
      const normalized = manifestPath.replaceAll("\\", "/");
      const path = normalized.slice(0, -"/package.json".length);
      found.push({ path, manifest: readJsonObject(join(root, manifestPath)) });
    }
  }
  const names = new Set(found.map(f => text(f.manifest, "name") ?? ""));
  return found.map(({ path, manifest }) => {
    const name = text(manifest, "name");
    if (!name) throw new ReleaseError(`${path}/package.json has no name`);
    const uses = new Set<string>();
    for (const field of FIELDS) for (const dep of strings(manifest, field).keys()) if (names.has(dep) && dep !== name) uses.add(dep);
    return { name, path, manifest, uses: [...uses].sort(), native: nativeOf(manifest), private: manifest["private"] === true };
  }).sort((a, b) => a.path.localeCompare(b.path));
}

/** The named workspaces and every workspace that uses any of them, directly or through others. */
export function dependents(names: Iterable<string>, all: ReadonlyArray<Member>): ReadonlySet<string> {
  const users = new Map<string, Array<string>>();
  for (const m of all) for (const dep of m.uses) users.set(dep, [...users.get(dep) ?? [], m.name]);
  const out = new Set<string>();
  const queue = [...names];
  for (let next = queue.shift(); next !== undefined; next = queue.shift()) {
    if (out.has(next)) continue;
    out.add(next);
    queue.push(...users.get(next) ?? []);
  }
  return out;
}

/** The workspaces a set of changed files (repo-relative) belongs to: the workspace whose folder
 *  holds the file, and every platform package that builds its payload from it (crates/, build
 *  scripts in another package). Files outside every workspace (scripts/, tools/, docs) own none. */
export function owners(files: Iterable<string>, all: ReadonlyArray<Member>): ReadonlySet<string> {
  const out = new Set<string>();
  const within = (file: string, path: string) => file === path || file.startsWith(path + "/");
  for (const raw of files) {
    const file = raw.replaceAll("\\", "/");
    for (const m of all) {
      if (within(file, m.path) || m.native?.inputs.some(input => within(file, input))) out.add(m.name);
    }
  }
  return out;
}

/** How a workspace's tests run: its "test" script, or `bun test` when it has a test/ folder. */
export function testCommand(m: Member, root: string = ROOT): ReadonlyArray<string> | null {
  const scripts = m.manifest["scripts"];
  if (isJsonObject(scripts) && typeof scripts["test"] === "string") return ["bun", "run", "test"];
  return existsSync(join(root, m.path, "test")) ? ["bun", "test"] : null;
}
