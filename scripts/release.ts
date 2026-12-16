import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { packAll, type Packed } from "./release/pack.ts";
import { prepare } from "./release/prepare.ts";
import { proposals } from "./release/preview.ts";
import { npmUser, REGISTRY } from "./release/registry.ts";
import { registry, select } from "./release/selection.ts";
import { distTag, parseVersion } from "./release/semver.ts";
import { attached, must, run } from "./release/shell.ts";
import { smoke } from "./release/smoke.ts";
import { stageAll } from "./release/stage.ts";
import { forHost, OUT, ReleaseError, ROOT, strings, workspaces, writeJson } from "./release/workspace.ts";

const USAGE = `bun run release [--dry-run | --yes] [--tag <tag>] [--otp <code>]
  Show the plan and ask before applying Changesets, pushing main and publishing.
  --dry-run     Verify and test the proposed tarballs without editing versions or publishing
  --yes         Proceed without a prompt
  status        List proposed versions, selected packages and deferred dependencies
  build | pack | smoke [--no-browser] [--keep]    Local development checks`;

const git = (...args: string[]) => must(["git", ...args], { cwd: ROOT });

function checkGit() {
  if (git("branch", "--show-current") !== "main") throw new ReleaseError("Switch to main before publishing.");
  if (git("status", "--porcelain")) throw new ReleaseError("Commit your changes before publishing from main.");
  return git("rev-parse", "HEAD");
}

function applyVersions() {
  console.log(must(["node_modules/.bin/changeset", "version"], { cwd: ROOT }));
  console.log(must(["bun", "install", "--ignore-scripts"], { cwd: ROOT }));
}

function commitVersions() {
  const files = git("ls-files", "--modified", "--others", "--exclude-standard").split("\n").filter(Boolean);
  const allowed = /^(?:bun\.lock|\.changeset\/[^/]+\.(?:md|json)|(?:(?:packages|apps(?:\/prototypes)?)\/[^/]+\/)?(?:package\.json|CHANGELOG\.md))$/;
  if (!files.length || files.some(file => !allowed.test(file)) || git("diff", "--cached", "--name-only"))
    throw new ReleaseError("Unexpected changes while versioning. Review git status before retrying.");
  git("add", "--", ...files);
  git("diff", "--cached", "--check");
  git("commit", "-m", "Version packages for npm release");
}

