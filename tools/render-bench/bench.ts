// The render benchmark (tools/render-bench/README.md). Every render runs in a child process watched
// for memory, time and leftovers.
//
//   bun tools/render-bench/bench.ts media
//   bun tools/render-bench/bench.ts golden  [--film everything] [--range all] [--workers 4] [--label now] [--baseline]
//   bun tools/render-bench/bench.ts compare <labelA> <labelB> [--film everything]
//   bun tools/render-bench/bench.ts perf    [--film everything] [--range all] [--workers 1,4,8] [--preset veryfast] [--crf 1]
//                                           [--threads 2] [--encoder x264] [--raster native] [--repeat 1] [--bun <path>] [--label now]
//                                           [--quality <golden label>]
//   bun tools/render-bench/bench.ts stress  [--film everything] [--range all] [--workers 8] [--runs 25] [--bun <path>]

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Effect } from "effect";
import { openFilm } from "../../packages/sdk/src/project.ts";
import * as TongueServices from "../../packages/sdk/src/TongueServices.ts";
import { isRasterName } from "../../packages/sdk/src/index.ts";
import { benchFilm, REPO, type BenchFilm } from "./films.ts";
import { audioHash, changedBySection, framePsnr, frameHashes, parseGolden, type Golden, type Section } from "./golden.ts";
import { mediaHashes } from "./media.ts";
import type { RenderRequest } from "./request.ts";
import { watch, type Watched } from "./watch.ts";

const OUT = join(REPO, "tools/.bench/render");
const BASELINES = join(import.meta.dir, "baselines");
const log = (line: string) => console.log(line);

// ---------------------------------------------------------------- arguments

const argv = process.argv.slice(2);
const command = argv[0] ?? "help";
const positional = argv.slice(1).filter((a, i, all) => !a.startsWith("--") && !(all[i - 1] ?? "").startsWith("--"));
const option = (name: string, fallback: string): string => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 ? (argv[i + 1] ?? fallback) : fallback;
};
const flag = (name: string): boolean => argv.includes(`--${name}`);

// ---------------------------------------------------------------- rendering

const commit = (): string => {
  const rev = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], { cwd: REPO }).stdout.toString().trim();
  const dirty = Bun.spawnSync(["git", "status", "--porcelain"], { cwd: REPO }).stdout.toString().trim().length > 0;
  return dirty ? `${rev}+changes` : rev;
};

/** One render through the repository's SDK in a watched child. */
async function render(film: BenchFilm, request: Omit<RenderRequest, "film" | "sources">, bun: string): Promise<{ readonly watched: Watched; readonly result: unknown }> {
  const full: RenderRequest = { ...request, film: film.path, sources: film.sources };
  const watched = await watch([bun, join(import.meta.dir, "child.ts"), JSON.stringify(full)], {
    cwd: REPO, timeoutSeconds: Number(option("timeout", "3600")), minAvailableMiB: Number(option("min-free", "3072")),
    markers: [film.path, ...Object.values(film.sources)],
  });
  const line = watched.stdout.trim().split("\n").at(-1) ?? "";
  let result: unknown = null;
  try {
    result = watched.code === 0 ? JSON.parse(line) : null;
  } catch {
    result = null;
  }
  return { watched, result };
}

const numberIn = (value: unknown, key: string): number | null => {
  if (typeof value !== "object" || value === null || !(key in value)) return null;
  const v: unknown = Object.getOwnPropertyDescriptor(value, key)?.value;
  return typeof v === "number" ? v : null;
};
const valueIn = (value: unknown, key: string): unknown =>
  typeof value === "object" && value !== null && key in value ? Object.getOwnPropertyDescriptor(value, key)?.value : undefined;

/** The film's main-track clips: what frame changes are reported by. */
async function sections(film: BenchFilm): Promise<ReadonlyArray<Section>> {
  const opened = await Effect.runPromise(openFilm(film.path, Object.keys(film.sources).length > 0 ? { sources: film.sources } : {}).pipe(Effect.provide(TongueServices.layer)));
  const main = opened.plan.tracks.find((t) => t.kind === "visual");
  return (main?.clips ?? []).map((c) => ({ id: c.id, from: Math.round(c.start), to: Math.round(c.end) }));
}

