// Compare measured runs on the same machine. Fails on render failures, leftovers,
// >5% median throughput loss, or >10% median process-memory growth by default.
// bun tools/render-bench/regression.ts <baseline-results-dir> <candidate-results-dir> <baseline-label> <candidate-label>
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { Schema } from "effect";

const Peak = Schema.Struct({ total: Schema.Number, largest: Schema.Number });
const Run = Schema.Struct({ fps: Schema.Number, seconds: Schema.Number, aborted: Schema.NullOr(Schema.String), leftovers: Schema.Array(Schema.String), peaks: Schema.Record(Schema.String, Peak) });
const Result = Schema.Struct({ workers: Schema.Number, encoder: Schema.String, settings: Schema.Json, bun: Schema.String, film: Schema.String, range: Schema.String, runs: Schema.Array(Run) });
const decode = Schema.decodeUnknownSync(Result);
const [baselineDir, candidateDir, baselineLabel, candidateLabel] = process.argv.slice(2);
if (!baselineDir || !candidateDir || !baselineLabel || !candidateLabel) throw new Error("usage: regression.ts <baseline-dir> <candidate-dir> <baseline-label> <candidate-label>");
const median = (values: ReadonlyArray<number>): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
const load = async (directory: string, label: string, workers: number) => {
  const json: unknown = JSON.parse(await readFile(join(directory, `${label}-everything-all-${workers}w.json`), "utf8"));
  const result = decode(json);
  if (result.runs.length < 3 || result.runs.some((run) => run.fps <= 0 || run.aborted !== null || run.leftovers.length > 0)) throw new Error(`${label}/${workers}w: insufficient successful runs, aborted render, or leftover processes`);
  return result;
};
const report: Array<unknown> = [];
for (const workers of [1, 4, 8]) {
  const baseline = await load(baselineDir, baselineLabel, workers), candidate = await load(candidateDir, candidateLabel, workers);
  if (baseline.workers !== candidate.workers || baseline.encoder !== candidate.encoder || baseline.bun !== candidate.bun || baseline.film !== candidate.film || baseline.range !== candidate.range || JSON.stringify(baseline.settings) !== JSON.stringify(candidate.settings)) throw new Error(`${workers}w: benchmark configurations differ`);
  const before = median(baseline.runs.map((run) => run.fps)), after = median(candidate.runs.map((run) => run.fps));
  const memory = (runs: ReadonlyArray<typeof Run.Type>) => median(runs.map((run) => Object.values(run.peaks).reduce((sum, peak) => sum + peak.total, 0)));
  const memoryBefore = memory(baseline.runs), memoryAfter = memory(candidate.runs);
  const passed = before / after <= 1.05 && memoryAfter / memoryBefore <= 1.10;
  console.log(`${passed ? "ok" : "FAIL"} ${workers} workers: ${before.toFixed(2)} → ${after.toFixed(2)} fps; memory ${memoryBefore} → ${memoryAfter} MiB`);
  report.push({ workers, beforeFps: before, afterFps: after, memoryBeforeMiB: memoryBefore, memoryAfterMiB: memoryAfter, passed });
  if (!passed) process.exitCode = 1;
}
console.log(JSON.stringify(report));
