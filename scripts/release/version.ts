import { join } from "node:path";
import { bumpVersion, compareVersions, formatVersion, isBump, parseVersion } from "./semver.ts";
import { must } from "./shell.ts";
import { ReleaseError, ROOT, rootManifest, workspaces, writeJson, type Json } from "./workspace.ts";

// Setting the one version every published package shares: the root package.json and each
// package's. Tongue packages depend on each other as workspace:*, so nothing else changes here;
// packing writes the exact version into each tarball.

/** `to` is a bump (major, minor, patch, rc, release) or an exact version above the current one
 *  (`force` allows one that isn't: a first release candidate below a version never published). */
export function setVersion(to: string, startRc: boolean, force: boolean): { readonly from: string; readonly to: string } {
  const root = rootManifest();
  const current = parseVersion(typeof root["version"] === "string" ? root["version"] : "");
  const next = isBump(to) ? bumpVersion(current, to, startRc) : parseVersion(to);
  if (!isBump(to) && startRc) throw new ReleaseError("--rc goes with a bump (patch, minor, major), not an exact version.");
  if (compareVersions(next, current) <= 0 && !force) throw new ReleaseError(`${formatVersion(next)} isn't after ${formatVersion(current)} (--force sets it anyway, if ${formatVersion(current)} was never published).`);
  const version = formatVersion(next);
  const all = workspaces();
  writeJson(join(ROOT, "package.json"), withVersion(root, version));
  for (const w of all) writeJson(w.manifestPath, withVersion(w.manifest, version));
  // The lockfile records each workspace's version.
  must(["bun", "install"], { cwd: ROOT });
  return { from: formatVersion(current), to: version };
}

const withVersion = (manifest: Readonly<Record<string, Json>>, version: string): Json => {
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(manifest)) out[k] = k === "version" ? version : v;
  return out;
};
