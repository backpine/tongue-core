// Every check in one place. `bun run verify` runs the fast ones (types, casts, determinism, unit
// tests); `bun run verify:full` adds the end-to-end ones (the demo, renders, parity). Workspaces
// and crates are discovered, so a new package is checked as soon as it exists.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const root = join(import.meta.dir, "..");
const full = process.argv.includes("--full");
let failed = 0;

function step(name: string, cmd: ReadonlyArray<string>, cwd = root): boolean {
  const started = performance.now();
  const r = Bun.spawnSync([...cmd], { cwd, stdout: "pipe", stderr: "pipe" });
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
const workspaces = [...dirsIn("packages"), ...dirsIn("apps")].filter((d) => existsSync(join(root, d, "package.json")));
const crates = dirsIn("crates").filter((d) => existsSync(join(root, d, "Cargo.toml")));

/** Code that runs while frames are drawn must give the same bytes in every JavaScript engine, so it
 *  uses the film package's deterministic math, never Math.sin/exp/pow… (JSC and V8 differ in the
 *  last bit). The math module itself and import-time code are exempt. */
const DETERMINISTIC = ["packages/film/src", "packages/engine/src", "packages/player/src", "packages/templates/templates", "apps/demo/src"];
const DETERMINISM_EXEMPT = [/\/math\.ts$/, /\/codecs\//, /\/import\//];

function sourceFiles(dir: string): ReadonlyArray<string> {
  const abs = join(root, dir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs).flatMap((name) => {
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

/** End-to-end checks: the demo through the CLI (check, kit swap, stills, a full render with sound,
 *  frame count probed), the rasters on the demo's frames, the browser player in Chrome, and film
 *  projects from every template through the CLI and in Chrome. */
const tongue = ["bun", join(root, "packages/cli/src/bin.ts")];
const FULL_STEPS: ReadonlyArray<{ readonly name: string; readonly cmd: ReadonlyArray<string>; readonly cwd?: string }> = [
  { name: "demo: check", cmd: [...tongue, "check", "src/film.tsx"], cwd: "apps/demo" },
  { name: "demo: check the kit swap", cmd: [...tongue, "check", "src/trattoria.tsx"], cwd: "apps/demo" },
  { name: "demo: contact sheet", cmd: [...tongue, "stills", "src/film.tsx", "--scale", "0.25", "--out", "out/verify/stills"], cwd: "apps/demo" },
  { name: "demo: render the film", cmd: [...tongue, "render", "src/film.tsx", "--out", "out/verify/film.mp4"], cwd: "apps/demo" },
  { name: "demo: native and GPU rasters match wasm", cmd: ["bun", "tools/demo-parity.ts"] },
  { name: "player in Chrome", cmd: ["bun", "tools/player-check.ts"] },
  { name: "film projects: every template through the CLI, and in Chrome", cmd: ["bun", "tools/project-check.ts"] },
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
for (const ws of workspaces) if (existsSync(join(root, ws, "test"))) step(`tests ${ws}`, ["bun", "test"], join(root, ws));
for (const crate of crates) step(`cargo test ${crate}`, ["cargo", "test", "--quiet"], join(root, crate));
if (full) for (const s of FULL_STEPS) step(s.name, s.cmd, s.cwd ? join(root, s.cwd) : root);

console.log(failed === 0 ? "\nall checks passed" : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
