// Every check in one place. `bun run verify` runs the fast ones (types, casts, determinism, unit
// tests); `bun run verify:full` adds the end-to-end ones (the demo, renders, parity). Workspaces
// and crates are discovered, so a new package is checked as soon as it exists.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const full = process.argv.includes("--full");
let failed = 0;

function step(name: string, cmd: ReadonlyArray<string>, cwd = root, env: Readonly<Record<string, string>> = {}): boolean {
  const started = performance.now();
  const r = Bun.spawnSync([...cmd], { cwd, stdout: "pipe", stderr: "pipe", env: { ...process.env, ...env } });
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

const dirsIn = (parent: string) =>
  existsSync(join(root, parent)) ? readdirSync(join(root, parent)).map((d) => join(parent, d)).filter((d) => statSync(join(root, d)).isDirectory()) : [];
const workspaces = ["packages", "apps", "apps/prototypes"].flatMap(dirsIn).filter((d) => existsSync(join(root, d, "package.json")));
const crates = dirsIn("crates").filter((d) => existsSync(join(root, d, "Cargo.toml")));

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
  const files = DETERMINISTIC.flatMap(sourceFiles).filter((f) => !DETERMINISM_EXEMPT.some((re) => re.test(f)));
  const banned = /\bMath\.(sin|cos|tan|asin|acos|atan|atan2|exp|expm1|log|log1p|log2|log10|pow|sinh|cosh|tanh|cbrt|hypot)\b/;
  const hits = files.flatMap((f) => readFileSync(join(root, f), "utf8").split("\n").flatMap((line, i) =>
    banned.test(line.replace(/\/\/.*$/, "")) ? [`${relative(root, join(root, f))}:${i + 1}: ${line.trim()}`] : []));
  if (hits.length === 0) console.log(`  ok    deterministic math in ${files.length} runtime files`);
  else {
    failed++;
    console.log(`  FAIL  non-deterministic Math in runtime code:\n${hits.map((h) => `        ${h}`).join("\n")}`);
  }
}

/** The wasm raster must draw the same bytes in every tier a JavaScript engine runs it in. JSC (Bun,
 *  Safari) starts functions in an interpreter, then its baseline JIT (BBQ), then its optimizing one
 *  (OMG); which tier draws a frame depends on how warm the raster is, so a tier that compiles
 *  something differently shows up as a rare, unrepeatable frame. The parity films run with each
 *  tier alone. (BBQ has twice drawn wrong pixels: shadows passed a vector argument, and luma
 *  dither gathered lane by lane.) */
const WASM_TIERS: ReadonlyArray<{ readonly name: string; readonly env: Readonly<Record<string, string>> }> = [
  { name: "the baseline JIT alone", env: { BUN_JSC_useWasmIPInt: "false", BUN_JSC_useOMGJIT: "false" } },
  { name: "the interpreter alone", env: { BUN_JSC_useBBQJIT: "false", BUN_JSC_useOMGJIT: "false" } },
];

/** End-to-end checks: the demo through the CLI (check, kit swap, stills, a full render with sound,
 *  frame count probed), the rasters on the demo's frames, film projects from every template
 *  through the CLI, and the UI's player, timeline and studio in Chrome. */
const tongue = ["bun", join(root, "packages/cli/src/bin.ts")];
const FULL_STEPS: ReadonlyArray<{ readonly name: string; readonly cmd: ReadonlyArray<string>; readonly cwd?: string }> = [
  { name: "demo: check", cmd: [...tongue, "check", "src/film.tsx"], cwd: "apps/demo" },
  { name: "demo: check the kit swap", cmd: [...tongue, "check", "src/trattoria.tsx"], cwd: "apps/demo" },
  { name: "demo: contact sheet", cmd: [...tongue, "stills", "src/film.tsx", "--scale", "0.25", "--out", "out/verify/stills"], cwd: "apps/demo" },
  { name: "demo: render the film", cmd: [...tongue, "render", "src/film.tsx", "--out", "out/verify/film.mp4"], cwd: "apps/demo" },
  { name: "demo: native and GPU rasters match wasm", cmd: ["bun", "tools/demo-parity.ts"] },
  { name: "film projects: every template through the CLI", cmd: ["bun", "tools/project-check.ts"] },
  { name: "the UI's player in Chrome: builds served locally and from another origin, against BUDGETS", cmd: ["bun", "tools/ui-bench/player-check.ts"] },
  { name: "remote media: Git reader, independent media origin, bounded video/audio, parity and cached render throughput", cmd: ["bun", "tools/remote-media/check.ts"] },
  { name: "the UI's React timeline in Chrome: an hour of clips, zoom, pan, play, pointer and keys, against BUDGETS", cmd: ["bun", "tools/ui-bench/react-check.ts"] },
  { name: "flex layout against Chrome's, box for box", cmd: ["bun", "tools/ui-bench/flex-check.ts"] },
  { name: "tongue studio: a project (live edits) and a remote build, in Chrome", cmd: ["bun", "tools/ui-bench/studio-check.ts"] },
  { name: "the packages as published: compiled, packed, installed in a clean folder and used", cmd: ["bun", "scripts/release.ts", "smoke"] },
];

console.log("tongue verify");
step("typecheck scripts and tools", ["bunx", "tsc", "-p", "tsconfig.json"]);
// Every tsconfig*.json: a workspace may need two programs (a Worker's code and the Bun scripts around it).
for (const ws of workspaces) {
  for (const config of readdirSync(join(root, ws)).filter((f) => /^tsconfig.*\.json$/.test(f)).sort()) {
    step(`typecheck ${ws}${config === "tsconfig.json" ? "" : ` (${config})`}`, ["bunx", "tsc", "-p", join(ws, config)]);
  }
}
step("no casts", ["bun", "scripts/no-casts.ts", "packages", "apps", "scripts", "tools"]);
determinism();
step("independent release plans", ["bun", "test", "scripts/release"]);
step("renderer qualification tools", ["bun", "test", "tools/certify"]);
for (const ws of workspaces) if (existsSync(join(root, ws, "test"))) step(`tests ${ws}`, ["bun", "test"], join(root, ws));
for (const crate of crates) step(`cargo test ${crate}`, ["cargo", "test", "--quiet"], join(root, crate));
for (const tier of WASM_TIERS) step(`wasm raster in ${tier.name} matches native`, ["bun", "test", "test/raster-parity.test.tsx", "-t", "native raster"], join(root, "packages/sdk"), tier.env);
if (full) for (const s of FULL_STEPS) step(s.name, s.cmd, s.cwd ? join(root, s.cwd) : root);

console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
