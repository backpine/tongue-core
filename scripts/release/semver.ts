import { ReleaseError } from "./workspace.ts";

// The versions a release uses: major.minor.patch, optionally a prerelease `<id>.<n>` (0.2.0-rc.1).

export interface Version {
  readonly major: number;
  readonly minor: number;
  readonly patch: number;
  readonly pre: { readonly id: string; readonly n: number } | null;
}

const PATTERN = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)(?:-([a-z]+)\.(0|[1-9]\d*))?$/;

export function parseVersion(s: string): Version {
  const m = PATTERN.exec(s);
  if (!m) throw new ReleaseError(`"${s}" isn't a version Tongue releases (1.2.3, or 1.2.3-rc.1).`);
  const [, major = "0", minor = "0", patch = "0", id, n] = m;
  return { major: Number(major), minor: Number(minor), patch: Number(patch), pre: id && n ? { id, n: Number(n) } : null };
}

/** The npm dist-tag a version goes out under: prereleases on `next`, releases on `latest`. */
export const distTag = (v: Version): string => (v.pre ? "next" : "latest");
