// Alternating baseline/candidate measurements control for warm-up and machine-speed drift.
// bun tools/render-bench/paired.ts <baseline-checkout> [--workers 1,4,8] [--repeat 3]
import { readFile, mkdir } from "node:fs/promises";
import { join, resolve } from "node:path";
import { Schema } from "effect";
import { mediaHashes } from "./media.ts";
import { watch } from "./watch.ts";
import type { RenderRequest } from "./request.ts";

const baselineArg = process.argv[2];
if (!baselineArg) throw new Error("usage: paired.ts <baseline-checkout> [--workers 1,4,8] [--repeat 3]");
const candidateRoot = resolve(import.meta.dir, "../.."), baselineRoot = resolve(baselineArg);
const option = (name: string, fallback: string) => { const index = process.argv.indexOf(`--${name}`); return index < 0 ? fallback : process.argv[index + 1] ?? fallback; };
const out = join(candidateRoot, "tools/.bench/render/paired"); await mkdir(out, { recursive: true });
const filmAt = (root: string) => join(root, "tools/render-bench/films/everything");
if (JSON.stringify(mediaHashes(filmAt(baselineRoot))) !== JSON.stringify(mediaHashes(filmAt(candidateRoot)))) throw new Error("Benchmark media hashes differ");
const Result = Schema.Struct({ fps: Schema.Number });
const decode = Schema.decodeUnknownSync(Result);
const settings = { preset: "veryfast", crf: 1, threads: 2 };
const repeat = Number(option("repeat", "3"));
const labels = ["paired-baseline", "paired-candidate"];
for (const workers of option("workers", "1,4,8").split(",").map(Number)) {
  const results = new Map<string, Array<unknown>>(labels.map((label) => [label, []]));
  for (let round = 0; round < repeat; round++) {
    for (const label of round % 2 === 0 ? labels : [...labels].reverse()) {
      const root = label === "paired-baseline" ? baselineRoot : candidateRoot;
      const output = join(out, `${label}-${workers}w.mp4`);
      const request: RenderRequest = { film: filmAt(root), sources: {}, out: output, from: 0, to: 2234, scale: 1, workers, raster: "native", encoder: "x264", settings };
      const watched = await watch([process.execPath, join(root, "tools/render-bench/child.ts"), JSON.stringify(request)], { cwd: root, timeoutSeconds: 1800, minAvailableMiB: 3072, markers: [filmAt(root), output] });
      if (watched.code !== 0 || watched.aborted || watched.leftovers.length > 0) throw new Error(`${label}/${workers}w failed: ${watched.aborted ?? watched.stderr.slice(-1500)}`);
      const result: unknown = JSON.parse(watched.stdout.trim().split("\n").at(-1) ?? "");
      const fps = decode(result).fps;
      results.get(label)?.push({ fps, seconds: watched.seconds, peaks: watched.peaks, machinePeak: watched.machinePeak, aborted: watched.aborted, leftovers: watched.leftovers, result });
      console.log(`${label} ${workers} workers run ${round + 1}: ${fps.toFixed(2)} fps, ${watched.seconds.toFixed(1)} s`);
    }
  }
  for (const label of labels) {
    const root = label === "paired-baseline" ? baselineRoot : candidateRoot;
    const packageJson: unknown = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
    const version = Schema.decodeUnknownSync(Schema.Struct({ version: Schema.String }))(packageJson).version;
    await Bun.write(join(out, `${label}-everything-all-${workers}w.json`), JSON.stringify({ label, version, film: "everything", range: "all", workers, encoder: "x264", settings, bun: process.execPath, media: mediaHashes(filmAt(root)), runs: results.get(label) }, null, 2));
  }
}
console.log(`Results: ${out}`);
