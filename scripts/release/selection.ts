import { onNpm } from "./registry.ts";
import { DEPENDENCY_FIELDS, forHost, ReleaseError, SCOPE, strings, type Workspace } from "./workspace.ts";

export type Published = ReadonlyMap<string, ReadonlySet<string>>;

export async function registry(all: readonly Workspace[]) {
  const versions = new Map<string, ReadonlySet<string>>();
  await Promise.all(all.map(async w => {
    versions.set(w.name, (await onNpm(w.name))?.versions ?? new Set());
  }));
  return versions;
}

export function newest(versions: Published, name: string, range?: string) {
  return [...versions.get(name) ?? []].filter(v => !range || Bun.semver.satisfies(v, range))
    .sort((a, b) => Bun.semver.order(b, a))[0];
}

// For the first split release, Linux media still lives inside the published
// Linux-only host. Stop using that alias as soon as the standalone package ships.
function linuxMedia(w: Workspace, available: ReadonlyMap<string, string>, published: Published): Workspace {
  const media = "@tongue-core/media-linux-x64";
  const optionalDependencies = Object.fromEntries(strings(w.manifest, "optionalDependencies"));
  if (w.short !== "renderer" || !optionalDependencies[media] || available.has(media) || published.get(media)?.size) return w;
  const legacy = "0.1.0-rc.16";
  if (!published.get(w.name)?.has(legacy)) return w;
  delete optionalDependencies[media];
  optionalDependencies["tongue-linux-runtime"] = "npm:" + w.name + "@" + legacy;
  return { ...w, manifest: { ...w.manifest, optionalDependencies } };
}

// Resolve against earlier packages in dependency order, then registry versions.
// Even optional platform packages need a working install on their own platform.
export function select(all: readonly Workspace[], published: Published, local = forHost(all)) {
  const eligible = new Set(local.map(w => w.name));
  const selected: Workspace[] = [];
  const deferred = new Map<string, string>();
  const available = new Map<string, string>();
  for (const original of all) {
    const { name, version } = original;
    if (published.get(name)?.has(version)) continue;
    if (!eligible.has(name)) {
      deferred.set(name, "requires " + [original.manifest["os"], original.manifest["cpu"]].join(" "));
      continue;
    }
    const w = linuxMedia(original, available, published);
    const missing: string[] = [];
    const resolved = new Map<string, string>();
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dep, spec] of strings(w.manifest, field)) {
        if (!dep.startsWith(SCOPE + "/")) continue;
        const range = spec.replace(/^workspace:/, "");
        const actual = available.get(dep) ?? newest(published, dep, range);
        if (!actual || !Bun.semver.satisfies(actual, range)) missing.push(dep + " " + range);
        else resolved.set(dep, actual);
      }
    }
    if (missing.length) {
      deferred.set(name, "waiting for " + missing.join(", "));
      continue;
    }
    const latest = newest(published, name);
    if (latest && Bun.semver.order(latest, version) > 0)
      throw new ReleaseError(name + " is behind npm (" + latest + "). Update the checkout before publishing.");
    for (const [dep, actual] of resolved) available.set(dep, actual);
    available.set(name, version);
    selected.push(w);
  }
  return { selected, deferred, available };
}

// Compile the JS dependency declarations needed by tsc without requiring
// native payloads for anything outside this release.
export function buildInputs(all: readonly Workspace[], selected: readonly Workspace[]) {
  const byName = new Map(selected.map(w => [w.name, w]));
  const needed = new Set(byName.keys());
  for (const w of [...all].reverse()) {
    if (needed.has(w.name)) for (const dep of w.internal) needed.add(dep);
  }
  return all.filter(w => byName.has(w.name) || (needed.has(w.name) && !w.manifest["os"]))
    .map(w => byName.get(w.name) ?? w);
}
