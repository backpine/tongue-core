import { join } from "node:path";
import { packAll } from "./pack.ts";
import { onNpm } from "./registry.ts";
import { stageAll } from "./stage.ts";
import { forHost, OUT, ReleaseError, strings, workspaces, type Workspace } from "./workspace.ts";

const names = ["@tongue-core/renderer-apple", "@tongue-core/renderer", "@tongue-core/cli"];
const linux = "0.1.0-rc.16";

export function applePackages(all: readonly Workspace[]) {
  const selected = all.filter(w => names.includes(w.name));
  if (selected.map(w => w.name).join() !== names.join())
    throw new ReleaseError("Expected Apple backend, discovery host and CLI in dependency order");
  return selected;
}

// The split Linux media package and the next SDK are independent releases.
// Keep this manifest adjustment local to this release's staging directory.
export function appleManifest(w: Workspace): Workspace {
  if (!["renderer", "cli"].includes(w.short)) return w;
  const dependencies = Object.fromEntries(strings(w.manifest, "dependencies"));
  dependencies["@tongue-core/sdk"] = "^0.1.0-rc.15";
  const optionalDependencies = Object.fromEntries(strings(w.manifest, "optionalDependencies"));
  if (w.short === "renderer") {
    delete optionalDependencies["@tongue-core/media-linux-x64"];
    optionalDependencies["@tongue-core/renderer-amd"] = "^" + linux;
    optionalDependencies["tongue-linux-runtime"] = "npm:@tongue-core/renderer@" + linux;
  }
  return { ...w, manifest: { ...w.manifest, dependencies, optionalDependencies } };
}

export async function packApple(log: (line: string) => void) {
  if (process.platform !== "darwin" || process.arch !== "arm64") throw new ReleaseError("Requires Apple silicon");
  const all = forHost(workspaces()).map(appleManifest);
  applePackages(all);
  const published = new Map<string, string>();
  const required: readonly [string, string][] = [
    ["@tongue-core/sdk", "0.1.0-rc.15"], ["@tongue-core/engine", "0.1.0-rc.15"],
    ["@tongue-core/film", "0.1.0-rc.15"], ["@tongue-core/renderer-amd", linux],
    ["@tongue-core/renderer-cpu", "0.1.0-rc.15"], ["@tongue-core/renderer", linux],
  ];
  for (const [name, version] of required) {
    if (!(await onNpm(name))?.versions.has(version))
      throw new ReleaseError("Missing published dependency " + name + "@" + version);
    published.set(name, version);
  }
  const out = join(OUT, "apple");
  const staged = stageAll(all, log, out).filter(s => names.includes(s.workspace.name));
  return packAll(staged, log, join(out, "tarballs"), all, published);
}
