// `tongue studio` end to end, the way a person (or their agent) uses it:
//   - a project from the promo template, opened with `tongue studio`: the film loads, its frames
//     are byte-identical to Bun's, clicking a clip inspects it, Space plays and pauses
//   - an edit to film.tsx while it is open: the studio rebuilds, reloads in place (the playhead
//     stays), and draws the edited frame exactly as a fresh build in Bun does
//   - the project's dist served from another origin (CORS, latency), opened with
//     `tongue studio --remote <url>`: the same frames
// Usage: bun tools/ui-bench/studio-check.ts            (exit code 0 when everything holds)
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import "../../packages/studio/src/automation.ts";
import { bunFrameHashes } from "./bun-frames.ts";
import { serve } from "./serve.ts";

const root = join(import.meta.dir, "../..");
const cli = join(root, "packages/cli/src/bin.ts");
const work = join(import.meta.dir, "../.bench/studio-check");
let failures = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};
const run = (...args: ReadonlyArray<string>) => {
  const r = Bun.spawnSync(["bun", cli, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`tongue ${args.join(" ")} failed:\n${new TextDecoder().decode(r.stderr).slice(-1500)}`);
};

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const project = join(work, "promo");
run("init", project, "--template", "promo");
run("build", project);

const FRAMES: ReadonlyArray<number> = [30, 100, 200, 330];
const SCALE = 0.5;
const expected = await bunFrameHashes(join(project, "dist"), FRAMES, SCALE);

async function startStudio(args: ReadonlyArray<string>): Promise<{ readonly url: string; readonly stop: () => void; readonly log: () => string }> {
  const port = 4800 + Math.floor(Math.random() * 400);
  const proc = Bun.spawn(["bun", cli, "studio", ...args, "--port", String(port), "--host", "127.0.0.1"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  let log = "";
  const reader = proc.stderr.getReader();
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      log += new TextDecoder().decode(value);
    }
  })();
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i++) {
    if (await fetch(`${url}/`).then((r) => r.ok, () => false)) return { url, stop: () => proc.kill(), log: () => log };
    await Bun.sleep(250);
  }
  proc.kill();
  throw new Error(`tongue studio didn't start:\n${log}`);
}

async function settle(page: Page, timeout = 30_000): Promise<boolean> {
  return page.waitForFunction(() => window.tongueStudio?.settled() === true, undefined, { timeout }).then(() => true, () => false);
}

const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
const errors: Array<string> = [];
const newPage = async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) errors.push(`HTTP ${r.status()} for ${r.url()}`); });
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()); });
  return page;
};
const hashes = (page: Page) => page.evaluate(async ({ frames, scale }) => {
  const studio = window.tongueStudio;
  if (!studio) return [];
  const out: Array<string> = [];
  for (const f of frames) out.push(await studio.hash(f, scale));
  return out;
}, { frames: FRAMES, scale: SCALE });

