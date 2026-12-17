import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import features from "./cases.json" with { type: "json" };
import transparency from "../alpha/cases.json" with { type: "json" };
const alpha = process.env.TONGUE_SUITE === "alpha";
const cases = alpha ? transparency : features;
process.chdir(import.meta.dir + "/..");
const dir = resolve(process.argv[2] || ".lab/features");
const mode = process.argv[3] || "preview";
mkdirSync(dir, { recursive: true });
const filter = process.argv.slice(4);
const selected = cases.filter((c) => !filter.length || filter.includes(c.key));
assert(selected.length && ["preview", "measure", "audit", "sweep"].includes(mode));
function render(c, side, round, workers) {
  const resident = side === "resident";
  const base = dir + "/" + c.key + "-" + side + (mode === "sweep" ? "-" + workers : "");
  const path = base + ".mp4";
  const options = resident ? ["--resident"] : ["--raster", "native"];
  const qp = c.qp ?? 8;
  const cli = resident ? "cli/src/bin.ts" : "../../packages/cli/src/bin.ts";
  const env =
    mode === "audit"
      ? { ...process.env, LD_PRELOAD: dir + "/guard.so", LIBVA_TRACE: dir + "/" + c.key + ".trace" }
      : process.env;
  const run = JSON.parse(
    execFileSync(
      "bun",
      [
        cli,
        "render",
        "films/" + c.film + "/film.tsx",
        ...options,
        "--encoder",
        "vaapi-" + c.codec,
        "--qp",
        String(qp),
        "--workers",
        String(workers),
        "--json",
        "--out",
        path,
      ],
      { encoding: "utf8", env },
    ),
  );
  assert(run.ok && run.frames === c.frames && run.width === 1920 && run.height === 1080);
  assert.equal(run.encoder, "vaapi-" + c.codec + " qp " + qp);
  assert.equal(run.workers, workers);
  if (resident) {
    const s = run.profile.surfaces;
    assert.equal(run.profile.pieces, workers);
    assert.equal(s.outputs, c.frames);
    if (alpha) {
      assert.equal(s.alphaImports, c.alphaFrames ?? c.frames);
      assert.equal(s.alphaDecoded, c.alphaFrames ?? c.frames);
      assert.equal(s.imports, c.imports ?? c.frames * (c.key === "broadcast" ? 2 : 1));
      if (c.key === "broadcast") assert.equal(s.resized, c.frames);
    }
    if (c.key === "detail") assert(s.resized >= c.frames);
    if (c.key === "cadence") assert.equal(s.holds, 50);
    if (c.key === "rewind") assert(s.cacheHits > 200 && s.rewinds < 12);
    if (c.key === "parallel") assert.equal(s.imports, 3 * c.frames);
  }
  const { out, ...render } = run;
  const sha256 = createHash("sha256").update(readFileSync(path)).digest("hex");
  writeFileSync(
    base + "-" + round + ".json",
    JSON.stringify({ round, key: c.key, side, sha256, render }, null, 2) + "\n",
  );
  console.log(
    round,
    c.key,
    side,
    workers,
    run.seconds.toFixed(3),
    sha256.slice(0, 10),
    JSON.stringify(run.profile.surfaces ?? {}),
  );
}
// Use a balanced order for the transparency study: three runs per path
// going first and three going second. Allow another batch after an interruption.
const rounds = mode === "measure" && alpha ? 6 : ["measure", "sweep"].includes(mode) ? 3 : 1;
const start = Number(process.env.TONGUE_START_ROUND ?? 0);
assert(Number.isInteger(start) && start >= 0 && start < rounds);
for (let i = start; i < rounds; i++)
  for (const c of selected) {
    if (mode === "audit") render(c, "resident", i, c.workers);
    else if (mode === "sweep")
      for (const n of [
        [1, 2, 4],
        [2, 4, 1],
        [4, 1, 2],
      ][i])
        render(c, "resident", i, n);
    else
      for (const side of i % 2 ? ["resident", "native"] : ["native", "resident"]) {
        // The baseline seeks using -ss at every worker start. For VFR, use a continuous
        // reference stream so a worker cannot round the cut through a held source frame.
        const count = side === "resident" ? c.workers : c.key === "cadence" ? 1 : 8;
        render(c, side, i, count);
      }
  }
