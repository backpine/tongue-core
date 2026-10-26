// Releasing Tongue's packages: every published package (packages/* not marked private) shares one
// version and goes out together, compiled, under @tongue-core on npm. RELEASING.md walks through it.
//
//   bun run release status                    versions here and on npm; whether this machine can publish
//   bun run release version <to> [--rc]       set the version: major | minor | patch | rc | release | 1.2.3[-rc.1]
//   bun run release build                     compile every package into dist/release/stage
//   bun run release pack                      build, then pack and check the tarballs (dist/release/tarballs)
//   bun run release smoke [--no-browser] [--keep]
//                                             pack, install the tarballs in a clean folder, and use them
//   bun run release publish [--yes] [--otp <code>] [--tag <tag>] [--no-verify] [--no-smoke] [--no-browser]
//                                             verify, pack, smoke, then publish what npm doesn't have yet
//                                             (a dry run unless --yes), and tag the commit v<version>
import { packAll, type Packed } from "./release/pack.ts";
import { npmUser, onNpm, REGISTRY } from "./release/registry.ts";
import { distTag, parseVersion } from "./release/semver.ts";
import { attached, must, run } from "./release/shell.ts";
import { smoke } from "./release/smoke.ts";
import { stageAll } from "./release/stage.ts";
import { setVersion } from "./release/version.ts";
import { ReleaseError, releaseVersion, ROOT, SCOPE, workspaces } from "./release/workspace.ts";

const USAGE = `usage: bun run release <command>
  status                    versions here and on npm; whether this machine can publish
  version <to> [--rc] [--force]
                            set every package's version: major | minor | patch | rc | release | 1.2.3[-rc.1]
                            (--rc starts a release candidate of the bump: patch --rc → 0.1.1-rc.1;
                            --force sets an exact version that isn't after the current one)
  build                     compile every package into dist/release/stage
  pack                      build, then pack and check the tarballs into dist/release/tarballs
  smoke [--no-browser] [--keep]
                            pack, install the tarballs in a clean folder, and use them (CLI, studio, Node, tsc)
  publish [--yes] [--otp <code>] [--tag <tag>] [--no-verify] [--no-smoke] [--no-browser]
                            verify, pack, smoke, then publish what npm doesn't have yet, in dependency
                            order (a dry run unless --yes), and tag the commit v<version>`;

interface Args {
  readonly command: string | null;
  readonly positional: ReadonlyArray<string>;
  readonly flags: ReadonlySet<string>;
  readonly values: ReadonlyMap<string, string>;
}

const VALUE_FLAGS = new Set(["--otp", "--tag"]);
const BOOLEAN_FLAGS = new Set(["--rc", "--force", "--yes", "--no-verify", "--no-smoke", "--no-browser", "--keep", "--help"]);

function parseArgs(argv: ReadonlyArray<string>): Args {
  const positional: Array<string> = [];
  const flags = new Set<string>();
  const values = new Map<string, string>();
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (VALUE_FLAGS.has(arg)) {
      const value = argv[++i];
      if (value === undefined) throw new ReleaseError(`${arg} needs a value`);
      values.set(arg, value);
    } else if (BOOLEAN_FLAGS.has(arg)) flags.add(arg);
    else if (arg.startsWith("-")) throw new ReleaseError(`unknown flag ${arg}\n${USAGE}`);
    else positional.push(arg);
  }
  return { command: positional[0] ?? null, positional: positional.slice(1), flags, values };
}

const log = (line: string) => console.log(line);
const heading = (line: string) => console.log(`\n${line}`);

function build(): ReturnType<typeof stageAll> {
  heading("build: each package compiled to dist/release/stage, in dependency order");
  return stageAll(workspaces(), releaseVersion(), log);
}

function pack(): ReadonlyArray<Packed> {
  const staged = build();
  heading("pack: the tarballs, each checked");
  return packAll(staged, releaseVersion(), log);
}