async function main(argv: string[]) {
  const flags = new Set<string>();
  const values = new Map<string, string>();
  const commands: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i] ?? "";
    if (arg === "--otp" || arg === "--tag") {
      const value = argv[++i];
      if (!value || value.startsWith("-")) throw new ReleaseError(arg + " needs a value");
      values.set(arg, value);
    } else if (["--yes", "--dry-run", "--no-browser", "--keep", "--help"].includes(arg)) flags.add(arg);
    else if (arg.startsWith("-")) throw new ReleaseError("Unknown flag " + arg);
    else commands.push(arg);
  }
  const [command] = commands;
  if (flags.has("--help") || command === "help") return console.log(USAGE);
  if (commands.length > 1 || (flags.has("--yes") && flags.has("--dry-run"))) throw new ReleaseError(USAGE);
  if (command === "version" && !flags.size && !values.size) return applyVersions();
  if (command === "build" || command === "pack" || command === "smoke") {
    const staged = stageAll(forHost(workspaces()), console.log);
    if (command === "build") return;
    const packed = packAll(staged, console.log);
    if (command === "smoke" && await smoke(packed, {
      browser: !flags.has("--no-browser"), keep: flags.has("--keep"), log: console.log,
    })) throw new ReleaseError("Smoke tests failed");
    return;
  }
  if ((command && !["status", "preview", "publish"].includes(command)) || flags.has("--no-browser") || flags.has("--keep"))
    throw new ReleaseError(USAGE);

  // Preserve the old read-only defaults for preview and publish.
  const dry = flags.has("--dry-run") || command === "preview" || (command === "publish" && !flags.has("--yes"));
  const real = !dry && command !== "status";
  const head = real ? checkGit() : undefined;
  const { proposed, releases } = await proposals();
  const published = await registry(proposed);
  const selection = select(proposed, published);
  const { selected, deferred } = selection;
  const tag = (version: string) => values.get("--tag") ?? distTag(parseVersion(version));
  const pending = selected.map(w => ({ name: w.name, version: w.version, tag: tag(w.version) }));
  console.log("Release plan on " + process.platform + " " + process.arch);
  for (const r of releases) console.log("  bump     " + r.name + " " + r.previous + " → " + r.version);
  for (const p of pending) console.log("  publish  " + p.name + "@" + p.version + " (" + p.tag + ")");
  for (const [name, reason] of deferred) console.log("  defer    " + name + " — " + reason);
  if (selected.some(w => strings(w.manifest, "optionalDependencies").has("tongue-linux-runtime")))
    console.log("  Linux media uses the existing Linux runtime on npm until the standalone package ships.");
  const user = npmUser();
  console.log(user ? "npm account " + user : "Run npm login before publishing.");
  if (command === "status") {
    console.log(run(["git", "status", "-sb"], { cwd: ROOT }).out);
    return;
  }
  mkdirSync(OUT, { recursive: true });
  writeJson(join(OUT, "preview.json"), { releases, pending, deferred: Object.fromEntries(deferred) });
  if (!pending.length) return console.log("Nothing to publish on this host.");
  if (real) {
    if (!user) throw new ReleaseError("Sign in with npm login.");
    if (!flags.has("--yes") && (!process.stdin.isTTY ||
      !confirm("Apply the listed version bumps, push main and publish " + pending.length + " package(s) as " + user + "?")))
      return console.log("Cancelled. Nothing published.");
    git("push", "--dry-run", "origin", "main");
    for (const p of pending) {
      const ref = "refs/tags/" + p.name + "@" + p.version;
      if (run(["git", "show-ref", "--verify", "--quiet", ref], { cwd: ROOT }).code === 0 || git("ls-remote", "origin", ref))
        throw new ReleaseError("Tag already exists: " + ref);
    }
  }

  const packed = await prepare(proposed, selection, published);
  const otp = values.get("--otp");
  const publishArgs = (p: Packed) => ["npm", "publish", p.tarball, "--tag", tag(p.staged.workspace.version),
    "--registry", REGISTRY, "--access", "public", "--ignore-scripts"];
  for (const p of packed) {
    must([...publishArgs(p), "--dry-run"], { cwd: ROOT });
    console.log("  npm dry run passed " + p.name);
  }
  if (!real) return console.log("Dry run passed. No versions, commits, tags or npm releases changed.");
  if (checkGit() !== head) throw new ReleaseError("HEAD changed during verification. Retry from the new commit.");
  if (releases.length) {
    applyVersions();
    const actual = workspaces();
    if (JSON.stringify(actual.map(w => w.manifest)) !== JSON.stringify(proposed.map(w => w.manifest)))
      throw new ReleaseError("Versioned manifests differ from the verified plan. Review git status.");
    commitVersions();
  }
  const commit = checkGit();
  git("push", "origin", "main");
  for (const p of packed) {
    const version = p.staged.workspace.version;
    const ref = p.name + "@" + version;
    if (await attached([...publishArgs(p), ...(otp ? ["--otp", otp] : [])], { cwd: ROOT }))
      throw new ReleaseError("Failed to publish " + ref + ". Retry the same command to skip published versions.");
    git("tag", "-a", ref, commit, "-m", ref);
    git("push", "origin", "refs/tags/" + ref);
  }
  console.log("Published " + packed.length + " package(s) from " + commit);
}

try {
  await main(process.argv.slice(2));
} catch (error) {
  console.error("release: " + (error instanceof Error ? error.message : String(error)));
  process.exit(1);
}
