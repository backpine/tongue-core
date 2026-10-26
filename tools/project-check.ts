// Film projects through the CLI, the way a person or an agent uses them, on every built-in template:
//   tongue init → check → build → stills → render (worker processes opening the build). Nothing is
//   installed in the projects. (The studio playing them in Chrome is tools/ui-bench/studio-check.ts.)
// Usage: bun tools/project-check.ts            (exit code 0 when everything holds)
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseFilmDoc } from "@tongue-core/project";
import { Effect, Exit } from "effect";

const root = join(import.meta.dir, "..");
const cli = join(root, "packages/cli/src/bin.ts");
const work = mkdtempSync(join(tmpdir(), "tongue-project-check-"));
let failures = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/** Runs the CLI with --json; its exit code and the JSON it printed. */
function tongue(...args: ReadonlyArray<string>): { readonly code: number; readonly out: unknown; readonly err: string } {
  const r = Bun.spawnSync(["bun", cli, "--json", ...args], { cwd: work, stdout: "pipe", stderr: "pipe" });
  const text = new TextDecoder().decode(r.stdout).trim();
  let out: unknown = null;
  try {
    out = JSON.parse(text);
  } catch {
    out = text;
  }
  return { code: r.exitCode, out, err: new TextDecoder().decode(r.stderr).trim().slice(-600) };
}
const field = (v: unknown, key: string): unknown => (isRecord(v) ? v[key] : undefined);
const count = (v: unknown): string => (Array.isArray(v) ? String(v.length) : "?");

// ---------------------------------------------------------------- every template, through the CLI

const TEMPLATES: ReadonlyArray<{ readonly name: string; readonly frames: number }> = [
  { name: "blank", frames: 150 },
  { name: "social-post", frames: 273 },
  { name: "promo", frames: 375 },
];

for (const { name, frames } of TEMPLATES) {
  console.log(`${name}:`);
  const dir = join(work, name);
  const made = tongue("init", dir, "--template", name);
  check(made.code === 0 && !existsSync(join(dir, "package.json")) && !existsSync(join(dir, "node_modules")), `init: ${count(field(made.out, "files"))} files, no package.json, nothing installed`);
  const checked = tongue("check", dir);
  check(checked.code === 0 && field(checked.out, "ok") === true, `check: ${JSON.stringify(field(checked.out, "problems") ?? checked.err)}`);
  const built = tongue("build", dir);
  const doc = existsSync(join(dir, "dist/film.json")) ? await Effect.runPromiseExit(parseFilmDoc(readFileSync(join(dir, "dist/film.json"), "utf8"))) : null;
  check(built.code === 0 && doc !== null && Exit.isSuccess(doc) && doc.value.film.length === frames, `build: dist/film.json reads back as a version 1 film of ${frames} frames`);
  const again = tongue("build", dir);
  check(JSON.stringify(field(again.out, "files")) === JSON.stringify(field(built.out, "files")) && JSON.stringify(field(again.out, "manifest")) === JSON.stringify(field(built.out, "manifest")), "build again: the same files, the same sizes, the same source hash");
  const sheet = tongue("stills", dir, "--scale", "0.25");
  check(sheet.code === 0 && typeof field(sheet.out, "sheet") === "string", `stills: a contact sheet (${String(field(sheet.out, "sheet"))})`);
  const out = join(work, `${name}.mp4`);
  const rendered = tongue("render", dir, "--scale", "0.25", "--out", out);
  check(rendered.code === 0 && field(rendered.out, "frames") === frames, `render: ${String(field(rendered.out, "frames"))} frames in ${Number(field(rendered.out, "seconds") ?? 0).toFixed(1)} s by ${String(field(rendered.out, "workers"))} workers (${rendered.err || "ok"})`);
}

rmSync(work, { recursive: true, force: true });

console.log(failures === 0 ? "\nproject check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
