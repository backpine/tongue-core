import { describeState, type NativeState } from "./native.ts";
import { newest, type Published } from "./registry.ts";
import { DEPENDENCY_FIELDS, ReleaseError, resolveRange, SCOPE, strings, type Workspace } from "./workspace.ts";

// What a release publishes. Git holds the versions and npm holds what's published: a package is
// pending when its version in the repo isn't on npm. A pending package publishes when
//   - every Tongue package it depends on is on npm in the published range, or publishes first
//     in the same run (ranges are resolved as staging writes them, see resolveRange), and
//   - for a platform package, its committed payload is ready: built from the current source,
//     and those bytes passed their hardware tests (untested is allowed with --skip-hw).
// Anything else is held, with the reason and what to do. No machine is special: a platform
// package's payload is built and tested on its own host and committed, and then any machine
// can publish it.

export interface PlanOptions {
  /** Publish only these (full or short names), plus any unpublished packages they need. */
  readonly only?: ReadonlyArray<string>;
  /** Allow platform payloads that are built from the current source but not hardware-tested. */
  readonly skipHw?: boolean;
}

export interface Plan {
  /** In dependency order. */
  readonly publish: ReadonlyArray<Workspace>;
  /** Pending, but not publishable yet: name → why, and what to do. */
  readonly hold: ReadonlyMap<string, string>;
  /** Pending, and left for another release because `only` didn't ask for them. */
  readonly skipped: ReadonlyArray<string>;
  /** Platform packages in `publish` going out without their hardware tests (skipHw). */
  readonly untested: ReadonlyArray<string>;
}

const full = (name: string): string => (name.startsWith("@") ? name : SCOPE + "/" + name);

/** The plan for `packages` (in dependency order, with the versions to publish) against npm.
 *  `native` is asked only about pending platform packages. */
export function planRelease(packages: ReadonlyArray<Workspace>, published: Published,
  native: (w: Workspace) => NativeState, options: PlanOptions = {}): Plan {
  const byName = new Map(packages.map(w => [w.name, w]));
  for (const w of packages) {
    const latest = newest(published, w.name);
    if (latest && Bun.semver.order(latest, w.version) > 0)
      throw new ReleaseError(`${w.name} is ${w.version} here, and npm has ${latest}. Pull before releasing.`);
  }
  const isPending = (w: Workspace) => !published.get(w.name)?.has(w.version);
  const wanted = new Set<string>();
  if (options.only?.length) {
    const queue = options.only.map(full);
    for (const name of queue) {
      const w = byName.get(name);
      if (!w) throw new ReleaseError(`${name} isn't a published package in this repo`);
      if (!isPending(w)) throw new ReleaseError(`${name}@${w.version} is already on npm. Record a change with \`bun run change\` to release it again.`);
    }
    for (let name = queue.shift(); name !== undefined; name = queue.shift()) {
      if (wanted.has(name)) continue;
      wanted.add(name);
      for (const dep of byName.get(name)?.internal ?? []) {
        const d = byName.get(dep);
        if (d && isPending(d)) queue.push(dep);
      }
    }
  } else for (const w of packages) if (isPending(w)) wanted.add(w.name);

  const publish: Array<Workspace> = [];
  const hold = new Map<string, string>();
  const skipped: Array<string> = [];
  const untested: Array<string> = [];
  const going = new Set<string>();
  for (const w of packages) {
    if (!isPending(w)) continue;
    if (!wanted.has(w.name)) {
      skipped.push(w.name);
      continue;
    }
    const reasons: Array<string> = [];
    if (w.native) {
      const state = native(w);
      if (state.kind === "untested" && options.skipHw) untested.push(w.name);
      else if (state.kind !== "ready") reasons.push(describeState(w, state) + (state.kind === "untested" ? ", or release with --skip-hw" : ""));
    }
    for (const field of DEPENDENCY_FIELDS) {
      for (const [dep, spec] of strings(w.manifest, field)) {
        const d = byName.get(dep);
        if (!d) continue;
        const range = resolveRange(spec, d.version);
        const inRun = going.has(dep) && Bun.semver.satisfies(d.version, range);
        if (inRun || newest(published, dep, range)) continue;
        const why = hold.get(dep);
        reasons.push(`needs ${dep} ${range}` + (why ? `, which is held (${why})` : wanted.has(dep) || isPending(d) ? ", which isn't on npm yet" : ", which npm doesn't have"));
      }
    }
    if (reasons.length) hold.set(w.name, reasons.join("; "));
    else {
      going.add(w.name);
      publish.push(w);
    }
  }
  return { publish, hold, skipped, untested };
}