/** The frames `--range` names (the whole film by default), and that name. */
const rangeOf = (film: BenchFilm): { readonly name: string; readonly from: number; readonly to: number } => {
  const name = option("range", "all");
  const range = film.ranges[name];
  if (!range) throw new Error(`No range "${name}" for ${film.name} (${Object.keys(film.ranges).join(", ")}).`);
  return { name, from: range[0], to: range[1] };
};

// ---------------------------------------------------------------- golden

/** A lossless render of the film, hashed; compared with the committed baseline when there is one. */
async function golden(): Promise<void> {
  const film = benchFilm(option("film", "everything"), log);
  const { from, to } = rangeOf(film);
  const label = option("label", "now");
  const dir = join(OUT, "golden");
  mkdirSync(dir, { recursive: true });
  const mp4 = join(dir, `${film.name}-${label}.mp4`);
  log(`golden ${film.name} [${from}, ${to}) as "${label}": lossless render…`);
  const { watched } = await render(film, { out: mp4, from, to, scale: 1, workers: Number(option("workers", "4")), raster: "native", encoder: "x264", settings: { preset: "ultrafast", crf: 0 } }, option("bun", process.execPath));
  if (watched.code !== 0) throw new Error(`the render failed${watched.aborted ? ` (stopped: ${watched.aborted})` : ""}: ${watched.stderr.trim().split("\n").slice(-6).join(" | ")}`);
  const made: Golden = { film: film.name, range: [from, to], frames: frameHashes(mp4), audio: audioHash(mp4), media: film.name === "everything" ? mediaHashes(film.path) : {}, commit: commit() };
  writeFileSync(join(dir, `${film.name}-${label}.json`), `${JSON.stringify(made)}\n`);
  log(`  ${made.frames.length} frames in ${watched.seconds.toFixed(1)} s; ${watched.leftovers.length} leftover processes`);
  const baselinePath = join(BASELINES, `${film.name}.json`);
  if (flag("baseline")) {
    mkdirSync(BASELINES, { recursive: true });
    writeFileSync(baselinePath, `${JSON.stringify(made)}\n`);
    log(`  written as the baseline (${baselinePath})`);
    return;
  }
  if (!existsSync(baselinePath)) return log("  no baseline to compare with (--baseline makes one)");
  report(parseGolden(readFileSync(baselinePath, "utf8")), made, await sections(film));
}

function report(a: Golden, b: Golden, list: ReadonlyArray<Section>): void {
  if (JSON.stringify(a.media) !== JSON.stringify(b.media)) log("  ! the media differ from the baseline's: frame hashes aren't comparable");
  log(`  against ${a.commit}: audio ${a.audio === b.audio ? "identical" : "CHANGED"}`);
  let changed = 0;
  for (const s of changedBySection(a, b, list)) {
    changed += s.changed.length;
    log(`    ${s.section.padEnd(14)} ${String(s.frames).padStart(5)} frames  ${s.changed.length === 0 ? "identical" : `${s.changed.length} changed (first ${s.changed[0]})`}`);
  }
  log(`  ${changed === 0 ? "every frame identical" : `${changed} frame(s) changed`}`);
}

/** Two goldens of one film, by label: frames changed by section, and PSNR where they changed. */
async function compare(): Promise<void> {
  const film = benchFilm(option("film", "everything"), log);
  const [a = "", b = ""] = positional;
  const dir = join(OUT, "golden");
  const ga = parseGolden(readFileSync(join(dir, `${film.name}-${a}.json`), "utf8"));
  const gb = parseGolden(readFileSync(join(dir, `${film.name}-${b}.json`), "utf8"));
  const list = await sections(film);
  report(ga, gb, list);
  if (flag("strict") && (JSON.stringify(ga.media) !== JSON.stringify(gb.media) || JSON.stringify(ga.frames) !== JSON.stringify(gb.frames) || ga.audio !== gb.audio)) throw new Error("Strict golden comparison failed: media, frames or soundtrack differ.");
  const psnr = framePsnr(join(dir, `${film.name}-${a}.mp4`), join(dir, `${film.name}-${b}.mp4`));
  const [from] = ga.range;
  for (const s of list) {
    const values = psnr.slice(Math.max(0, s.from - from), Math.max(0, s.to - from)).filter((v) => Number.isFinite(v));
    if (values.length === 0) continue;
    log(`    ${s.id.padEnd(14)} PSNR min ${Math.min(...values).toFixed(2)} dB, mean ${(values.reduce((x, y) => x + y, 0) / values.length).toFixed(2)} dB over ${values.length} changed frames`);
  }
}