async function smokeTest(packed: ReadonlyArray<Packed>, args: Args): Promise<void> {
  heading("smoke: the tarballs installed in a clean folder, and used");
  const failures = await smoke(packed, releaseVersion(), { browser: !args.flags.has("--no-browser"), keep: args.flags.has("--keep"), log });
  if (failures > 0) throw new ReleaseError(`${failures} smoke check(s) failed.`);
}

function gitState(): { readonly repo: boolean; readonly branch: string; readonly dirty: ReadonlyArray<string>; readonly tagged: boolean } {
  // A copy without .git (a synced folder) would otherwise read as clean.
  const repo = run(["git", "rev-parse", "--is-inside-work-tree"], { cwd: ROOT }).out === "true";
  const branch = run(["git", "rev-parse", "--abbrev-ref", "HEAD"], { cwd: ROOT }).out;
  const dirty = run(["git", "status", "--porcelain"], { cwd: ROOT }).out.split("\n").filter((l) => l.trim().length > 0);
  const tagged = run(["git", "rev-parse", "-q", "--verify", `refs/tags/v${releaseVersion()}`], { cwd: ROOT }).code === 0;
  return { repo, branch, dirty, tagged };
}

/** Publishing happens where every package can be built and tested: raster-linux-x64's libraries
 *  are built on Linux x64, and the smoke test renders with them there. */
const PUBLISHES_FROM = "Linux x64";
const publishesHere = (): boolean => process.platform === "linux" && process.arch === "x64";

/** Whether the scope exists on npm (an org or a user); publishing into a missing one fails. */
async function scopeExists(): Promise<boolean> {
  const scope = SCOPE.slice(1);
  const [org, user] = await Promise.all([
    fetch(`${REGISTRY}/-/org/${scope}/package`).then((r) => r.ok, () => false),
    fetch(`${REGISTRY}/-/user/${scope}/package`).then((r) => r.ok, () => false),
  ]);
  return org || user;
}

async function status(): Promise<void> {
  const version = releaseVersion();
  const tag = distTag(parseVersion(version));
  const git = gitState();
  const user = npmUser();
  log(`tongue-core ${version}: goes out on npm as \`${tag}\``);
  log(`  git    ${!git.repo ? "not a git checkout (no .git)" : `${git.branch}, ${git.dirty.length === 0 ? "clean" : `${git.dirty.length} uncommitted change(s)`}; tag v${version} ${git.tagged ? "exists" : "not made yet"}`}`);
  log(`  npm    ${user ? `logged in as ${user}` : "not logged in (npm login)"}; ${SCOPE} ${(await scopeExists()) ? "exists" : "doesn't exist yet (create the org on npmjs.com)"}`);
  log(`  host   ${process.platform} ${process.arch}${publishesHere() ? "" : `: publish from ${PUBLISHES_FROM}`}`);
  log("");
  log(`  ${"package".padEnd(32)}${"here".padEnd(14)}${"npm latest".padEnd(14)}${"npm next".padEnd(14)}${version}`);
  for (const w of workspaces()) {
    const npm = await onNpm(w.name);
    const state = !npm ? "not on npm" : npm.versions.has(version) ? "published" : "not published";
    log(`  ${w.name.padEnd(32)}${w.version.padEnd(14)}${(npm?.tags.get("latest") ?? "—").padEnd(14)}${(npm?.tags.get("next") ?? "—").padEnd(14)}${state}`);
  }
}

