// Maintainers only. Publish the hashed files together with the runner.
import { writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { picture, soundtrack, W, H, fps, frames } from "./pattern.mjs";
process.chdir(import.meta.dir);
execFileSync(
  "ffmpeg",
  [
    "-v",
    "error",
    "-n",
    "-f",
    "rawvideo",
    "-pix_fmt",
    "yuv420p",
    "-s",
    W + "x" + H,
    "-r",
    String(fps),
    "-i",
    "pipe:0",
    "-vf",
    "scale=640:384:flags=neighbor",
    "-c:v",
    "libx264",
    "-qp",
    "10",
    "-g",
    "30",
    "-threads",
    "1",
    "-colorspace",
    "bt709",
    "-color_primaries",
    "bt709",
    "-color_trc",
    "bt709",
    "-color_range",
    "tv",
    "clock.mp4",
  ],
  { input: Buffer.concat(Array.from({ length: frames }, (_, i) => picture(i))) },
);
writeFileSync("clicks.s16", soundtrack(), { flag: "wx" });
writeFileSync(
  "inputs.json",
  JSON.stringify(
    Object.fromEntries(
      ["pattern.mjs", "clock.mp4", "clicks.s16"].map((p) => [p, createHash("sha256").update(readFileSync(p)).digest("hex")]),
    ),
    null,
    2,
  ) + "\n",
);
