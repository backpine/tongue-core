// Publishing Tongue's packages to npm. RELEASING.md describes the lifecycle; this is its tool.
//
//   bun run status                      what is pending, what would publish, what is held and why
//   bun run release [packages…]         version, test the chain, pack, install, push main, publish, tag
//            [--dry-run] [--skip-hw] [--yes] [--otp <code>]
//   bun run release pack [packages…]    tarballs of the current versions, to try in another project
//   bun run release smoke [--no-browser] [--keep]   the packages as installed (part of verify --e2e)
//
// Git holds versions and native payloads; npm holds what is published. Any machine can run any of
// these: a platform package's payload is built and hardware-tested on its own host and committed.
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { checkInstall } from "./release/consumer.ts";
import { commitsSince, describeSync, git, hasTag, publishBlocker, sync, tagExists, tagFor } from "./release/git.ts";
import { describeState, nativeState, type NativeState } from "./release/native.ts";
import { packAll, TARBALLS, type Packed } from "./release/pack.ts";
import { planRelease, type Plan } from "./release/plan.ts";
import { newest, npmUser, onNpm, REGISTRY, registry, type Published } from "./release/registry.ts";
import { distTag, parseVersion } from "./release/semver.ts";
import { attached, must } from "./release/shell.ts";
import { smoke } from "./release/smoke.ts";
import { stageAll, stagingSet, versionsOf } from "./release/stage.ts";
import { proposals, type Bump } from "./release/versions.ts";
import { forHost, HOST, OUT, ReleaseError, ROOT, SCOPE, workspaces, writeJson, type Workspace } from "./release/workspace.ts";

const USAGE = `bun run status
  What is pending, what a release would publish from here, what is held and why.
bun run release [packages…] [--dry-run] [--skip-hw] [--yes] [--otp <code>]
  Apply the pending Changesets, test the chain, pack and install the tarballs, push main and
  publish every pending package that is ready (or only the named ones and what they need).
    --dry-run   everything except committing, pushing and publishing; nothing changes
    --skip-hw   allow platform payloads that haven't passed their hardware tests, and don't
                run hardware tests here (each such tag says so)
    --yes       don't ask before publishing
    --otp       a one-time password, if npm asks for one instead of a browser approval
bun run release pack [packages…]
  Tarballs of the current versions in dist/release/tarballs, to install in another project.`;

const short = (name: string) => name.replace(SCOPE + "/", "");
const pad = (s: string, n: number) => s.padEnd(Math.max(n, s.length + 1));

/** The publish plan with every pending platform package's native state, computed once. */
function planWith(proposed: ReadonlyArray<Workspace>, published: Published, options: Parameters<typeof planRelease>[3]) {
  const states = new Map<string, NativeState>();
  const state = (w: Workspace) => {
    const known = states.get(w.name);
    if (known) return known;
    const s = nativeState(w);
    states.set(w.name, s);
    return s;
  };
  return { plan: planRelease(proposed, published, state, options), state };
}

function printPlan(plan: Plan, releases: ReadonlyArray<Bump>): void {
  for (const r of releases) console.log(`  bump     ${r.name} ${r.previous ?? "new"} → ${r.version}`);
  for (const w of plan.publish) console.log(`  publish  ${w.name}@${w.version} (${distTag(parseVersion(w.version))})` +
    (plan.untested.includes(w.name) ? "  without hardware tests" : ""));
  for (const [name, why] of plan.hold) console.log(`  hold     ${name}: ${why}`);
  for (const name of plan.skipped) console.log(`  later    ${name} (not asked for)`);
}

async function status(): Promise<void> {
  const s = sync();
  const user = npmUser();
  const { proposed, releases } = await proposals();
  const npmTags = new Map<string, ReadonlyMap<string, string>>();
  const [published] = await Promise.all([
    registry(proposed.map(w => w.name)),
    ...proposed.map(async w => npmTags.set(w.name, (await onNpm(w.name))?.tags ?? new Map())),
  ]);
  const { plan, state } = planWith(proposed, published, {});
  const blocker = publishBlocker(s);
  console.log(`Tongue release status on ${HOST}`);
  console.log(`  git  ${describeSync(s)}` + (blocker ? `\n       ${blocker}` : ""));
  console.log(`  npm  ${user ? "logged in as " + user : "not logged in: run npm login before publishing"}`);
  console.log(releases.length ? "\nChangesets (applied by the next release):" : "\nChangesets: none pending (bun run change records one)");
  for (const r of releases) console.log(`  ${pad(r.name, 34)} ${r.previous ?? "new"} → ${r.version}`);

  console.log(`\n  ${pad("package", 34)}${pad("version", 15)}${pad("npm latest", 15)}next release`);
  const going = new Set(plan.publish.map(w => w.name));
  for (const w of proposed) {
    const latest = npmTags.get(w.name)?.get("latest") ?? newest(published, w.name) ?? "—";
    const what = published.get(w.name)?.has(w.version)
      ? "published" + (hasTag(tagFor(w.name, w.version)) ? "" : `, but untagged: git tag -a ${tagFor(w.name, w.version)} <its commit>`)
      : going.has(w.name) ? "publish" + (plan.untested.includes(w.name) ? " (untested)" : "")
      : plan.hold.has(w.name) ? "held: " + (plan.hold.get(w.name) ?? "") : "pending";
    console.log(`  ${pad(w.name, 34)}${pad(w.version, 15)}${pad(latest, 15)}${what}`);
  }

  console.log("\nNative payloads (committed; any machine publishes a ready one):");
  for (const w of proposed.filter(w => w.native)) console.log(`  ${pad(short(w.name), 18)} ${describeState(w, state(w))}`);

  const changed = unreleased(proposed, releases);
  if (changed.size) console.log("\nChanged since their last release, with no changeset (bun run change):\n" +
    [...changed].map(([name, why]) => `  ${pad(name, 34)} ${why}`).join("\n"));
}

