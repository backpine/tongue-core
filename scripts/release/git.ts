import { must, run } from "./shell.ts";
import { ROOT } from "./workspace.ts";

// The git a release depends on. Releases happen from `main`, level with `origin/main`, with
// nothing uncommitted: git is the only thing that carries versions and native payloads between
// machines, and each published version is tagged at the commit it came from.

export const git = (...args: ReadonlyArray<string>): string => must(["git", ...args], { cwd: ROOT });

export interface Sync {
  readonly branch: string;
  /** `git status --porcelain` lines. */
  readonly dirty: ReadonlyArray<string>;
  /** Commits here that origin/main doesn't have, and the reverse. Null without an origin/main. */
  readonly ahead: number | null;
  readonly behind: number | null;
}

/** Where this checkout stands. Fetches origin first unless `fetch` is false. */
export function sync(fetch = true): Sync {
  if (fetch) run(["git", "fetch", "--quiet", "--tags", "origin"], { cwd: ROOT });
  const branch = git("branch", "--show-current");
  const dirty = git("status", "--porcelain").split("\n").filter(Boolean);
  const counts = run(["git", "rev-list", "--left-right", "--count", "HEAD...origin/main"], { cwd: ROOT });
  const [ahead, behind] = counts.code === 0 ? counts.out.split(/\s+/).map(Number) : [];
  return { branch, dirty, ahead: ahead ?? null, behind: behind ?? null };
}

export function describeSync(s: Sync): string {
  const where = s.ahead === null || s.behind === null ? "no origin/main"
    : s.ahead === 0 && s.behind === 0 ? "level with origin/main"
    : [s.ahead ? s.ahead + " ahead of" : "", s.behind ? s.behind + " behind" : ""].filter(Boolean).join(", ") + " origin/main";
  return `${s.branch || "(detached)"}, ${where}, ${s.dirty.length ? s.dirty.length + " uncommitted change(s)" : "clean"}`;
}

/** Why this checkout can't publish, or null when it can. */
export function publishBlocker(s: Sync): string | null {
  if (s.branch !== "main") return "Switch to main: releases are versioned and tagged on main.";
  if (s.dirty.length) return "Commit or discard your changes first (git status): a release publishes what is committed.";
  if (s.behind === null || s.ahead === null) return "There is no origin/main to compare with.";
  if (s.behind) return `Pull first: origin/main has ${s.behind} commit(s) this checkout doesn't.`;
  return null; // Commits ahead of origin/main are fine: the release pushes main before it publishes.
}

export const tagFor = (name: string, version: string): string => name + "@" + version;

/** Whether a tag exists in this checkout (sync fetches origin's tags). */
export const hasTag = (tag: string): boolean =>
  run(["git", "show-ref", "--verify", "--quiet", "refs/tags/" + tag], { cwd: ROOT }).code === 0;

/** Whether a tag exists here or on origin. */
export function tagExists(tag: string): boolean {
  return hasTag(tag) || git("ls-remote", "--tags", "origin", "refs/tags/" + tag) !== "";
}

/** Commits since a local tag that touch any of the paths; null when the tag isn't here. */
export function commitsSince(tag: string, paths: ReadonlyArray<string>): number | null {
  if (!hasTag(tag)) return null;
  return Number(git("rev-list", "--count", tag + "..HEAD", "--", ...paths));
}
