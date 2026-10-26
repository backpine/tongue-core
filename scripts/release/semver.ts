import { ReleaseError } from "./workspace.ts";

// The versions a release uses: major.minor.patch, optionally a prerelease `<id>.<n>` (0.2.0-rc.1).
// Bumps follow npm's rules, so `patch` from 0.2.0-rc.3 is 0.2.0 (the release the rcs led up to).

export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: { readonly id: string; readonly n: number } | null;
}

export type Bump = "major" | "minor" | "patch" | "rc" | "release";
export const BUMPS: ReadonlyArray<Bump> = ["major", "minor", "patch", "rc", "release"];
export const isBump = (s: string): s is Bump => BUMPS.some((b) => b === s);

const PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-z]+)\.(0|[1-9]\d*))?$/;

export function parseVersion(s: string): Version {
  const m = PATTERN.exec(s);
  if (!m) throw new ReleaseError(`"${s}" isn't a version Tongue releases (1.2.3, or 1.2.3-rc.1).`);
  const [, major = "0", minor = "0", patch = "0", id, n] = m;
  return { major: Number(major), minor: Number(minor), patch: Number(patch), pre: id && n ? { id, n: Number(n) } : null };
}

export const formatVersion = (v: Version): string => `${v.major}.${v.minor}.${v.patch}${v.pre ? `-${v.pre.id}.${v.pre.n}` : ""}`;

/** Negative when a comes first, as semver orders them (a prerelease before its release). */
export function compareVersions(a: Version, b: Version): number {
  const core = a.major - b.major || a.minor - b.minor || a.patch - b.patch;
  if (core !== 0) return core;
  if (!a.pre || !b.pre) return (a.pre ? -1 : 0) - (b.pre ? -1 : 0);
  return a.pre.id === b.pre.id ? a.pre.n - b.pre.n : a.pre.id < b.pre.id ? -1 : 1;
}

/** The version after `current`. `rc` starts a release candidate of the bumped version instead
 *  (patch --rc from 0.1.0 is 0.1.1-rc.1); the bump `rc` alone counts up the one in progress. */
export function bumpVersion(current: Version, bump: Bump, startRc: boolean): Version {
  if (startRc && current.pre) throw new ReleaseError(`${formatVersion(current)} is already a prerelease: \`version rc\` counts it up, \`version release\` finishes it.`);
  switch (bump) {
    case "rc":
      if (!current.pre) throw new ReleaseError(`${formatVersion(current)} isn't a prerelease: start one with \`version patch --rc\` (or minor, major).`);
      return { ...current, pre: { id: current.pre.id, n: current.pre.n + 1 } };
    case "release":
      if (!current.pre) throw new ReleaseError(`${formatVersion(current)} is already a release.`);
      return { ...current, pre: null };
    case "patch":
    case "minor":
    case "major": {
      const next = current.pre ? finishOrBump(current, bump) : increment(current, bump);
      return startRc ? { ...next, pre: { id: "rc", n: 1 } } : next;
    }
  }
}

const increment = (v: Version, bump: "major" | "minor" | "patch"): Version =>
  bump === "major" ? { major: v.major + 1, minor: 0, patch: 0, pre: null }
  : bump === "minor" ? { major: v.major, minor: v.minor + 1, patch: 0, pre: null }
  : { major: v.major, minor: v.minor, patch: v.patch + 1, pre: null };

/** npm's rule for a prerelease: when it already leads up to that kind of release, finish it. */
function finishOrBump(v: Version, bump: "major" | "minor" | "patch"): Version {
  const finished: Version = { ...v, pre: null };
  if (bump === "patch") return finished;
  if (bump === "minor") return v.patch === 0 ? finished : increment(v, "minor");
  return v.minor === 0 && v.patch === 0 ? finished : increment(v, "major");
}

/** The npm dist-tag a version goes out under: prereleases on `next`, releases on `latest`. */
export const distTag = (v: Version): string => (v.pre ? "next" : "latest");