// ---------------------------------------------------------------- performance

/** A render's profile on one line: milliseconds per frame by stage (summed over workers), decoder
 *  starts and frames decoded only to seek, and where the wall time went. */
function describeProfile(profile: unknown, frames: number): string | null {
  const stages = valueIn(profile, "stages");
  const decoders = valueIn(profile, "decoders");
  const wall = valueIn(profile, "wall");
  if (stages === undefined || decoders === undefined || wall === undefined) return null;
  const perFrame = ["decode", "compose", "upload", "raster", "encode", "finish"].map((s) => `${s} ${((numberIn(stages, s) ?? 0) / frames).toFixed(1)}`).join(", ");
  const seconds = ["setup", "drawing", "soundtrack", "join"].map((s) => `${s} ${(numberIn(wall, s) ?? 0).toFixed(1)}`).join(", ");
  const pieces = numberIn(profile, "pieces");
  return `ms/frame: ${perFrame} | decoders ${numberIn(decoders, "starts") ?? 0} starts, ${numberIn(decoders, "skipped") ?? 0} frames skipped${pieces === null ? "" : ` | ${pieces} pieces`} | s: ${seconds}`;
}

async function perf(): Promise<void> {
  const film = benchFilm(option("film", "everything"), log);
  const { name: rangeName, from, to } = rangeOf(film);
  const label = option("label", "now");
  const bun = option("bun", process.execPath);
  const repeat = Number(option("repeat", "1"));
  const encoder = option("encoder", "x264") === "vaapi-hevc" ? "vaapi-hevc" : "x264";
  const rasterName = option("raster", "native");
  const raster = isRasterName(rasterName) ? rasterName : "native";
  const settings = { preset: option("preset", "veryfast"), crf: Number(option("crf", "1")), threads: Number(option("threads", "2")) };
  // With --quality, each render is measured against a lossless golden of the same film: what the
  // encoder settings cost in fidelity.
  const golden = flag("quality") ? join(OUT, "golden", `${film.name}-${option("quality", "")}.mp4`) : null;
  if (golden && !existsSync(golden)) throw new Error(`No golden at ${golden} (make one with: bench.ts golden --label <label>).`);
  const dir = join(OUT, "results");
  mkdirSync(dir, { recursive: true });
  log(`perf ${film.name} ${rangeName} [${from}, ${to}) as "${label}" at ${commit()}: ${raster} raster, ${encoder === "x264" ? `x264 ${settings.preset} crf ${settings.crf} threads ${settings.threads}` : encoder}, ${bun}`);
  log(`  ${"workers".padEnd(8)}${"fps".padStart(7)}${"seconds".padStart(9)}   peak MiB: ${"workers (one)".padEnd(16)}${"decoders (one)".padEnd(16)}${"encoders".padEnd(10)}machine   notes`);
  for (const workers of option("workers", "1,4,8").split(",").map(Number)) {
    const runs: Array<{ readonly fps: number; readonly watched: Watched; readonly result: unknown }> = [];
    for (let i = 0; i < repeat; i++) {
      const { watched, result } = await render(film, { out: join(dir, `${film.name}-${rangeName}-${workers}w.mp4`), from, to, scale: 1, workers, raster, encoder, settings }, bun);
      runs.push({ fps: numberIn(result, "fps") ?? 0, watched, result });
    }
    const sorted = [...runs].sort((x, y) => x.fps - y.fps);
    const median = sorted[Math.floor(sorted.length / 2)] ?? runs[0];
    if (!median) continue;
    const { watched } = median;
    const p = watched.peaks;
    const notes = [watched.aborted ? `STOPPED (${watched.aborted})` : watched.code !== 0 ? `FAILED: ${watched.stderr.trim().split("\n").at(-1) ?? ""}` : "", watched.leftovers.length > 0 ? `${watched.leftovers.length} LEFTOVER` : ""].filter(Boolean).join("; ");
    log(`  ${String(workers).padEnd(8)}${median.fps.toFixed(2).padStart(7)}${watched.seconds.toFixed(1).padStart(9)}   ${`${p.worker.total} (${p.worker.largest})`.padEnd(26)}${`${p.decoder.total} (${p.decoder.largest})`.padEnd(16)}${String(p.encoder.total).padEnd(10)}${String(watched.machinePeak).padEnd(10)}${notes}`);
    const profile = describeProfile(valueIn(median.result, "profile"), to - from);
    if (profile) log(`           ${profile}`);
    if (golden && watched.code === 0) {
      const out = join(dir, `${film.name}-${rangeName}-${workers}w.mp4`);
      const psnr = framePsnr(out, golden, from).filter((v) => Number.isFinite(v));
      const mean = psnr.reduce((a, b) => a + b, 0) / Math.max(1, psnr.length);
      log(`           against the lossless golden: PSNR min ${Math.min(...psnr).toFixed(2)} dB, mean ${mean.toFixed(2)} dB; ${(Bun.file(out).size / 1048576).toFixed(0)} MiB`);
    }
    writeFileSync(join(dir, `${label}-${film.name}-${rangeName}-${workers}w.json`), `${JSON.stringify({ label, commit: commit(), film: film.name, range: rangeName, workers, encoder, settings, bun, runs: runs.map((r) => ({ fps: r.fps, seconds: r.watched.seconds, peaks: r.watched.peaks, machinePeak: r.watched.machinePeak, aborted: r.watched.aborted, leftovers: r.watched.leftovers, result: r.result })) }, null, 2)}\n`);
  }
}

