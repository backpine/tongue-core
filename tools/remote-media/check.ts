import { chromePath } from "../../scripts/chrome.ts";
// A remote-media project through build, a Git-style browser player, and final rendering.
// Default: deterministic two-minute media. --cut <id>: use an existing tongue-dev cut read-only.
// --player-only: stop after the browser player's checks (no render benchmarks).
import { mkdir, readFile, readdir, symlink, rm } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { audioClips, loadAssets, mixWindow } from "@tongue-core/engine";
import { acquireMedia, buildFilm, openFilm, renderVideo, TongueServices, type MediaOptions } from "@tongue-core/sdk";
import { Effect, Schema } from "effect";
import { chromium } from "playwright-core";
import { bunFrameHashes } from "../ui-bench/bun-frames.ts";
import "../ui-bench/lab/lab-api.ts";

declare global { interface Window { remoteAudioPeaks?: Array<number> } }

const root = join(import.meta.dir, "../.bench/remote-media");
await mkdir(root, { recursive: true });
const run = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(effect.pipe(Effect.provide(TongueServices.layer)));
const args = process.argv.slice(2);
const cutAt = args.indexOf("--cut");
const cutId = cutAt < 0 ? null : args[cutAt + 1];
const playerOnly = args.includes("--player-only");
const label = cutId ?? "synthetic";
const work = join(root, label);
await mkdir(work, { recursive: true });
const requests: Array<{ readonly path: string; bytes: number }> = [];
const sources = new Map<string, string>();
let faults = 0;
let delayedInfo: string | null = null;
/** How long the media host takes to answer each preview: a CDN that isn't caching takes a good part of a second. */
let mediaLatencyMs = 40;
const server = Bun.serve({ port: 0, hostname: "127.0.0.1", async fetch(request) {
  const path = new URL(request.url).pathname;
  const file = sources.get(path) ?? (path.startsWith("/media/") ? join(work, "store", path.slice(7)) : path.startsWith("/lab/") ? join(work, "lab", path.slice(5)) : path.startsWith("/build/") ? join(work, "remote/dist", path.slice(7)) : null);
  if (!file || !await Bun.file(file).exists()) return new Response("missing", { status: 404 });
  if (path === delayedInfo) { delayedInfo = null; return new Response("temporary metadata failure", { status: 503, headers: { "access-control-allow-origin": "*" } }); }
  if (faults > 0 && path.startsWith("/media/") && path.endsWith(".mp4")) { faults--; return new Response("temporary", { status: 503, headers: { "access-control-allow-origin": "*" } }); }
  if (path.startsWith("/media/")) await Bun.sleep(mediaLatencyMs);
  const entry = { path, bytes: 0 }; requests.push(entry);
  const body = Bun.file(file).stream().pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(bytes, controller) { entry.bytes += bytes.length; controller.enqueue(bytes); } }));
  const type = path.endsWith(".js") ? "text/javascript" : path.endsWith(".html") ? "text/html" : "application/octet-stream";
  return new Response(body, { headers: { "access-control-allow-origin": "*", "content-type": type } });
} });
// A real cut's originals are hundreds of megabytes: they get the SDK's own timeout for originals.
const media: MediaOptions = { cacheDir: join(work, "cache"), timeoutMs: cutId ? 30 * 60_000 : 30_000, store: { directory: join(work, "store"), baseUrl: `${server.url.href}media/` } };
const Source = Schema.Struct({ kind: Schema.String, url: Schema.String, sha256: Schema.String });
const Cut = Schema.Struct({ cut: Schema.Struct({ durationMs: Schema.Number, files: Schema.Array(Source) }) });
let duration = 120;
let channels: ReadonlyArray<typeof Source.Type>;
const ffmpeg = (...values: ReadonlyArray<string>) => { const result = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...values], { stderr: "pipe" }); if (result.exitCode !== 0) throw new Error(result.stderr.toString()); };
const check = (condition: boolean, message: string) => { if (!condition) throw new Error(message); console.log(`ok  ${message}`); };
/** Checks that report and carry on, so one run says everything that is wrong; the run fails after them. */
const misses: Array<string> = [];
const expect = (condition: boolean, message: string) => { if (!condition) misses.push(message); console.log(`${condition ? "ok  " : "FAIL"}  ${message}`); };
const hashFile = async (file: string) => new Bun.CryptoHasher("sha256").update(await readFile(file)).digest("hex");

