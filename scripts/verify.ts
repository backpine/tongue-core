// Every check, scoped to what changed. See RELEASING.md for where tests live and why.
//
//   bun run verify [packages…] [--all] [--base <ref>] [--e2e] [--with-hw]
//   bun run verify:hw [packages…] [--no-stamp]
//
// `verify` runs the repo checks (types of scripts/tools, no casts, deterministic math, the release
// and certify tooling's tests, cargo tests), then, for the chain — the workspaces you changed and
// every workspace that uses them — their types and their portable tests. A test that can't run on
// both the Linux box and the Mac lives in a platform package, and only `verify:hw` (or
// `--with-hw`, which releases use) runs it, on the host that package is for.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { dependents, members, owners, testCommand, type Member } from "./release/graph.ts";
import { describeState, nativeState, stampTested } from "./release/native.ts";
import { run } from "./release/shell.ts";
import { availableDevices, missingDevice } from "./release/devices.ts";
import { HOST, hostsOf, ReleaseError, runsOn, SCOPE } from "./release/workspace.ts";

const root = join(import.meta.dir, "..");
let failed = 0;
const pendingHardware: string[] = [];

function pending(name: string, reason: string) {
  pendingHardware.push(name);
  console.log("  pending  " + name + " (" + reason + ")");
}

const USAGE = `bun run verify [packages…] [--all] [--base <ref>] [--e2e] [--with-hw]
  Repo checks, then the types and portable tests of the workspaces changed since origin/main
  (committed or not) and of every workspace that uses them.
    packages…     start from these workspaces instead of the changed ones
    --all         every workspace
    --base <ref>  compare with <ref> instead of origin/main
    --e2e         also the end-to-end checks: browsers, demo renders, the packages as installed
    --with-hw     also this machine's hardware tests in the chain (releases use this)
bun run verify:hw [packages…] [--no-stamp]
  This machine's hardware tests: every platform package for this host, or the named ones. A pass
  is recorded in the package's build.json, which you commit with the payload.`;

