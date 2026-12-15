import cases from "../av/cases.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const [batch, ...names] = process.argv.slice(2);
assert(
  ["review", "audit", "second", "third", "control"].includes(batch),
  "Choose review, second, third, audit or control",
);
const folder = batch === "review" ? "out/p3" : ".lab/p3/" + batch;
mkdirSync(folder, { recursive: true });
const selected = cases.filter((s) => !names.length || names.includes(s.key));
assert(selected.length && (!names.length || selected.length === names.length));
for (const [i, s] of selected.entries()) {
  const order =
    batch === "audit"
      ? ["c"]
      : batch === "control"
        ? ["b"]
        : (i + (batch === "second" ? 1 : 0)) % 2
          ? ["b", "c"]
          : ["c", "b"];
  for (const mode of order) {
    const file = process.cwd() + "/" + folder + "/" + s.key + "-" + mode;
    if (existsSync(file + ".json") && existsSync(file + ".mp4")) continue;
    const args = [
      "cli/src/bin.ts",
      "render",
      "films/" + s.film + "/film.tsx",
      "--resident",
      "--workers",
      String(s.workers),
      "--encoder",
      "vaapi-" + s.codec,
      "--qp",
      String(s.qp),
      "--out",
      file + ".mp4",
      "--json",
    ];
    const env = {
      ...process.env,
      TONGUE_NATIVE_AV: "1",
      TONGUE_DIRECT_VA: mode === "c" ? "1" : "0",
      TONGUE_FFMPEG: "/disabled/ffmpeg",
      TONGUE_FFPROBE: "/disabled/ffprobe",
    };
    if (batch === "audit" || batch === "control") {
      env.LD_PRELOAD = process.cwd() + "/.lab/p3/audit.so";
      env.TONGUE_AUDIT_PREFIX = file + ".trace";
    }
    try {
      const result = JSON.parse(execFileSync("bun", args, { encoding: "utf8", env }));
      assert(
        result.ok &&
          result.frames === s.frames &&
          result.workers === s.workers &&
          result.profile.surfaces.outputs === s.frames,
      );
      const { out, ...record } = result;
      writeFileSync(file + ".json", JSON.stringify({ ...record, mode }, null, 2) + "\n");
      console.log(batch, s.key, mode, record.seconds.toFixed(3), record.frames);
    } catch (e) {
      console.error("FAILED", s.key, mode, String(e).slice(-500));
      process.exitCode = 1;
    }
  }
}
