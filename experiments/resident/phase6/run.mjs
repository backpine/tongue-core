import cases from "./cases.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync, existsSync } from "node:fs";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const [batch, ...names] = process.argv.slice(2);
assert(["prefetch", "prep", "test", "warm", "review", "second", "third", "audit", "control"].includes(batch));
const root = process.cwd(),
  folder = root + (batch === "review" ? "/out/p6" : "/.lab/p6/" + batch);
mkdirSync(folder, { recursive: true });
const ordered = [
  "flight",
  "cadence",
  "iris",
  "ladder",
  "broadcast",
  "mosaic",
  "camera",
  "detail",
  "rewind",
  "hevc",
  "parallel",
  "orbit",
  "signal",
  "prism",
  "loop",
];
const selected = (names.length ? names : ordered).map((k) => cases.find((s) => s.key === k));
for (const [i, s] of selected.entries()) {
  const modes = ["prefetch", "test", "warm", "audit"].includes(batch)
    ? ["n"]
    : batch === "control" || batch === "prep"
      ? ["p"]
      : (i + (batch === "second" ? 1 : 0)) % 2
        ? ["p", "n"]
        : ["n", "p"];
  for (const mode of modes) {
    const file = folder + "/" + s.key + "-" + mode;
    if (batch !== "audit" && batch !== "control" && existsSync(file + ".json") && existsSync(file + ".mp4")) continue;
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
      TONGUE_DIRECT_VA: "1",
      TONGUE_NATIVE_INPUT: "1",
      TONGUE_DIRECT_DECODE: mode === "n" ? "1" : "0",
      TONGUE_FFMPEG: ["warm", "prep"].includes(batch) ? "/usr/bin/ffmpeg" : "/disabled/ffmpeg",
      TONGUE_FFPROBE: "/disabled/ffprobe",
    };
    env.TONGUE_MEDIA_CACHE = root + "/.lab/p45/media";
    if (batch === "audit") env.TONGUE_DECODE_TRACE = file + ".trace";
    if (batch === "audit") writeFileSync(file + ".trace", "");
    if (batch === "audit" || batch === "control") env.LD_PRELOAD = root + "/.lab/p6/guard.so";
    try {
      const result = JSON.parse(
        execFileSync("bun", args, { encoding: "utf8", env, stdio: ["ignore", "pipe", "pipe"] }),
      );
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
      console.error("FAILED", s.key, mode, String(e.stdout || e).slice(-1800), String(e.stderr || "").slice(-330));
      process.exitCode = 1;
    }
  }
}
