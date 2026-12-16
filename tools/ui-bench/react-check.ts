import { chromePath } from "../../scripts/chrome.ts";
// The React primitives in headless Chrome, on the hour-long bench film's film.json (1,110 clips),
// with no player: the check plays the playhead and drives a real mouse and keyboard.
//   - mounting the timeline; playing without a React commit; zooming and panning within a frame
//     (BUDGETS); the zoom staying anchored at the pointer
//   - clicking and Shift-clicking clips; scrubbing the ruler; the keyboard
// Usage: bun tools/ui-bench/react-check.ts            (exit code 0 when everything holds)
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGETS } from "@tongue-core/ui/timeline";
import { chromium } from "playwright-core";
import "../../packages/ui/lab/timeline-lab-api.ts";
import { benchFilms } from "./films.ts";
import { serve } from "./serve.ts";

const root = join(import.meta.dir, "../..");
const cli = join(root, "packages/cli/src/bin.ts");
const bench = join(import.meta.dir, "../.bench");
let failures = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};
const ms = (v: number) => `${v.toFixed(1)} ms`;

const films = benchFilms();
const built = Bun.spawnSync(["bun", cli, "build", films.long], { cwd: root, stdout: "pipe", stderr: "pipe" });
if (built.exitCode !== 0) throw new Error(new TextDecoder().decode(built.stderr));
const labOut = join(bench, "react-lab");
const bundled = await Bun.build({ entrypoints: [join(root, "packages/ui/lab/timeline-lab.tsx")], outdir: labOut, target: "browser", format: "esm", naming: "[name].js", define: { "process.env.NODE_ENV": JSON.stringify("production") } });
if (!bundled.success) throw new Error(`the lab didn't bundle:\n${bundled.logs.join("\n")}`);
mkdirSync(labOut, { recursive: true });
writeFileSync(join(labOut, "index.html"), `<!doctype html><meta charset="utf-8"><title>timeline lab</title><script type="module" src="./timeline-lab.js"></script>`);
const local = serve({ mounts: [{ prefix: "/lab/", dir: labOut }, { prefix: "/long/", dir: join(films.long, "dist") }] });