async function publish(args: Args): Promise<void> {
  const version = releaseVersion();
  const tag = args.values.get("--tag") ?? distTag(parseVersion(version));
  const real = args.flags.has("--yes");
  const otp = args.values.get("--otp");
  log(`${real ? "publishing" : "dry run of publishing"} ${SCOPE} ${version} under the dist-tag \`${tag}\``);

  // Before anything slow: what would stop it.
  const git = gitState();
  const user = npmUser();
  const scope = await scopeExists();
  const problems = [
    publishesHere() ? null : `this is ${process.platform} ${process.arch}: publish from ${PUBLISHES_FROM}, where @tongue-core/raster-linux-x64's libraries are built and the smoke test renders with them`,
    git.repo ? null : "this isn't a git checkout (no .git): publish from the repo, so the tag names what went out",
    git.dirty.length > 0 ? `${git.dirty.length} uncommitted change(s): publish from a commit, so the tag names what went out` : null,
    user ? null : "this machine isn't logged in to npm: run `npm login`",
    scope ? null : `${SCOPE} doesn't exist on npm: create the org (npmjs.com → Add Organization) first`,
  ].filter((p) => p !== null);
  if (problems.length > 0) {
    if (real) throw new ReleaseError(`can't publish yet:\n  ${problems.join("\n  ")}`);
    for (const p of problems) log(`  note: ${p}`);
  }
  const all = workspaces();
  const pending: Array<string> = [];
  for (const w of all) {
    const npm = await onNpm(w.name);
    if (npm?.versions.has(version)) log(`  ${w.name} ${version} is already on npm; skipped`);
    else pending.push(w.name);
  }
  if (pending.length === 0) log("  every package is already published at this version");

  if (!args.flags.has("--no-verify")) {
    heading("verify: bun run verify");
    if ((await attached(["bun", "scripts/verify.ts"], { cwd: ROOT })) !== 0) throw new ReleaseError("verify failed; nothing was published.");
  }
  const packed = pack();
  if (!args.flags.has("--no-smoke")) await smokeTest(packed, args);

  heading(`${real ? "publish" : "publish (dry run)"}: ${pending.length} package(s), each after what it depends on`);
  const done: Array<string> = [];
  for (const p of packed) {
    if (!pending.includes(p.name)) continue;
    const cmd = ["npm", "publish", p.tarball, "--tag", tag, "--access", "public", ...(real ? [] : ["--dry-run"]), ...(otp ? ["--otp", otp] : [])];
    log(`  $ ${cmd.join(" ").replace(ROOT + "/", "")}`);
    if ((await attached(cmd, { cwd: ROOT })) !== 0) {
      throw new ReleaseError(`npm publish failed for ${p.name}.${done.length > 0 ? ` Published before it: ${done.join(", ")}.` : ""} Running publish again goes on from here (what npm has is skipped).`);
    }
    done.push(p.name);
  }
  if (!real) {
    log(`\ndry run done: \`bun run release publish --yes\` publishes ${pending.length} package(s).`);
    return;
  }
  if (!git.tagged) must(["git", "tag", "-a", `v${version}`, "-m", `Tongue ${version}`], { cwd: ROOT });
  log(`\npublished ${done.length} package(s) at ${version} (\`${tag}\`). Tagged v${version}; push it with:\n  git push origin v${version}`);
}

async function main(argv: ReadonlyArray<string>): Promise<void> {
  const args = parseArgs(argv);
  if (args.flags.has("--help")) {
    log(USAGE);
    return;
  }
  switch (args.command) {
    case "status":
      return status();
    case "version": {
      const to = args.positional[0];
      if (!to) throw new ReleaseError(`version needs a bump or a version\n${USAGE}`);
      const { from, to: version } = setVersion(to, args.flags.has("--rc"), args.flags.has("--force"));
      log(`${from} → ${version}: the root and ${workspaces().length} packages (bun.lock updated)`);
      log(`next: commit it (git commit -am "Release ${version}"), then \`bun run release publish\``);
      return;
    }
    case "build":
      build();
      return;
    case "pack":
      pack();
      return;
    case "smoke":
      return smokeTest(pack(), args);
    case "publish":
      return publish(args);
    case null:
    case "help":
      log(USAGE);
      return;
    default:
      throw new ReleaseError(`unknown command "${args.command}"\n${USAGE}`);
  }
}

try {
  await main(process.argv.slice(2));
} catch (e) {
  console.error(`\nrelease: ${e instanceof ReleaseError ? e.message : e instanceof Error ? (e.stack ?? e.message) : String(e)}`);
  process.exit(1);
}
