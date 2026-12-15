import cases from "./cases.mjs";
import { execFileSync } from "node:child_process";
import { writeFileSync, existsSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
assert(["a", "b"].includes(process.argv[2]), "Specify a (current) or b (native AV)");
const folder = process.env.TONGUE_AV_OUTPUT || "out/av";
mkdirSync(folder, { recursive: true });
const b = process.argv[2] === "b",
  filter = process.argv.slice(3),
  mode = b ? "b" : "a";
for (const s of cases) {
  if (filter.length && !filter.includes(s.key)) continue;
  const file = process.cwd() + "/" + folder + "/" + s.key + "-" + mode;
  if (existsSync(file + ".json") && existsSync(file + ".mp4")) continue;
  const workers = b ? s.workers : s.key === "cadence" ? 1 : 8;
  const args = [
    b ? "cli/src/bin.ts" : "../../packages/cli/src/bin.ts",
    "render",
    "films/" + s.film + "/film.tsx",
    ...(b ? ["--resident"] : ["--raster", "native"]),
    "--workers",
    String(workers),
    "--encoder",
    "vaapi-" + s.codec,
    "--qp",
    String(s.qp),
    "--out",
    file + ".mp4",
    "--json",
  ];
  try {
    const r = JSON.parse(
      execFileSync("bun", args, {
        encoding: "utf8",
        env: {
          ...process.env,
          ...(b
            ? { TONGUE_NATIVE_AV: "1", TONGUE_FFMPEG: "/disabled/ffmpeg", TONGUE_FFPROBE: "/disabled/ffprobe" }
            : {}),
        },
      }),
    );
    assert(r.ok && r.frames === s.frames && r.workers === workers);
    const { out, ...record } = r;
    writeFileSync(file + ".json", JSON.stringify(record, null, 2) + "\n");
    console.log(s.key, r.seconds, r.frames);
  } catch (e) {
    console.log("FAIL", s.key, String(e).slice(-420));
    process.exitCode = 1;
  }
}