const local = await startStudio([project]);
const remoteHost = serve({ mounts: [{ prefix: "/films/promo/", dir: join(project, "dist") }], cors: true, latencyMs: 60 });
let remote: Awaited<ReturnType<typeof startStudio>> | null = null;
try {
  console.log("tongue studio <project>:");
  const page = await newPage();
  const opened = performance.now();
  await page.goto(local.url);
  check(await settle(page), `opens and settles in ${(performance.now() - opened).toFixed(0)} ms (every file loaded, the frame on screen exact)`);
  const film = await page.evaluate(() => window.tongueStudio?.film());
  check(film?.project === "promo" && film.length === 375 && film.clips === 6, `the film: ${JSON.stringify(film)}`);
  check(await page.locator(".status").textContent() === "Ready" && await page.locator(".chip").textContent() === "Local · watching", "the top bar says Ready, Local · watching");
  const got = await hashes(page);
  const same = got.filter((h, i) => h === expected[i]).length;
  check(same === FRAMES.length, `${same}/${FRAMES.length} frames byte-identical to Bun's (scenes, video, image)`);

  // A clip, clicked: the inspector shows it.
  const clip = page.locator("[data-tl-clip]").nth(2);
  const clipId = await clip.getAttribute("data-id");
  await clip.click();
  const heading = await page.locator(".inspector h2").first().textContent();
  check(clipId !== null && (heading ?? "").includes(clipId) && JSON.stringify(await page.evaluate(() => window.tongueStudio?.selection())) === JSON.stringify([clipId]), `clicking clip ${clipId ?? "?"} inspects it ("${heading ?? ""}")`);

  // Space plays; the playhead moves; Space pauses.
  await page.evaluate(() => window.tongueStudio?.seek(0));
  await settle(page);
  await page.keyboard.press("Space");
  await page.waitForTimeout(1200);
  const playing = await page.evaluate(() => ({ state: window.tongueStudio?.state(), frame: window.tongueStudio?.frame() }));
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  const paused = await page.evaluate(() => window.tongueStudio?.state());
  check(playing.state === "playing" && (playing.frame ?? 0) > 15 && paused === "paused", `Space plays (frame ${playing.frame ?? "?"} after 1.2 s) and pauses`);

  // An edit while it is open: rebuilt, reloaded in place, drawn exactly.
  await page.evaluate(() => window.tongueStudio?.seek(30));
  await settle(page);
  const filmFile = join(project, "film.tsx");
  writeFileSync(filmFile, readFileSync(filmFile, "utf8").replace("Northern Light Tours", "Southern Light Tours"));
  const reloaded = await page.waitForFunction(() => [...document.querySelectorAll("[data-tl-clip] .clip-name")].some((el) => el.textContent === "Southern Light Tours"), undefined, { timeout: 30_000 }).then(() => true, () => false);
  check(reloaded, "editing film.tsx: the studio rebuilt and shows the new title in the timeline");
  await settle(page);
  check(await page.evaluate(() => window.tongueStudio?.frame()) === 30, "the playhead stayed where it was (frame 30)");
  run("build", project);
  const [edited] = await bunFrameHashes(join(project, "dist"), [30], SCALE);
  const editedHere = await page.evaluate(async (scale) => window.tongueStudio?.hash(30, scale), SCALE);
  check(edited !== undefined && editedHere === edited, "the edited frame is byte-identical to a fresh build's in Bun");

  // An edit that breaks the build: the studio says so and keeps the last film; fixing it recovers.
  const good = readFileSync(filmFile, "utf8");
  writeFileSync(filmFile, good.replace("export default (", "export default ((("));
  const failed = await page.waitForFunction(() => document.querySelector(".status")?.textContent === "Build failed", undefined, { timeout: 30_000 }).then(() => true, () => false);
  const kept = await page.evaluate(() => window.tongueStudio?.film()?.length);
  check(failed && kept === 375, "a broken edit: the top bar says Build failed, and the last film stays loaded");
  const shown = (await page.locator(".stage-error pre").textContent().catch(() => null)) ?? "";
  check(shown.includes("film.tsx"), `the stage shows the compiler's message (${shown.slice(0, 80).replace(/\s+/g, " ")}…)`);
  writeFileSync(filmFile, good);
  const recovered = await page.waitForFunction(() => document.querySelector(".status")?.textContent === "Ready", undefined, { timeout: 30_000 }).then(() => true, () => false);
  check(recovered, "fixing it: rebuilt, Ready again");
  await page.close();

  console.log("tongue studio --remote <url> (another origin, 60 ms a request):");
  remote = await startStudio(["--remote", `${remoteHost.url}/films/promo/`]);
  const far = await newPage();
  const started = performance.now();
  await far.goto(remote.url);
  check(await settle(far), `opens and settles in ${(performance.now() - started).toFixed(0)} ms`);
  check((await far.locator(".chip").textContent())?.startsWith("Remote · 127.0.0.1") === true, `the top bar says ${await far.locator(".chip").textContent()}`);
  const remoteHashes = await hashes(far);
  // The remote dist is the edited build now: compare with it.
  const now = await bunFrameHashes(join(project, "dist"), FRAMES, SCALE);
  const sameRemote = remoteHashes.filter((h, i) => h === now[i]).length;
  check(sameRemote === FRAMES.length, `${sameRemote}/${FRAMES.length} frames byte-identical to Bun's`);
  await far.close();
  check(errors.length === 0, errors.length === 0 ? "no page errors" : `page errors:\n        ${errors.join("\n        ")}`);
} finally {
  await browser.close();
  local.stop();
  remote?.stop();
  remoteHost.stop();
}
console.log(failures === 0 ? "\nstudio check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