try {
  if (cutId) {
    const result = Bun.spawnSync(["tongue-dev", "cut", "show", cutId, "--json"], { stderr: "pipe" });
    if (result.exitCode !== 0) throw new Error(result.stderr.toString());
    const json: unknown = JSON.parse(result.stdout.toString());
    const cut = Schema.decodeUnknownSync(Cut)(json).cut;
    duration = cut.durationMs / 1000;
    channels = cut.files.filter((file) => ["screen", "camera", "microphone"].includes(file.kind));
  } else {
    const recipes = [
      { kind: "screen", name: "screen.mp4", args: ["-f", "lavfi", "-i", `testsrc2=size=640x360:rate=30:duration=${duration}`, "-c:v", "libx264", "-preset", "ultrafast", "-g", "250", "-pix_fmt", "yuv420p"] },
      { kind: "camera", name: "camera.mp4", args: ["-f", "lavfi", "-i", `testsrc=size=320x180:rate=30:duration=${duration}`, "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p"] },
      { kind: "microphone", name: "voice.wav", args: ["-f", "lavfi", "-i", `sine=frequency=440:sample_rate=48000:duration=${duration}`, "-ac", "2", "-c:a", "pcm_s16le"] },
    ];
    const generated: Array<typeof Source.Type> = [];
    for (const recipe of recipes) {
      const file = join(work, recipe.name);
      if (!await Bun.file(file).exists()) ffmpeg(...recipe.args, file);
      sources.set(`/originals/${recipe.name}`, file);
      generated.push({ kind: recipe.kind, url: `${server.url.href}originals/${recipe.name}`, sha256: await hashFile(file) });
    }
    channels = generated;
  }
  const frames = Math.ceil(duration * 30);
  for (const name of ["remote", "local"]) {
    const project = join(work, name);
    await mkdir(join(project, "scenes"), { recursive: true });
    await Bun.write(join(project, "tongue.json"), JSON.stringify({ name, tongue: "0.1.0" }));
    const declarations: Array<string> = ['import { audio, video } from "@tongue-core/film";'];
    for (const channel of channels) {
      const acquired = name === "local" ? await Effect.runPromise(acquireMedia(channel.kind, channel.url, channel.sha256, media)) : null;
      const source = acquired?.file ?? channel.url;
      const id = channel.kind === "microphone" ? "voice" : channel.kind;
      declarations.push(`export const ${id} = ${id === "voice" ? "audio" : "video"}(${JSON.stringify(source)}, { name: ${JSON.stringify(id)}, sha256: ${JSON.stringify(channel.sha256)} });`);
    }
    await Bun.write(join(project, "assets.ts"), declarations.join("\n"));
    await Bun.write(join(project, "scenes/footage.tsx"), `import { scene } from "@tongue-core/film"; import { screen, camera } from "../assets.ts"; export default scene({ name: "footage", duration: ${frames}, render: () => <div style={{ width: 1920, height: 1080, background: "#182335" }}><video src={screen} style={{ position: "absolute", left: 80, top: 50, width: 1760, height: 980, borderRadius: 20 }} /><video src={camera} style={{ position: "absolute", left: 1420, top: 760, width: 400, height: 225, borderRadius: 20 }} /></div> });`);
    await Bun.write(join(project, "film.tsx"), `import { Film, Track, Clip } from "@tongue-core/film"; import footage from "./scenes/footage.tsx"; import { voice } from "./assets.ts"; export default <Film width={1920} height={1080} fps={30}><Track id="main"><Clip scene={footage} id="footage" /></Track><Track id="audio"><Clip audio={voice} id="voice" in={0} out={${duration}} /></Track></Film>;`);
  }
  const buildStarted = performance.now();
  const built = await run(buildFilm(join(work, "remote"), { media }));
  const buildMs = performance.now() - buildStarted;
  check(!(await readdir(join(work, "remote/dist"))).includes("assets"), "remote build contains code and manifests without media");
  // A reference folder binds the exact prepared preview bytes for Bun's parity checks.
  const reference = join(work, "reference");
  await rm(reference, { recursive: true, force: true });
  for (const file of built.build.files) await Bun.write(join(reference, file.path), file.text);
  for (const file of built.build.manifest.assets.files) {
    if (!file.url) throw new Error("expected remote media");
    const target = join(reference, "assets", file.path); await mkdir(dirname(target), { recursive: true });
    await symlink(join(work, "store", basename(new URL(file.url).pathname)), target);
  }
  const lab = join(work, "lab");
  const bundle = await Bun.build({ entrypoints: [join(import.meta.dir, "../ui-bench/lab/player-lab.ts"), join(import.meta.dir, "../../packages/ui/src/player/worker.ts")], target: "browser", format: "esm", outdir: lab, naming: "[name].js" });
  if (!bundle.success) throw new Error(bundle.logs.join("\n"));
  await Bun.write(join(lab, "index.html"), '<!doctype html><body><script type="module" src="./player-lab.js"></script>');
  const browser = await chromium.launch({ executablePath: chromePath, args: ["--autoplay-policy=no-user-gesture-required"] });
  const labServer = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(request) {
    const path = new URL(request.url).pathname;
    if (!path.startsWith("/lab/")) return new Response("missing", { status: 404 });
    return new Response(Bun.file(join(lab, path.slice(5))), { headers: { "content-type": path.endsWith(".js") ? "text/javascript" : "text/html" } });
  } });
  let ui: unknown;
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const createGain = AudioContext.prototype.createGain;
      AudioContext.prototype.createGain = function(this: AudioContext) {
        const gain = createGain.call(this), analyser = this.createAnalyser(), silent = createGain.call(this);
        analyser.fftSize = 256; silent.gain.value = 0;
        gain.connect(analyser); analyser.connect(silent); silent.connect(this.destination);
        const peaks: Array<number> = []; window.remoteAudioPeaks = peaks;
        const data = new Float32Array(256);
        setInterval(() => { analyser.getFloatTimeDomainData(data); let peak = 0; for (const value of data) peak = Math.max(peak, Math.abs(value)); peaks.push(peak); if (peaks.length > 400) peaks.shift(); }, 100);
        return gain;
      };
    });
    const errors: Array<string> = []; page.on("pageerror", (error) => errors.push(error.message));
    const originalRequests: Array<string> = [];
    const originalUrls = new Set(channels.map((channel) => channel.url));
    page.on("request", (request) => { if (originalUrls.has(request.url())) originalRequests.push(request.url()); });
    await page.goto(`${labServer.url.href}lab/index.html?workers=4&scale=0.5&mediaAhead=5&mediaCacheBytes=8388608`);
    await page.waitForFunction(() => window.lab !== undefined);
    const start = requests.length;
    faults = 1;
    const info = built.build.manifest.assets.files.find((file) => file.path === "video/screen/info.json");
    delayedInfo = info?.url ? new URL(info.url).pathname : null;
    const loaded = await page.evaluate((build) => window.lab?.loadFiles(build), `${server.url.href}build/`);
    check(loaded !== undefined && loaded.ms < 3000, `first frame from a Git-style reader: ${loaded?.ms.toFixed(0)} ms`);
    await page.waitForTimeout(300);
    const initialBytes = requests.slice(start).reduce((sum, item) => sum + item.bytes, 0);
    const previewBytes = built.build.manifest.assets.files.filter((file) => !/^audio\/[^/]+\.wav$/.test(file.path)).reduce((sum, file) => sum + file.bytes, 0);
    check(initialBytes < previewBytes * 0.5, `opening fetched ${initialBytes} bytes of ${previewBytes} preview bytes`);
    const framesToCheck = [0, 119, 121, Math.min(frames - 2, 30 * 90)];
    const expected = await bunFrameHashes(reference, framesToCheck, 0.5);
    const actual = await page.evaluate((targets) => window.lab?.hashes(targets, 0.5), framesToCheck);
    check(JSON.stringify(actual) === JSON.stringify(expected), "browser frames match Bun using the same preview representations");
    const seeks = await page.evaluate((targets) => window.lab?.seeks(targets), [0, Math.min(frames - 2, 1800), 120, Math.min(frames - 2, 2700), 0]);
    const mix = await page.evaluate(() => window.lab?.mix(115, 125));
    const local = await run(openFilm(join(work, "local")));
    const assets = await loadAssets(local.assets, (path) => Bun.file(join(local.project.assetsDir, path)).bytes());
    const pcm = mixWindow({ fps: 30, clips: audioClips(local.plan, assets), sounds: [], from: 115, to: 125 });
    const hasher = new Bun.CryptoHasher("sha256"); for (const channel of pcm.channels) hasher.update(new Uint8Array(channel.buffer, channel.byteOffset, channel.byteLength));
    check(mix?.hash === hasher.digest("hex"), "browser segmented audio matches Bun across a segment boundary");
    const play = await page.evaluate(() => window.lab?.play(100, 20));
    check(play !== undefined && play.shown > 500 && play.skipped < 11 && play.stalls === 0, `playback: ${play?.shown} frames, ${play?.skipped} skipped, ${play?.stalls} stalls`);
    if (!cutId) check(await page.evaluate(() => window.remoteAudioPeaks?.slice(-10).some((peak) => peak > 0.001) ?? false), "audio remains audible after multiple new segments arrive during playback");
    await page.evaluate(async () => { for (const frame of [1800, 2700, 600, 2400, 1200, 900]) { window.lab?.player.seek(frame); await new Promise((resolve) => setTimeout(resolve, 20)); } });
    const recovered = await page.evaluate(() => window.lab?.seeks([0]));
    check((recovered?.[0] ?? Infinity) < 3000, "rapid seeks cancel stale work and recover immediately");
    const state = await page.evaluate(() => ({ reads: window.lab?.reads(), readiness: window.lab?.player.readiness, errors: window.lab?.errors() }));
    check(state.reads?.every((path) => !path.startsWith("assets/")) ?? false, "Git reader never reads media");
    check(originalRequests.length === 0, "browser never fetches original footage");
    check((state.readiness?.mediaBytes ?? Infinity) <= 10 * 1024 * 1024, "compressed media cache stays bounded after distant seeks");
    check(errors.length === 0 && state.errors?.length === 0, `no browser/player errors: ${errors.join("; ")} ${(state.errors ?? []).join("; ")}`);
    // Playback as the studio page plays it: a 1920×1080 film drawn at 0.75 (1440×810, about 4.7 MB a
    // frame, so the default 256 MiB frame cache holds 57), the default 15 s preview window, and a
    // host slow enough that the preview queue backs up.
    const studio = await browser.newPage();
    await studio.addInitScript(() => {
      const counts: Record<string, number> = {};
      Object.defineProperty(window, "workerMessages", { value: counts });
      const post = MessagePort.prototype.postMessage;
      MessagePort.prototype.postMessage = function (this: MessagePort, message: unknown, options?: Transferable[] | StructuredSerializeOptions) {
        if (typeof message === "object" && message !== null && "kind" in message && typeof message.kind === "string") counts[message.kind] = (counts[message.kind] ?? 0) + 1;
        post.call(this, message, Array.isArray(options) ? { transfer: options } : options);
      };
    });
    const studioErrors: Array<string> = []; studio.on("pageerror", (error) => studioErrors.push(error.message));
    await studio.goto(`${labServer.url.href}lab/index.html?workers=8&scale=0.75`);
    await studio.waitForFunction(() => window.lab !== undefined);
    await studio.evaluate((build) => window.lab?.loadFiles(build), `${server.url.href}build/`);
    const mixJobs = () => studio.evaluate(() => { const counts: unknown = Reflect.get(window, "workerMessages"); return typeof counts === "object" && counts !== null && "mix" in counts && typeof counts.mix === "number" ? counts.mix : 0; });
    const audioFetches = () => requests.filter((entry) => entry.path.startsWith("/media/") && entry.path.endsWith(".wav")).length;
    const audioBefore = audioFetches(), mixBefore = await mixJobs();
    const stretch = await studio.evaluate(() => window.lab?.play(0, 12));
    const audioFetched = audioFetches() - audioBefore, mixed = (await mixJobs()) - mixBefore;
    expect(stretch !== undefined && stretch.shown > 300, `studio scale: 12 s played (${stretch?.shown} frames, ${stretch?.stalls} stalls)`);
    // 12 s played, 15 s ahead and a 5 s margin: about eight 4 s segments and seven 5 s chunks.
    expect(audioFetched <= 12, `the soundtrack fetches audio near the playhead: ${audioFetched} audio segments for 12 s`);
    expect(mixed <= 12, `the soundtrack mixes near the playhead: ${mixed} chunks mixed for 12 s`);
    const resumed = await studio.evaluate(async () => {
      const player = window.lab?.player;
      if (!player) return null;
      player.pause();
      await new Promise((resolve) => setTimeout(resolve, 500));
      const pausedAt = player.frame, started = performance.now();
      player.play();
      while (player.state !== "playing" && performance.now() - started < 5000) await new Promise((resolve) => setTimeout(resolve, 50));
      const restartMs = performance.now() - started;
      await new Promise((resolve) => setTimeout(resolve, 3000));
      const advanced = player.frame - pausedAt;
      player.pause();
      return { restartMs, advanced };
    });
    expect(resumed !== null && resumed.restartMs < 3000 && resumed.advanced >= 60, `playback resumes after a pause with the frame cache full: restarted in ${resumed?.restartMs.toFixed(0)} ms, then ${resumed?.advanced} frames in 3 s`);
    mediaLatencyMs = 600;
    const lastFrame = frames - 2;
    const targets = [0.8, 0.2, 0.9, 0.35, 0.65, 0.1, 0.5, 0.75, 0.3, 0.95].map((at) => Math.round(at * lastFrame));
    const settled = await studio.evaluate(async ({ targets, final }) => {
      const player = window.lab?.player;
      if (!player) return null;
      player.play();
      for (const frame of targets) { player.seek(frame); await new Promise((resolve) => setTimeout(resolve, 300)); }
      player.pause();
      player.seek(final);
      const started = performance.now();
      while (!(player.shown?.exact && player.shown.frame === final) && performance.now() - started < 15_000) await new Promise((resolve) => setTimeout(resolve, 50));
      return { ms: performance.now() - started, shown: player.shown };
    }, { targets, final: Math.round(0.6 * lastFrame) });
    mediaLatencyMs = 40;
    // Two round trips to the host and a decode: stale work is cancelled or skipped, never waited for.
    expect(settled !== null && settled.ms < 3000, `after rapid seeks on a slow host the playhead's frame is drawn in ${settled?.ms.toFixed(0)} ms (shown ${JSON.stringify(settled?.shown)})`);
    const studioState = await studio.evaluate(() => window.lab?.errors());
    expect(studioErrors.length === 0 && (studioState?.length ?? 0) === 0, `no browser/player errors at studio scale: ${studioErrors.join("; ")} ${(studioState ?? []).join("; ")}`);
    await studio.close();
    if (misses.length > 0) throw new Error(`${misses.length} playback check(s) failed at studio scale:\n  ${misses.join("\n  ")}`);
    ui = { loaded, initialBytes, previewBytes, seeks, play, heldBytes: state.readiness?.mediaBytes, studio: { stretch, audioFetched, mixed, resumed, settled } };
  } finally { await browser.close(); labServer.stop(true); }
  if (playerOnly) {
    await Bun.write(join(work, "result.json"), JSON.stringify({ label, frames, buildMs, ui }, null, 2));
    console.log(`Results (player only): ${join(work, "result.json")}`);
  } else {
    // Rendering is timed separately from acquisition and opening. Fix every encoder/raster setting.
    const timings: Array<unknown> = [];
    const rangeTo = Math.min(frames, 300);
    const render = async (name: string, configuration: MediaOptions) => {
      console.log(`render: ${name}`);
      const started = performance.now();
      let downloadedBytes = 0;
      const transfers = new Map<string, number>();
      const measured: MediaOptions = { ...configuration, onProgress: (event) => { if (!event.cached) { const previous = transfers.get(event.asset) ?? 0; downloadedBytes += event.bytes >= previous ? event.bytes - previous : event.bytes; transfers.set(event.asset, event.bytes); } } };
      const film = await run(openFilm(name === "local" ? join(work, "local") : join(work, "remote/dist"), { media: measured }));
      const openedMs = performance.now() - started;
      const result = await run(renderVideo(film, { from: 0, to: rangeTo, raster: "native", encoder: "x264", workers: 4, settings: { preset: "veryfast", crf: 1, threads: 2 }, out: join(work, `${name}.mp4`) }));
      const measurement = { name, openedMs, totalMs: performance.now() - started, downloadedBytes, assetsDownloaded: transfers.size, fps: result.fps, profile: result.profile };
      timings.push(measurement); return measurement;
    };
    const cold = await render("cold", { ...media, cacheDir: join(work, `cold-${Date.now()}`) });
    const localRuns: Array<number> = [], cachedRuns: Array<number> = [];
    for (let k = 0; k < 3; k++) {
      localRuns.push((await render("local", media)).profile.wall.drawing);
      cachedRuns.push((await render("cached", media)).profile.wall.drawing);
    }
    const median = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
    const ratio = median(cachedRuns) / median(localRuns);
    check(ratio <= 1.05, `cached remote drawing/local drawing: ${ratio.toFixed(3)} (budget 1.05)`);
    await Bun.write(join(work, "result.json"), JSON.stringify({ label, frames, buildMs, ui, cold, timings, cachedToLocalDrawing: ratio }, null, 2));
    console.log(`Results: ${join(work, "result.json")}`);
  }
} finally { server.stop(true); }
