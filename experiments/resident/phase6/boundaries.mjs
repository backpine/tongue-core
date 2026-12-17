import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
process.chdir(import.meta.dir + "/..");
const folder = process.cwd() + "/.lab/p6/short";
mkdirSync(folder, { recursive: true });
const results = [];
const prefix = [
  "cli/src/bin.ts",
  "render",
  "films/signal/film.tsx",
  "--resident",
  "--workers",
  "1",
  "--from",
  "17",
  "--json",
];
const env = {
  ...process.env,
  TONGUE_DIRECT_DECODE: "1",
  TONGUE_NATIVE_INPUT: "1",
  TONGUE_DIRECT_VA: "1",
  TONGUE_NATIVE_AV: "1",
  TONGUE_FFMPEG: "/disabled/ffmpeg",
  TONGUE_FFPROBE: "/disabled/ffprobe",
  LD_PRELOAD: process.cwd() + "/.lab/p6/guard.so",
};
for (const codec of ["h264", "hevc"])
  for (const frames of [1, 2, 3, 4, 61]) {
    const path = folder + "/" + codec + "-" + frames + ".mp4";
    const args = [
      ...prefix,
      "--to",
      String(17 + frames),
      "--encoder",
      "vaapi-" + codec,
      "--qp",
      codec === "hevc" ? "6" : "8",
      "--out",
      path,
    ];
    const result = JSON.parse(execFileSync("bun", args, { encoding: "utf8", env }));
    assert(result.ok && result.frames === frames);
    const probe = JSON.parse(
      execFileSync("ffprobe", [
        "-v",
        "error",
        "-show_streams",
        "-show_packets",
        "-show_entries",
        "packet=stream_index,pts,flags,duration",
        "-of",
        "json",
        path,
      ]),
    );
    const packets = probe.packets.filter((p) => p.stream_index === 0);
    assert.equal(frames, packets.length);
    assert(
      packets.every((p, i) => p.pts === i * 1600 && p.duration === 1600 && p.flags.includes("K") === (i % 60 === 0)),
    );
    assert(probe.streams.every((s) => s.duration_ts === frames * 1600 && s.start_pts === 0));
    execFileSync("ffmpeg", ["-v", "error", "-xerror", "-i", path, "-f", "null", "-"]);
    results.push({ codec, frames, firstFrame: 17 });
  }
const bad = spawnSync(
  "bun",
  [...prefix, "--to", "18", "--scale", "0.5", "--encoder", "vaapi-h264", "--out", folder + "/reject.mp4"],
  { encoding: "utf8", env },
);
assert(bad.status !== 0 && /Direct VA currently supports/.test(bad.stdout + bad.stderr), bad.stdout + bad.stderr);
const ranges = [];
for (const [key, from, to] of [
  ["camera", 101, 112],
  ["loop", 117, 125],
  ["cadence", 121, 129],
  ["iris", 137, 144],
  ["rewind", 104, 113],
  ["flight", 260, 268],
]) {
  const args = [
    "cli/src/bin.ts",
    "render",
    "films/" + key + "/film.tsx",
    "--resident",
    "--workers",
    "1",
    "--from",
    String(from),
    "--to",
    String(to),
    "--encoder",
    "vaapi-h264",
    "--qp",
    "8",
    "--json",
  ];
  const files = [];
  for (const mode of ["0", "1"]) {
    const path = folder + "/" + key + "-" + mode + ".mp4";
    files.push(path);
    const runEnv = { ...env, TONGUE_DIRECT_DECODE: mode, LD_PRELOAD: mode === "1" ? env.LD_PRELOAD : "" };
    const result = JSON.parse(execFileSync("bun", [...args, "--out", path], { encoding: "utf8", env: runEnv }));
    assert(result.ok && result.frames === to - from);
  }
  execFileSync("cmp", files);
  ranges.push({ key, from, to });
  console.log("Identical range", key, from, to);
}
const dev = spawnSync(
  "bun",
  [...prefix, "--to", "18", "--encoder", "vaapi-h264", "--out", folder + "/invalid-device.mp4"],
  { encoding: "utf8", env: { ...env, TONGUE_VAAPI_DEVICE: "/dev/null" } },
);
assert(dev.status !== 0 && /Resident initialization/.test(dev.stdout + dev.stderr));
writeFileSync(
  "phase6/results/boundaries.json",
  JSON.stringify({ passed: results, ranges, rejectedHalfSize: true, rejectedDevice: true }, null, 2) + "\n",
);
console.log("Passed 10 short range exports and rejected unsupported scale");
