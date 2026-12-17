import { readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import assert from "node:assert/strict";
import studios from "./studios.json" with { type: "json" };
const dir = resolve(process.argv[2] || ".lab/trial");
const load = (name) => JSON.parse(readFileSync(dir + "/" + name + ".json", "utf8"));
const runs = [];
const summary = { hardware: load("machine"), studios: [] };
const median = (values) => [...values].sort((a, b) => a - b)[1];
for (const studio of studios) {
  const profiles = Object.fromEntries(
    ["native", "resident", "staged"].map((path) => {
      const records = [0, 1, 2].map((round) => load(studio.key + "-" + path + "-" + round));
      assert(records.every((row) => row.path === path && row.key === studio.key && row.render.ok));
      runs.push(...records);
      const times = records.map((x) => x.render.seconds);
      const cpu = records.map((x) => x.process.user + x.process.system);
      const seconds = median(times);
      return [
        path,
        {
          times,
          seconds,
          fps: studio.frames / seconds,
          cpuSeconds: median(cpu),
          cliSeconds: median(records.map((x) => x.process.elapsed)),
          distinctFiles: new Set(records.map((x) => x.sha256)).size,
        },
      ];
    }),
  );
  const speedup = profiles.native.seconds / profiles.resident.seconds;
  console.log(
    studio.name,
    profiles.native.seconds.toFixed(2),
    profiles.staged.seconds.toFixed(2),
    profiles.resident.seconds.toFixed(2),
    speedup.toFixed(2),
  );
  summary.studios.push({ ...studio, ...profiles, speedup });
}
writeFileSync(dir + "/runs.json", JSON.stringify(runs, null, 2) + "\n");
writeFileSync(dir + "/summary.json", JSON.stringify(summary, null, 2) + "\n");