/** The same render many times: every run must finish, with nothing left running. A render that
 *  hangs is stopped by the time guard and counted. */
async function stress(): Promise<void> {
  const film = benchFilm(option("film", "everything"), log);
  const { name: rangeName, from, to } = rangeOf(film);
  const bun = option("bun", process.execPath);
  const runs = Number(option("runs", "25"));
  const workers = Number(option("workers", "8"));
  const tally = { finished: 0, failed: 0, stopped: 0, leftovers: 0 };
  const dir = join(OUT, "stress");
  mkdirSync(dir, { recursive: true });
  log(`stress ${film.name} ${rangeName} [${from}, ${to}) × ${runs} at ${workers} workers, ${bun}`);
  for (let i = 0; i < runs; i++) {
    const { watched } = await render(film, { out: join(dir, "out.mp4"), from, to, scale: 1, workers, raster: "native", encoder: "x264", settings: { preset: "veryfast", crf: 14 } }, bun);
    if (watched.aborted) tally.stopped++;
    else if (watched.code === 0) tally.finished++;
    else tally.failed++;
    tally.leftovers += watched.leftovers.length;
    if (watched.aborted || watched.code !== 0 || watched.leftovers.length > 0) log(`  run ${i + 1}: ${watched.aborted ?? (watched.code !== 0 ? `failed: ${watched.stderr.trim().split("\n").at(-1) ?? ""}` : "")} ${watched.leftovers.length} leftover`);
  }
  log(`  ${tally.finished}/${runs} finished, ${tally.failed} failed, ${tally.stopped} stopped (hung or out of memory), ${tally.leftovers} leftover processes`);
  if (tally.finished !== runs || tally.failed > 0 || tally.stopped > 0 || tally.leftovers > 0) throw new Error("Render stress check failed.");
}

switch (command) {
  case "media":
    benchFilm("everything", log);
    break;
  case "golden":
    await golden();
    break;
  case "compare":
    await compare();
    break;
  case "perf":
    await perf();
    break;
  case "stress":
    await stress();
    break;
  default:
    log("usage: bun tools/render-bench/bench.ts media | golden | compare <a> <b> | perf  (see the top of bench.ts)");
}