const browser = await chromium.launch({ executablePath: chromePath });
try {
  const page = await browser.newPage({ viewport: { width: 1400, height: 700 } });
  const pageErrors: Array<string> = [];
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) pageErrors.push(`HTTP ${r.status()} for ${r.url()}`); });
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) pageErrors.push(m.text()); });
  await page.goto(`${local.url}/lab/`);
  await page.waitForFunction(() => window.timelineLab !== undefined, undefined, { timeout: 15_000 });

  console.log("the hour-long film's timeline:");
  const loaded = await page.evaluate(() => window.timelineLab?.load("/long/film.json"));
  check(loaded !== undefined && loaded.rows === 2 && loaded.clips === 1110 && loaded.drawn < loaded.clips / 4, `mounted in ${ms(loaded?.ms ?? 0)}: ${loaded?.clips ?? "?"} clips on ${loaded?.rows ?? "?"} rows, the whole hour drawn as ${loaded?.drawn ?? "?"} elements (slivers join runs)`);

  const still = await page.evaluate(() => window.timelineLab?.play(120, false));
  check(still !== undefined && still.commits / still.frames <= BUDGETS.commitsPerPlaybackFrame, `playing 120 frames: ${still?.commits ?? "?"} React commits (budget ${BUDGETS.commitsPerPlaybackFrame} a frame)`);

  const zoom = await page.evaluate(() => window.timelineLab?.zoom(60, -60, 600));
  check(zoom !== undefined && zoom.p95 <= BUDGETS.timelineFrameP95Ms, `zooming in, 60 steps: p95 ${ms(zoom?.p95 ?? 0)}, max ${ms(zoom?.max ?? 0)} of work a step; frames ${ms(zoom?.frameP95 ?? 0)} apart (p95); ${zoom?.commits ?? "?"} commits (budget ${BUDGETS.timelineFrameP95Ms} ms)`);
  check(zoom !== undefined && zoom.anchorDrift < 0.5, `the frame under the pointer stayed there (drift ${(zoom?.anchorDrift ?? 0).toFixed(3)} frames)`);
  const view = await page.evaluate(() => window.timelineLab?.view());
  const pan = await page.evaluate(() => window.timelineLab?.pan(120, 40));
  check(pan !== undefined && pan.p95 <= BUDGETS.timelineFrameP95Ms, `panning 120 steps of 40 px at ${(view?.pxPerFrame ?? 0).toFixed(2)} px a frame: p95 ${ms(pan?.p95 ?? 0)}, frames ${ms(pan?.frameP95 ?? 0)} apart; ${pan?.commits ?? "?"} commits`);
  const out = await page.evaluate(() => window.timelineLab?.zoom(60, 60, 600));
  check(out !== undefined && out.p95 <= BUDGETS.timelineFrameP95Ms, `zooming back out: p95 ${ms(out?.p95 ?? 0)}, max ${ms(out?.max ?? 0)}; ${out?.commits ?? "?"} commits`);

  // Zoomed in (about 130 frames in view), playing past the right edge pages the view on.
  await page.evaluate(() => window.timelineLab?.zoom(45, -100, 0));
  const follow = await page.evaluate(() => window.timelineLab?.play(400, true));
  check(follow !== undefined && follow.scrolled && follow.commits <= 6, `playing zoomed in with follow on: the view paged on (${follow?.commits ?? "?"} commits in ${follow?.frames ?? "?"} frames)`);

  console.log("pointer and keyboard:");
  await page.evaluate(() => window.timelineLab?.commands());
  const first = await page.evaluate(() => window.timelineLab?.clipBox(0));
  const firstAt = first ? { x: first.x + Math.min(first.width / 2, 20), y: first.y + first.height / 2 } : { x: 0, y: 0 };
  const firstId = await page.evaluate(({ x, y }) => window.timelineLab?.clipIdAt(x, y), firstAt);
  await page.mouse.click(firstAt.x, firstAt.y);
  const one = await page.evaluate(() => window.timelineLab?.selection());
  check(firstId !== null && JSON.stringify(one) === JSON.stringify([firstId]), `a click selects a clip (${JSON.stringify(one)})`);
  const third = await page.evaluate(() => window.timelineLab?.clipBox(2));
  if (third) {
    await page.keyboard.down("Shift");
    await page.mouse.click(third.x + Math.min(third.width / 2, 20), third.y + third.height / 2);
    await page.keyboard.up("Shift");
  }
  const extended = (await page.evaluate(() => window.timelineLab?.selection())) ?? [];
  check(extended.length >= 2, `Shift-click extends the selection (${extended.length} clips)`);
  const ruler = await page.evaluate(() => window.timelineLab?.rulerBox());
  if (ruler) {
    await page.mouse.move(ruler.x + 100, ruler.y + ruler.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(ruler.x + 100 + i * 30, ruler.y + ruler.height / 2);
    await page.mouse.up();
  }
  const seeks = ((await page.evaluate(() => window.timelineLab?.commands())) ?? []).filter((c) => c.startsWith("seek")).map((c) => Number(c.slice(5)));
  const rising = seeks.every((f, i) => i === 0 || f >= (seeks[i - 1] ?? 0));
  check(seeks.length >= 10 && rising, `scrubbing the ruler sent ${seeks.length} seeks, rising (${seeks[0] ?? "?"} → ${seeks[seeks.length - 1] ?? "?"})`);
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Space");
  const keyed = (await page.evaluate(() => window.timelineLab?.commands())) ?? [];
  const last = seeks[seeks.length - 1] ?? -1;
  check(keyed[0] === `seek ${last + 1}` && keyed[1]?.startsWith("seek") === true && keyed[2] === "play", `→, ↓ and Space: ${keyed.join(", ")}`);
  const errors = [...((await page.evaluate(() => window.timelineLab?.errors())) ?? []), ...pageErrors];
  check(errors.length === 0, errors.length === 0 ? "no page errors" : `errors: ${errors.join("; ")}`);
  mkdirSync(join(bench, "results"), { recursive: true });
  writeFileSync(join(bench, "results/timeline.json"), `${JSON.stringify({ loaded, still, zoom, pan, out, follow }, null, 2)}\n`);
} finally {
  await browser.close();
  local.stop();
}
console.log(failures === 0 ? "\nreact check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