/** Packages whose shipped files (their folder less tests, and their native inputs) changed since
 *  the tag of their current version, with no pending changeset: name → "n commit(s) since <tag>". */
function unreleased(proposed: ReadonlyArray<Workspace>, releases: ReadonlyArray<Bump>): ReadonlyMap<string, string> {
  const current = new Map(workspaces().map(w => [w.name, w.version]));
  const bumped = new Set(releases.map(r => r.name));
  const out = new Map<string, string>();
  for (const w of proposed) {
    const version = current.get(w.name);
    if (!version || bumped.has(w.name)) continue;
    const tag = tagFor(w.name, version);
    const folder = "packages/" + w.short;
    const n = commitsSince(tag, [folder, ":(exclude)" + folder + "/test", ":(exclude)" + folder + "/CHANGELOG.md", ...w.native?.inputs ?? []]);
    if (n) out.set(w.name, `${n} commit(s) since ${tag}`);
  }
  return out;
}

function applyVersions(): void {
  console.log(must(["node_modules/.bin/changeset", "version"], { cwd: ROOT }));
  console.log(must(["bun", "install", "--ignore-scripts"], { cwd: ROOT }));
}

function commitVersions(): void {
  const files = git("ls-files", "--modified", "--others", "--exclude-standard").split("\n").filter(Boolean);
  const deleted = git("ls-files", "--deleted").split("\n").filter(Boolean);
  const allowed = /^(?:bun\.lock|\.changeset\/[^/]+\.(?:md|json)|(?:(?:packages|apps(?:\/prototypes)?)\/[^/]+\/)?(?:package\.json|CHANGELOG\.md))$/;
  if (!files.length || [...files, ...deleted].some(file => !allowed.test(file)) || git("diff", "--cached", "--name-only"))
    throw new ReleaseError("Unexpected changes while versioning. Review git status before retrying.");
  git("add", "--all", "--", ...new Set([...files, ...deleted]));
  git("diff", "--cached", "--check");
  git("commit", "-m", "Version packages for npm release\n\nApplied the pending Changesets with `bun run release`.");
}

