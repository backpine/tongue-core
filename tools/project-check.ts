// Film projects through the CLI, the way a person or an agent uses them, on every built-in template:
//   tongue init → check → build → stills → render (worker processes opening the build), then the
//   social post in `tongue dev` in headless Chrome: the browser plays film.json and the scene
//   bundles, and its frames are byte-identical to Bun's. Nothing is installed in the projects.
// Usage: bun tools/project-check.ts            (exit code 0 when everything holds)
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BunServices } from "@effect/platform-bun";
import { FilmRenderer, loadAssets } from "@tongue/engine";
import { parseFilmDoc } from "@tongue/project";
import { openFilm } from "@tongue/sdk";
import { Effect, Exit } from "effect";
import { chromium } from "playwright-core";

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

// ---------------------------------------------------------------- the social post in the browser

console.log("social-post in tongue dev, in Chrome:");
const project = join(work, "social-post");
const FRAMES: ReadonlyArray<number> = [10, 40, 80, 120, 200, 260];
const SCALE = 0.5;

async function bunHashes(): Promise<ReadonlyMap<number, string>> {
  const film = await Effect.runPromise(openFilm(project).pipe(Effect.provide(BunServices.layer)));
  const assets = await loadAssets(film.assets, async (path) => new Uint8Array(readFileSync(join(film.project.assetsDir, path))), { audio: false });
  const renderer = await FilmRenderer.create(film.plan, assets);
  const out = new Map<number, string>();
  for (const frame of FRAMES) {
    renderer.render(frame, { scale: SCALE });
    out.set(frame, new Bun.CryptoHasher("sha256").update(renderer.rgba8()).digest("hex"));
  }
  return out;
}

const port = 4600 + Math.floor(Math.random() * 300);
const dev = Bun.spawn(["bun", cli, "dev", project, "--port", String(port), "--host", "127.0.0.1"], { cwd: work, stdout: "pipe", stderr: "pipe" });
try {
  let up = false;
  for (let i = 0; i < 120 && !up; i++) {
    up = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false);
    if (!up) await Bun.sleep(250);
  }
  check(up, `tongue dev serves the project on :${port}`);
  const expected = await bunHashes();
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const errors: Array<string> = [];
  try {
    const page = await browser.newPage({ viewport: { width: 900, height: 1200 } });
    page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error" && !m.location().url.endsWith("/favicon.ico")) errors.push(`console: ${m.text()}`); });
    page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} for ${new URL(r.url()).pathname}`); });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => Reflect.get(window, "tongueReady") !== undefined, undefined, { timeout: 30_000 });
    await page.evaluate(() => Reflect.get(window, "tongueReady"));
    const info = await page.evaluate(() => {
      const p: unknown = Reflect.get(window, "tonguePlayer");
      return JSON.stringify(typeof p === "object" && p !== null ? Reflect.get(p, "info") : null);
    });
    const loaded = info.includes('"length":273') && info.includes('"width":1080');
    check(loaded, "the browser assembled the film from film.json and the bundles (273 frames, 1080 wide)");
    let same = 0;
    // Without a film there are no frames to ask for (asking would wait forever).
    for (const frame of loaded ? FRAMES : []) {
      const hex = await page.evaluate(async ({ frame, scale }) => {
        const p: unknown = Reflect.get(window, "tonguePlayer");
        const pixels = typeof p === "object" && p !== null ? Reflect.get(p, "pixels") : undefined;
        if (typeof pixels !== "function") return "no player";
        const result: unknown = await Reflect.apply(pixels, p, [frame, scale]);
        const rgba: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "rgba") : null;
        if (!(rgba instanceof Uint8Array)) return "no pixels";
        const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(rgba));
        return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
      }, { frame, scale: SCALE });
      if (hex === expected.get(frame)) same++;
      else console.log(`        frame ${frame}: browser ${hex.slice(0, 16)} vs bun ${(expected.get(frame) ?? "").slice(0, 16)}`);
    }
    check(same === FRAMES.length, `${same}/${FRAMES.length} frames byte-identical to Bun`);
    check(errors.length === 0, errors.length === 0 ? "no page errors" : `page errors:\n        ${errors.join("\n        ")}`);
  } finally {
    await browser.close();
  }
} finally {
  dev.kill();
  rmSync(work, { recursive: true, force: true });
}

console.log(failures === 0 ? "\nproject check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
