import { chromePath } from "../../scripts/chrome.ts";
// The player in headless Chrome, on builds made with the CLI and served like any static files:
//   - a promo from the template, served locally: frames byte-identical to Bun's, first frame,
//     seek latency, scrubbing, playback, previews, readiness, against BUDGETS
//   - the same build from another origin with latency (CORS, 80 ms a request): the same frames
//   - the same build read a file at a time (a file source, as from a Git commit): the same frames
//   - the hour-long bench film: load, readiness, seeks across the hour, playback
//   - the sound film: the soundtrack mixed in the browser, a window at a time, sample for sample
//     the same as Bun's, and playback keeping time with it
//   - ten minutes of footage: proxy segments loaded as frames need them, video frames decoded with
//     WebCodecs byte-identical to Bun's, seeks across the video, playback across segments; then
//     the same build from another origin at 4 MB/s
// Usage: bun tools/ui-bench/player-check.ts            (exit code 0 when everything holds)
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BUDGETS } from "@tongue-core/ui/player";
import { chromium, type Page } from "playwright-core";
import { benchFilms, makeSoundFilm } from "./films.ts";
import "./lab/lab-api.ts";
import { bunFrameHashes, bunMixHash } from "./bun-frames.ts";
import { serve } from "./serve.ts";

const root = join(import.meta.dir, "../..");
const cli = join(root, "packages/cli/src/bin.ts");
const bench = join(import.meta.dir, "../.bench");
let failures = 0;
const results: Record<string, unknown> = {};
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};
const p95 = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * 0.95))] ?? 0;
const ms = (v: number) => `${v.toFixed(0)} ms`;

function run(cmd: ReadonlyArray<string>, cwd = root): void {
  const r = Bun.spawnSync([...cmd], { cwd, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`${cmd.join(" ")} failed:\n${new TextDecoder().decode(r.stderr).slice(-1500)}`);
}

// ---------------------------------------------------------------- builds and the lab page

console.log("building:");
const promo = join(bench, "player-check/promo");
run(["rm", "-rf", promo]);
run(["bun", cli, "init", promo, "--template", "promo"]);
run(["bun", cli, "build", promo]);
const films = benchFilms();
const sceneSound = join(bench, "player-check/scene-sound");
run(["rm", "-rf", sceneSound]);
makeSoundFilm(sceneSound, false);
run(["bun", cli, "build", sceneSound]);
run(["bun", cli, "build", films.long]);
run(["bun", cli, "build", films.sound]);
run(["bun", cli, "build", films.footage]);
const labOut = join(bench, "lab");
const bundled = await Bun.build({ entrypoints: [join(import.meta.dir, "lab/player-lab.ts"), join(root, "packages/ui/src/player/worker.ts")], outdir: labOut, target: "browser", format: "esm", naming: "[name].js" });
if (!bundled.success) throw new Error(`the lab didn't bundle:\n${bundled.logs.join("\n")}`);
mkdirSync(labOut, { recursive: true });
writeFileSync(join(labOut, "index.html"), `<!doctype html><meta charset="utf-8"><title>player lab</title><body style="margin:0;background:#111"><script type="module" src="./player-lab.js"></script>`);
console.log(`  promo, the hour-long film and the lab page (${(readFileSync(join(labOut, "worker.js")).length / 1024).toFixed(0)} KB worker)`);

const local = serve({ mounts: [{ prefix: "/lab/", dir: labOut }, { prefix: "/promo/", dir: join(promo, "dist") }, { prefix: "/long/", dir: join(films.long, "dist") }, { prefix: "/sound/", dir: join(films.sound, "dist") }, { prefix: "/scene-sound/", dir: join(sceneSound, "dist") }, { prefix: "/footage/", dir: join(films.footage, "dist") }] });
const remote = serve({ mounts: [{ prefix: "/promo/", dir: join(promo, "dist") }], cors: true, latencyMs: 80 });
const slow = serve({ mounts: [{ prefix: "/footage/", dir: join(films.footage, "dist") }], cors: true, latencyMs: 80, bytesPerSecond: 4 * 1024 * 1024 });

// ---------------------------------------------------------------- Bun's frames, for comparison

const FRAMES: ReadonlyArray<number> = [0, 40, 90, 150, 220, 300, 360];
const SCALE = 0.5;

const bunMix = bunMixHash;
const bunHashes = (dist: string, frames: ReadonlyArray<number> = FRAMES) => bunFrameHashes(dist, frames, SCALE);

// ---------------------------------------------------------------- in Chrome

async function openLab(page: Page): Promise<void> {
  await page.goto(`${local.url}/lab/?workers=4&scale=${SCALE}`);
  await page.waitForFunction(() => window.lab !== undefined, undefined, { timeout: 15_000 });
}

const browser = await chromium.launch({ executablePath: chromePath, args: ["--autoplay-policy=no-user-gesture-required"] });
const pageErrors: Array<string> = [];
const newPage = async () => {
  const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  page.on("pageerror", (e) => pageErrors.push(e.message));
  page.on("pageerror", () => {});
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) pageErrors.push(`HTTP ${r.status()} for ${r.url()}`); });
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) pageErrors.push(m.text()); });
  return page;
};