async function release(names: ReadonlyArray<string>, flags: ReadonlySet<string>, otp: string | undefined): Promise<void> {
  const dry = flags.has("--dry-run");
  const skipHw = flags.has("--skip-hw");
  const s = sync();
  const blocker = publishBlocker(s);
  if (blocker && !dry) throw new ReleaseError(blocker);
  const head = git("rev-parse", "HEAD");
  const user = npmUser();
  if (!user && !dry) throw new ReleaseError("Sign in with `npm login` first.");
  const { proposed, releases } = await proposals();
  const published = await registry(proposed.map(w => w.name));
  const { plan } = planWith(proposed, published, { only: names, skipHw });
  console.log(`Release plan on ${HOST} (${describeSync(s)})`);
  if (blocker) console.log(`  note     ${blocker} A dry run goes ahead.`);
  printPlan(plan, releases);
  const changed = unreleased(proposed, releases);
  const going = new Set(plan.publish.map(w => w.name));
  for (const [name, why] of changed) {
    const users = plan.publish.filter(w => w.internal.includes(name)).map(w => short(w.name));
    if (users.length && !going.has(name)) console.log(`  note     ${name} changed (${why}) with no changeset: ${users.join(", ")} will use its published version`);
  }
  mkdirSync(OUT, { recursive: true });
  writeJson(join(OUT, "plan.json"), {
    host: HOST, head, bumps: releases.map(r => ({ ...r })), publish: plan.publish.map(w => ({ name: w.name, version: w.version })),
    hold: Object.fromEntries(plan.hold), untested: [...plan.untested],
  });
  if (!going.size) return console.log(plan.hold.size ? "Nothing is ready to publish." : "Nothing to publish.");
  if (!dry) {
    for (const w of plan.publish) if (tagExists(tagFor(w.name, w.version))) throw new ReleaseError(`The tag ${tagFor(w.name, w.version)} already exists. Is the version on npm?`);
    if (!flags.has("--yes") && (!process.stdin.isTTY ||
      !confirm(`Version, push main and publish ${plan.publish.length} package(s) as ${user ?? "?"}?`)))
      return console.log("Cancelled. Nothing changed.");
  }

  // Everything slow happens before the first approval, so you can leave it running.
  console.log(`\nverify: the chain above ${[...going].map(short).join(", ")}${skipHw ? ", without hardware tests" : ", with this machine's hardware tests"}`);
  if (await attached(["bun", "scripts/verify.ts", ...going, ...(skipHw ? [] : ["--with-hw"])], { cwd: ROOT }) !== 0)
    throw new ReleaseError("Verification failed. Nothing changed and nothing was published.");
  console.log("\nstage and pack");
  const staged = stageAll(stagingSet(proposed, plan.publish), console.log, OUT, versionsOf(proposed))
    .filter(st => going.has(st.workspace.name));
  const packed = packAll(staged, console.log, TARBALLS, published);
  console.log("\ninstall the tarballs in clean projects");
  checkInstall(packed, published);
  const publishArgs = (p: Packed) => ["npm", "publish", p.tarball, "--tag", distTag(parseVersion(p.staged.workspace.version)),
    "--registry", REGISTRY, "--access", "public", "--ignore-scripts"];
  for (const p of packed) {
    must([...publishArgs(p), "--dry-run"], { cwd: ROOT });
    console.log("  npm publish --dry-run passed for " + p.name);
  }
  if (dry) return console.log(`\nDry run passed: ${packed.length} tarball(s) in ${TARBALLS}. Nothing was versioned, pushed or published.`);

  if (git("rev-parse", "HEAD") !== head || git("status", "--porcelain")) throw new ReleaseError("The checkout changed during verification. Run the release again.");
  if (releases.length) {
    applyVersions();
    const applied = JSON.stringify(workspaces().map(w => w.manifest));
    if (applied !== JSON.stringify(proposed.map(w => w.manifest))) throw new ReleaseError("The versioned manifests differ from the verified plan. Review git status.");
    commitVersions();
  }
  const commit = git("rev-parse", "HEAD");
  git("push", "origin", "main");
  console.log(`\npublish: npm prints a link for each package; open it and approve.`);
  for (const p of packed) {
    const w = p.staged.workspace;
    const ref = tagFor(w.name, w.version);
    if (await attached([...publishArgs(p), ...(otp ? ["--otp", otp] : [])], { cwd: ROOT }) !== 0)
      throw new ReleaseError(`Publishing ${ref} failed. Run \`bun run release\` again: what is already on npm is skipped.`);
    const note = w.native ? "\n\n" + describeState(w, nativeState(w)) + (plan.untested.includes(w.name) ? "\nPublished with --skip-hw: its hardware tests had not passed." : "") : "";
    git("tag", "-a", ref, commit, "-m", ref + note);
    git("push", "origin", "refs/tags/" + ref);
    console.log("  published and tagged " + ref);
  }
  console.log(`\nPublished ${packed.length} package(s) from ${commit.slice(0, 12)}.`);
}

async function main(argv: ReadonlyArray<string>): Promise<void> {
  const flags = new Set<string>();
  const positional: Array<string> = [];
  let otp: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--otp") {
      otp = argv[++i];
      if (!otp || otp.startsWith("-")) throw new ReleaseError("--otp needs a code");
    } else if (["--yes", "--dry-run", "--skip-hw", "--no-browser", "--keep", "--help"].includes(arg)) flags.add(arg);
    else if (arg.startsWith("-")) throw new ReleaseError(`Unknown flag ${arg}\n${USAGE}`);
    else positional.push(arg);
  }
  const [command, ...rest] = positional;
  if (flags.has("--help") || command === "help") return console.log(USAGE);
  if (command === "status") return status();
  if (command === "pack" || command === "smoke") {
    const all = workspaces();
    const chosen = command === "pack" && rest.length
      ? stagingSet(all, rest.map(n => {
        const w = all.find(w => w.name === n || w.short === n);
        if (!w) throw new ReleaseError(`${n} isn't a published package`);
        return w;
      }))
      : forHost(all);
    const wanted = new Set(command === "pack" && rest.length ? rest.map(n => n.startsWith("@") ? n : SCOPE + "/" + n) : chosen.map(w => w.name));
    const packed = packAll(stageAll(chosen, console.log).filter(st => wanted.has(st.workspace.name)), console.log);
    if (command === "pack") return console.log(`\n${packed.length} tarball(s) in ${TARBALLS}`);
    if (await smoke(packed, { browser: !flags.has("--no-browser"), keep: flags.has("--keep"), log: console.log }))
      throw new ReleaseError("Smoke tests failed");
    return;
  }
  if (command === "publish" || command === "preview" || command === "version")
    throw new ReleaseError(`\`release ${command}\` is gone: \`bun run release\` does the whole release (--dry-run to rehearse).`);
  if (flags.has("--no-browser") || flags.has("--keep")) throw new ReleaseError(USAGE);
  return release(positional, flags, otp);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error("release: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