function step(name: string, cmd: ReadonlyArray<string>, cwd = root, env: Readonly<Record<string, string>> = {}): boolean {
  const started = performance.now();
  const r = Bun.spawnSync([...cmd], { cwd, stdin: "ignore", stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
  const ms = (performance.now() - started).toFixed(0);
  if (r.exitCode === 0) {
    console.log(`  ok    ${name}  (${ms} ms)`);
    return true;
  }
  failed++;
  const out = new TextDecoder().decode(r.stdout) + new TextDecoder().decode(r.stderr);
  console.log(`  FAIL  ${name}\n${out.trim().split("\n").slice(-40).map((l) => `        ${l}`).join("\n")}`);
  return false;
}

const fail = (name: string, why: string) => {
  failed++;
  console.log(`  FAIL  ${name}\n        ${why}`);
};

/** Code that runs while frames are drawn must give the same bytes in every JavaScript engine, so it
 *  uses the film package's deterministic math, never Math.sin/exp/pow… (JSC and V8 differ in the
 *  last bit). The math module itself and import-time code are exempt. */
const DETERMINISTIC = ["packages/film/src", "packages/engine/src", "packages/templates/templates", "apps/demo/src", "tools/render-bench/films", "tools/certify/studios"];
const DETERMINISM_EXEMPT = [/\/math\.ts$/, /\/codecs\//, /\/import\//];

/** The TypeScript under `dir`, leaving out what a build made (dot folders such as a project's
 *  .tongue, node_modules). */
function sourceFiles(dir: string): ReadonlyArray<string> {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).flatMap((name) => {
    if (name.startsWith(".") || name === "node_modules") return [];
    const path = join(dir, name);
    if (statSync(join(root, path)).isDirectory()) return sourceFiles(path);
    return /\.tsx?$/.test(name) ? [path] : [];
  });
}

function determinism(): void {
  const files = DETERMINISTIC.flatMap(sourceFiles).filter((f) => !DETERMINISM_EXEMPT.some((re) => re.test(f.replaceAll("\\", "/"))));
  const banned = /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|exp|expm1|log|log1p|log2|log10|pow|sinh|cosh|tanh|cbrt|hypot)\b/;
  const hits = files.flatMap((f) => readFileSync(join(root, f), "utf8").split("\n").flatMap((line, i) =>
    banned.test(line.replace(/\/\/.*$/, "")) ? [`${relative(root, join(root, f))}:${i + 1}: ${line.trim()}`] : []));
  if (hits.length === 0) console.log(`  ok    deterministic math in ${files.length} runtime files`);
  else fail("non-deterministic Math in runtime code", hits.join("\n        "));
}

/** End-to-end checks (--e2e): the demo through the CLI (check, kit swap, stills, a full render with
 *  sound), film projects from every template, the UI in Chrome, and the packages as installed. */
const tongue = ["bun", join(root, "packages/cli/src/bin.ts")];
const E2E: ReadonlyArray<{ readonly name: string; readonly cmd: ReadonlyArray<string>; readonly cwd?: string }> = [
  { name: "demo: check", cmd: [...tongue, "check", "src/film.tsx"], cwd: "apps/demo" },
  { name: "demo: check the kit swap", cmd: [...tongue, "check", "src/trattoria.tsx"], cwd: "apps/demo" },
  { name: "demo: contact sheet", cmd: [...tongue, "stills", "src/film.tsx", "--scale", "0.25", "--out", "out/verify/stills"], cwd: "apps/demo" },
  { name: "demo: render the film", cmd: [...tongue, "render", "src/film.tsx", "--out", "out/verify/film.mp4"], cwd: "apps/demo" },
  { name: "demo: native and GPU rasters match wasm (Linux x64)", cmd: ["bun", "tools/demo-parity.ts"] },
  { name: "film projects: every template through the CLI", cmd: ["bun", "tools/project-check.ts"] },
  { name: "the UI's player in Chrome: builds served locally and from another origin, against BUDGETS", cmd: ["bun", "tools/ui-bench/player-check.ts"] },
  { name: "remote media: Git reader, independent media origin, bounded video/audio, parity and cached render throughput", cmd: ["bun", "tools/remote-media/check.ts"] },
  { name: "the UI's React timeline in Chrome: an hour of clips, zoom, pan, play, pointer and keys, against BUDGETS", cmd: ["bun", "tools/ui-bench/react-check.ts"] },
  { name: "flex layout against Chrome's, box for box", cmd: ["bun", "tools/ui-bench/flex-check.ts"] },
  { name: "tongue studio: a project (live edits) and a remote build, in Chrome", cmd: ["bun", "tools/ui-bench/studio-check.ts"] },
  { name: "the packages as published: compiled, packed, installed in a clean folder and used", cmd: ["bun", "scripts/release.ts", "smoke"] },
];

function repoChecks(): void {
  step("typecheck scripts and tools", ["bunx", "tsc", "-p", "tsconfig.json"]);
  step("no casts", ["bun", "scripts/no-casts.ts", "packages", "apps", "scripts", "tools"]);
  determinism();
  step("release tooling", ["bun", "test", "scripts/release"]);
  step("renderer qualification tools", ["bun", "test", "tools/certify"]);
  for (const crate of readdirSync(join(root, "crates")).map(d => "crates/" + d).filter(d => existsSync(join(root, d, "Cargo.toml"))))
    step(`cargo test ${crate}`, ["cargo", "test", "--quiet"], join(root, crate));
}

/** Every tsconfig*.json: a workspace may need two programs (a Worker's code and the Bun scripts around it). */
function typecheck(m: Member): void {
  for (const config of readdirSync(join(root, m.path)).filter((f) => /^tsconfig.*\.json$/.test(f)).sort())
    step(`typecheck ${m.path}${config === "tsconfig.json" ? "" : ` (${config})`}`, ["bunx", "tsc", "-p", join(m.path, config)]);
}

function tests(m: Member, label = "tests"): boolean {
  const cmd = testCommand(m);
  return cmd ? step(`${label} ${m.path}`, cmd, join(root, m.path)) : true;
}

/** A platform package's hardware tests, when its payload matches its source. */
function hardware(m: Member, stamp: boolean): void {
  const state = nativeState({ ...m, dir: m.path });
  if (state.kind !== "ready" && state.kind !== "untested") return fail(`hardware ${m.path}`, describeState({ ...m, dir: m.path }, state));
  typecheck(m);
  if (!tests(m, "hardware") || !stamp) return;
  stampTested({ ...m, dir: m.path });
  if (state.kind === "untested") console.log(`        recorded in ${m.path}/build.json: commit it with the payload`);
}

/** Workspace names from the command line: "cli", "@tongue-core/cli", or a folder. */
function named(args: ReadonlyArray<string>, all: ReadonlyArray<Member>): ReadonlyArray<string> {
  return args.map(arg => {
    const m = all.find(m => m.name === arg || m.name === SCOPE + "/" + arg || m.path === arg || m.path === "packages/" + arg || m.path === "apps/" + arg);
    if (!m) throw new ReleaseError(`no workspace named ${arg}`);
    return m.name;
  });
}

/** Files changed since the merge base with `base`, committed or not, including new files. */
function changedFiles(base: string): ReadonlyArray<string> {
  const mergeBase = run(["git", "merge-base", "HEAD", base], { cwd: root });
  if (mergeBase.code !== 0) throw new ReleaseError(`can't compare with ${base}: ${mergeBase.out}`);
  const diff = run(["git", "diff", "--name-only", mergeBase.out], { cwd: root }).out;
  const untracked = run(["git", "ls-files", "--others", "--exclude-standard"], { cwd: root }).out;
  return [...diff.split(/\r?\n/), ...untracked.split(/\r?\n/)].filter(Boolean);
}

function main(argv: ReadonlyArray<string>): void {
  const flags = new Set(argv.filter(a => a.startsWith("--")));
  const baseAt = argv.indexOf("--base");
  const base = baseAt >= 0 ? argv[baseAt + 1] : "origin/main";
  if (!base || base.startsWith("--")) throw new ReleaseError("--base needs a git ref\n" + USAGE);
  const args = argv.filter((a, i) => !a.startsWith("--") && (baseAt < 0 || i !== baseAt + 1));
  for (const f of flags) if (!["--all", "--base", "--e2e", "--with-hw", "--hw", "--no-stamp", "--help"].includes(f)) throw new ReleaseError(`unknown flag ${f}\n${USAGE}`);
  if (flags.has("--help")) return console.log(USAGE);
  const all = members();
  const devices = availableDevices();
  const missing = (m: Member) => missingDevice(m.native, devices);

  if (flags.has("--hw")) {
    const here = all.filter(m => m.native);
    const wanted = args.length ? named(args, all) : here.map(m => m.name);
    console.log(`tongue verify:hw on ${HOST}`);
    for (const name of wanted) {
      const m = all.find(m => m.name === name);
      if (!m?.native) fail(name, "isn't a platform package; its tests run with `bun run verify`");
      else if (!runsOn(m.manifest) || missing(m)) {
        const reason = !runsOn(m.manifest) ? hostsOf(m.manifest) : "no " + m.native.device + " device";
        if (args.length) fail(name, reason);
        else pending(name, reason);
      }
      else hardware(m, !flags.has("--no-stamp"));
    }
    return;
  }

  const start = flags.has("--all") ? all.map(m => m.name) : args.length ? named(args, all) : [...owners(changedFiles(base), all)];
  const chain = all.filter(m => dependents(start, all).has(m.name));
  const portable = chain.filter(m => !m.native);
  const hardwareHere = chain.filter(m => m.native && runsOn(m.manifest) && !missing(m));
  for (const m of chain.filter(m => m.native && runsOn(m.manifest) && missing(m)))
    pending(m.name, "no " + m.native?.device + " device");
  const elsewhere = chain.filter(m => m.native && !runsOn(m.manifest));
  console.log(`tongue verify on ${HOST}`);
  console.log(!chain.length ? `  no workspace changed since ${base}: repo checks only`
    : `  chain (${chain.length}): ${chain.map(m => m.name.replace(SCOPE + "/", "")).join(", ")}`);
  repoChecks();
  for (const m of portable) typecheck(m);
  for (const m of portable) tests(m);
  if (flags.has("--with-hw")) for (const m of hardwareHere) hardware(m, false);
  if (flags.has("--e2e")) for (const s of E2E) step(s.name, s.cmd, s.cwd ? join(root, s.cwd) : root);
  const short = (ms: ReadonlyArray<Member>) => ms.map(m => m.name.replace(SCOPE + "/", "")).join(" ");
  if (hardwareHere.length && !flags.has("--with-hw")) console.log(`  hardware tests in the chain: bun run verify:hw ${short(hardwareHere)}`);
  for (const m of elsewhere) pending(m.name, hostsOf(m.manifest));
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error("verify: " + (error instanceof Error ? error.message : String(error)));
  process.exit(2);
}
console.log(failed === 0 ? "\nall executed checks passed" : `\n${failed} check(s) failed`);
if (pendingHardware.length) console.log("Hardware checks pending for " + pendingHardware.join(", "));
process.exit(failed === 0 ? 0 : 1);