try {
  console.log("a film with scene sounds and no audio files:");
  {
    const page = await newPage();
    await openLab(page);
    const peak = await page.evaluate(async () => {
      const lab = window.lab;
      if (!lab) return 0;
      await lab.loadFiles("/scene-sound/");
      let peak = 0;
      const start = AudioBufferSourceNode.prototype.start;
      AudioBufferSourceNode.prototype.start = function (when, offset, duration) {
        start.call(this, when, offset, duration);
        const buffer = this.buffer;
        if (buffer && this.context.state === "running") {
          for (const sample of buffer.getChannelData(0)) peak = Math.max(peak, Math.abs(sample));
        }
      };
      try {
        await lab.play(105, 2);
        return peak;
      } finally {
        AudioBufferSourceNode.prototype.start = start;
      }
    });
    check(peak > 0.01, `schedules audible scene-generated audio during playback (peak ${peak.toFixed(3)})`);
    await page.close();
  }

  const expected = await bunHashes(join(promo, "dist"));

  console.log("promo, served locally:");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate(() => window.lab?.load("/promo/"));
    check(loaded !== undefined && loaded.frames === 375, `loads: ${loaded?.frames ?? "?"} frames, ${loaded?.width ?? "?"}×${loaded?.height ?? "?"}`);
    check((loaded?.ms ?? Infinity) <= BUDGETS.firstFrameMs, `first frame on screen in ${ms(loaded?.ms ?? 0)} (budget ${BUDGETS.firstFrameMs})`);
    const ready = await page.evaluate(() => window.lab?.ready());
    check(ready !== undefined && ready.failed === 0, `every file loaded in ${ms(ready?.ms ?? 0)}: ${ready?.files ?? "?"} files, ${((ready?.bytes ?? 0) / 1024).toFixed(0)} KB`);
    const ranges = await page.evaluate(() => window.lab?.ranges());
    check(JSON.stringify(ranges) === JSON.stringify([{ from: 0, to: 375 }]), `the whole film is ready to draw (${JSON.stringify(ranges)})`);
    const hashes = await page.evaluate(({ frames, scale }) => window.lab?.hashes(frames, scale), { frames: FRAMES, scale: SCALE });
    const same = (hashes ?? []).filter((h, i) => h === expected[i]).length;
    check(same === FRAMES.length, `${same}/${FRAMES.length} frames byte-identical to Bun at ${SCALE}×`);
    const targets = Array.from({ length: 24 }, (_, i) => (i * 157 + 31) % 375);
    const seeks = (await page.evaluate((frames) => window.lab?.seeks(frames), targets)) ?? [];
    check(seeks.length === targets.length && p95(seeks) <= BUDGETS.seekP95Ms, `seeks: p95 ${ms(p95(seeks))}, max ${ms(Math.max(...seeks))} (budget p95 ${BUDGETS.seekP95Ms})`);
    const scrub = await page.evaluate(() => window.lab?.scrub(0, 370, 2000));
    check((scrub?.shownPerSecond ?? 0) >= BUDGETS.scrubFps, `scrubbing: ${(scrub?.shownPerSecond ?? 0).toFixed(1)} frames a second shown, ${(scrub?.sharpPerSecond ?? 0).toFixed(1)} sharp (budget ${BUDGETS.scrubFps})`);
    const play = await page.evaluate(() => window.lab?.play(10, 4));
    const dropped = play ? ((play.skipped + (play.stallMs / 1000) * 30) / play.seconds) * 60 : Infinity;
    check(play !== undefined && dropped <= BUDGETS.droppedPerMinute, `playing 4 s: ${play?.shown ?? 0} frames shown, ${play?.skipped ?? "?"} skipped, ${play?.stalls ?? "?"} stalls (${ms(play?.stallMs ?? 0)}) → ${dropped.toFixed(1)} dropped a minute (budget ${BUDGETS.droppedPerMinute})`);
    const preview = await page.evaluate(() => window.lab?.preview(200, 160));
    check(preview !== undefined && preview.width === 160, `a 160-wide preview in ${ms(preview?.ms ?? 0)} (${preview?.width ?? "?"}×${preview?.height ?? "?"})`);
    const errors = (await page.evaluate(() => window.lab?.errors())) ?? [];
    check(errors.length === 0, errors.length === 0 ? "no player errors" : `player errors: ${errors.join("; ")}`);
    results["promo"] = { loaded, ready, seeks, scrub, play, preview };
    await page.close();
  }

  console.log("promo, from another origin with 80 ms latency:");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate((url) => window.lab?.load(url), `${remote.url}/promo/`);
    check(loaded !== undefined && loaded.frames === 375, `loads across origins in ${ms(loaded?.ms ?? 0)}`);
    const ready = await page.evaluate(() => window.lab?.ready());
    check(ready !== undefined && ready.failed === 0, `every file in ${ms(ready?.ms ?? 0)}`);
    const hashes = await page.evaluate(({ frames, scale }) => window.lab?.hashes(frames, scale), { frames: FRAMES, scale: SCALE });
    const same = (hashes ?? []).filter((h, i) => h === expected[i]).length;
    check(same === FRAMES.length, `${same}/${FRAMES.length} frames byte-identical to Bun`);
    const assetRequests = remote.requests.filter((r) => r.path.includes("/assets/") && r.status === 200);
    const distinct = new Set(assetRequests.map((r) => r.path)).size;
    check(distinct === assetRequests.length, `each asset file fetched once (${assetRequests.length} requests for ${distinct} files)`);
    results["remote"] = { loaded, ready };
    await page.close();
  }

  console.log("promo, read a file at a time (a file source, as from a Git commit):");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate(() => window.lab?.loadFiles("/promo/"));
    check(loaded !== undefined && loaded.frames === 375, `loads: ${loaded?.frames ?? "?"} frames, first frame in ${ms(loaded?.ms ?? 0)}`);
    const ready = await page.evaluate(() => window.lab?.ready());
    check(ready !== undefined && ready.failed === 0, `every file read in ${ms(ready?.ms ?? 0)}: ${ready?.files ?? "?"} files`);
    const hashes = await page.evaluate(({ frames, scale }) => window.lab?.hashes(frames, scale), { frames: FRAMES, scale: SCALE });
    const same = (hashes ?? []).filter((h, i) => h === expected[i]).length;
    check(same === FRAMES.length, `${same}/${FRAMES.length} frames byte-identical to Bun`);
    const reads = (await page.evaluate(() => window.lab?.reads())) ?? [];
    check(reads[0] === "build.json" && new Set(reads).size === reads.length, `the manifest first, and each file read once (${reads.length} reads)`);
    const errors = (await page.evaluate(() => window.lab?.errors())) ?? [];
    check(errors.length === 0, errors.length === 0 ? "no player errors" : `player errors: ${errors.join("; ")}`);
    results["files"] = { loaded, ready };
    await page.close();
  }

  console.log("the hour-long film (1,110 clips), served locally:");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate(() => window.lab?.load("/long/"));
    check(loaded !== undefined && loaded.frames === 108_225, `loads ${loaded?.frames ?? "?"} frames, first frame in ${ms(loaded?.ms ?? 0)} (budget ${BUDGETS.firstFrameMs})`);
    check((loaded?.ms ?? Infinity) <= BUDGETS.firstFrameMs, "first frame within budget");
    const ready = await page.evaluate(() => window.lab?.ready());
    check(ready !== undefined && ready.failed === 0, `every file loaded in ${ms(ready?.ms ?? 0)}`);
    const targets = Array.from({ length: 30 }, (_, i) => (i * 36_073 + 911) % 108_225);
    const seeks = (await page.evaluate((frames) => window.lab?.seeks(frames), targets)) ?? [];
    check(seeks.length === targets.length && p95(seeks) <= BUDGETS.seekP95Ms, `seeks across the hour: p95 ${ms(p95(seeks))}, max ${ms(Math.max(...seeks))} (budget p95 ${BUDGETS.seekP95Ms})`);
    const play = await page.evaluate(() => window.lab?.play(54_000, 4));
    const dropped = play ? ((play.skipped + (play.stallMs / 1000) * 30) / play.seconds) * 60 : Infinity;
    check(play !== undefined && dropped <= BUDGETS.droppedPerMinute, `playing 4 s from the middle: ${play?.shown ?? 0} shown, ${play?.skipped ?? "?"} skipped, ${play?.stalls ?? "?"} stalls → ${dropped.toFixed(1)} dropped a minute`);
    const errors = (await page.evaluate(() => window.lab?.errors())) ?? [];
    check(errors.length === 0, errors.length === 0 ? "no player errors" : `player errors: ${errors.join("; ")}`);
    results["long"] = { loaded, ready, seeks, play };
    await page.close();
  }
  console.log("the sound film (keys over a tone):");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate(() => window.lab?.load("/sound/"));
    check(loaded !== undefined && loaded.frames === 300, `loads: ${loaded?.frames ?? "?"} frames`);
    const windows: ReadonlyArray<readonly [number, number]> = [[0, 150], [150, 300], [37, 81]];
    let same = 0, peak = 0;
    for (const [from, to] of windows) {
      const browser = await page.evaluate(({ from, to }) => window.lab?.mix(from, to), { from, to });
      peak = Math.max(peak, browser?.peak ?? 0);
      if (browser?.hash === (await bunMix(join(films.sound, "dist"), from, to))) same++;
    }
    check(same === windows.length && peak > 0.05, `${same}/${windows.length} windows of the soundtrack sample-identical to Bun's (peak ${peak.toFixed(2)})`);
    const play = await page.evaluate(() => window.lab?.play(0, 4));
    const dropped = play ? ((play.skipped + (play.stallMs / 1000) * 30) / play.seconds) * 60 : Infinity;
    check(play !== undefined && dropped <= BUDGETS.droppedPerMinute, `playing 4 s with sound: ${play?.shown ?? 0} shown, ${play?.skipped ?? "?"} skipped, ${play?.stalls ?? "?"} stalls → ${dropped.toFixed(1)} dropped a minute`);
    const half = await page.evaluate(async () => {
      const lab = window.lab;
      if (!lab) return;
      lab.player.setPlaybackRate(0.5);
      const stats = await lab.play(0, 2);
      return { end: lab.player.frame, shown: stats.shown };
    });
    check(half !== undefined && half.end >= 24 && half.end <= 33 && half.shown >= 20, `0.5× with sound: ends at frame ${half?.end ?? "?"} after 2 s`);
    const switched = await page.evaluate(async () => {
      const player = window.lab?.player;
      if (!player) return;
      player.play();
      const untilFrame = (frame: number) => new Promise<boolean>((resolve) => {
        const off = player.on("frame", (event) => {
          if (event.frame < frame) return;
          clearTimeout(timeout);
          off();
          resolve(true);
        });
        const timeout = setTimeout(() => { off(); resolve(false); }, 2000);
      });
      const resumed = await untilFrame(player.frame + 4);
      const before = player.frame;
      player.setPlaybackRate(2.4);
      const after = player.frame;
      const advanced = await untilFrame(before + 55);
      player.pause();
      return resumed && advanced && before === after && player.playbackRate === 2.4;
    });
    check(switched === true, "switches from 0.5× to 2.4× during audio playback without moving the playhead");
    const errors = (await page.evaluate(() => window.lab?.errors())) ?? [];
    check(errors.length === 0, errors.length === 0 ? "no player errors" : `player errors: ${errors.join("; ")}`);
    await page.close();
  }
  console.log("pitch-preserving preview of a 330 Hz tone:");
  {
    const page = await newPage();
    await openLab(page);
    const pitches = await page.evaluate(async () => {
      const lab = window.lab;
      if (!lab) return [];
      await lab.loadFiles("/sound/");
      let analyser: AnalyserNode | null = null;
      const createGain = AudioContext.prototype.createGain;
      AudioContext.prototype.createGain = function () {
        const gain = createGain.call(this);
        if (!analyser) {
          analyser = this.createAnalyser();
          analyser.fftSize = 8192;
          analyser.smoothingTimeConstant = 0;
          gain.connect(analyser);
        }
        return gain;
      };
      const { player } = lab;
      const measure = async (rate: number, from: number) => {
        const deadline = performance.now() + 2500;
        while (player.frame < from + Math.ceil(rate * 15) && performance.now() < deadline) {
          await new Promise(requestAnimationFrame);
        }
        const probe = analyser;
        if (!probe || player.frame < from + Math.ceil(rate * 15)) return { rate, frequency: 0, decibels: -Infinity };
        const spectrum = new Float32Array(probe.frequencyBinCount);
        probe.getFloatFrequencyData(spectrum);
        const binHz = probe.context.sampleRate / probe.fftSize;
        let frequency = 0, decibels = -Infinity;
        for (let bin = Math.ceil(200 / binHz); bin < 1500 / binHz; bin++) {
          const magnitude = spectrum[bin] ?? -Infinity;
          if (magnitude > decibels) { decibels = magnitude; frequency = bin * binHz; }
        }
        return { rate, frequency, decibels };
      };
      try {
        player.seek(30);
        player.setPlaybackRate(2);
        player.play();
        const faster = await measure(2, 30);
        const before = player.frame;
        player.setPlaybackRate(4);
        const stayed = player.frame === before;
        const fastest = await measure(4, before);
        player.seek(150);
        const afterSeek = await measure(4, 150);
        return stayed ? [faster, fastest, afterSeek] : [];
      } finally {
        player.pause();
        AudioContext.prototype.createGain = createGain;
      }
    });
    check(pitches?.length === 3 && pitches.every(({ frequency, decibels }) => Math.abs(frequency - 330) < 12 && decibels > -60),
      `actual output at 2×, 4×, and after a seek: ${pitches?.map(({ frequency }) => `${frequency.toFixed(0)} Hz`).join(", ") ?? "?"}`);
    await page.close();
  }
  console.log("ten minutes of footage, served locally:");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate(() => window.lab?.load("/footage/"));
    check(loaded !== undefined && loaded.frames === 18_165, `first frame in ${ms(loaded?.ms ?? 0)} of ${loaded?.frames ?? "?"} frames (budget ${BUDGETS.firstFrameMs})`);
    const early = (await page.evaluate(() => window.lab?.ranges())) ?? [];
    const ready = await page.evaluate(() => window.lab?.ready());
    check(ready !== undefined && ready.failed === 0, `every file in ${ms(ready?.ms ?? 0)}: ${ready?.files ?? "?"} files, ${((ready?.bytes ?? 0) / 1024 / 1024).toFixed(1)} MB (ready at first: ${early.length} stretch${early.length === 1 ? "" : "es"})`);
    const frames = [100, 1_000, 4_321, 9_000, 13_337, 17_900];
    const hashes = await page.evaluate(({ frames, scale }) => window.lab?.hashes(frames, scale), { frames, scale: SCALE });
    const expected = await bunHashes(join(films.footage, "dist"), frames);
    const same = (hashes ?? []).filter((h, i) => h === expected[i]).length;
    check(same === frames.length, `${same}/${frames.length} frames of the footage byte-identical to Bun's (video decoded with WebCodecs)`);
    const targets = Array.from({ length: 30 }, (_, i) => 100 + ((i * 6_007) % 17_900));
    const seeks = (await page.evaluate((frames) => window.lab?.seeks(frames), targets)) ?? [];
    check(seeks.length === targets.length && p95(seeks) <= BUDGETS.seekP95Ms, `seeks across the video: p95 ${ms(p95(seeks))}, max ${ms(Math.max(...seeks))} (budget p95 ${BUDGETS.seekP95Ms})`);
    const scrub = await page.evaluate(() => window.lab?.scrub(3_000, 3_600, 2000));
    check((scrub?.shownPerSecond ?? 0) >= BUDGETS.scrubFps, `scrubbing through video: ${(scrub?.shownPerSecond ?? 0).toFixed(1)} frames a second, ${(scrub?.sharpPerSecond ?? 0).toFixed(1)} sharp (budget ${BUDGETS.scrubFps})`);
    const play = await page.evaluate(() => window.lab?.play(7_150, 6));
    const dropped = play ? ((play.skipped + (play.stallMs / 1000) * 30) / play.seconds) * 60 : Infinity;
    check(play !== undefined && dropped <= BUDGETS.droppedPerMinute, `playing 6 s across segment edges: ${play?.shown ?? 0} shown, ${play?.skipped ?? "?"} skipped, ${play?.stalls ?? "?"} stalls (${ms(play?.stallMs ?? 0)}) → ${dropped.toFixed(1)} dropped a minute`);
    const errors = (await page.evaluate(() => window.lab?.errors())) ?? [];
    check(errors.length === 0, errors.length === 0 ? "no player errors" : `player errors: ${errors.join("; ")}`);
    results["footage"] = { loaded, ready, seeks, scrub, play };
    await page.close();
  }

  console.log("the footage from another origin at 4 MB/s, 80 ms a request:");
  {
    const page = await newPage();
    await openLab(page);
    const loaded = await page.evaluate((url) => window.lab?.load(url), `${slow.url}/footage/`);
    check(loaded !== undefined && loaded.frames === 18_165, `first frame in ${ms(loaded?.ms ?? 0)}, before the rest of the video has loaded`);
    // A jump far ahead, to footage nobody has fetched yet: its segment is fetched first.
    const far = (await page.evaluate(() => window.lab?.seeks([15_000]))) ?? [];
    check(far.length === 1, `a jump 8 minutes ahead, to footage not yet fetched: on screen in ${ms(far[0] ?? 0)}`);
    const hashes = await page.evaluate(({ frames, scale }) => window.lab?.hashes(frames, scale), { frames: [15_000], scale: SCALE });
    const expected = await bunHashes(join(films.footage, "dist"), [15_000]);
    check(hashes?.[0] === expected[0], "that frame is byte-identical to Bun's too");
    const fast = await page.evaluate(async () => {
      const lab = window.lab;
      if (!lab) return;
      lab.player.setPlaybackRate(4);
      const stats = await lab.play(15_000, 6);
      return { end: lab.player.frame, shown: stats.shown, stallMs: stats.stallMs };
    });
    check(fast !== undefined && fast.end >= 15_540 && fast.shown >= 100 && fast.stallMs < 500, `4.0× remote footage: ends at frame ${fast?.end ?? "?"} after 6 s, ${fast?.shown ?? 0} shown, ${ms(fast?.stallMs ?? 0)} stalled`);
    const errors = (await page.evaluate(() => window.lab?.errors())) ?? [];
    check(errors.length === 0, errors.length === 0 ? "no player errors" : `player errors: ${errors.join("; ")}`);
    results["footageRemote"] = { loaded, far };
    await page.close();
  }

  check(pageErrors.length === 0, pageErrors.length === 0 ? "no page errors" : `page errors:\n        ${pageErrors.join("\n        ")}`);
} finally {
  await browser.close();
  local.stop();
  remote.stop();
  slow.stop();
}

mkdirSync(join(bench, "results"), { recursive: true });
writeFileSync(join(bench, "results/player.json"), `${JSON.stringify(results, null, 2)}\n`);
console.log(failures === 0 ? "\nplayer check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
