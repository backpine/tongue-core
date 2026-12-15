// Run after preparing media. Keep all comparisons serial and rotate order.
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import { cpus, release } from "node:os";
import assert from "node:assert/strict";
import studios from "./studios.json" with { type: "json" };
process.chdir(import.meta.dir + "/..");
const directory = resolve(process.argv[2] || ".lab/trial");
mkdirSync(directory, { recursive: true });
const node = process.env.TONGUE_VAAPI_DEVICE || "/dev/dri/renderD128";
const hardware = {
  node,
  cpu: cpus()[0]?.model,
  os: release(),
  bun: Bun.version,
  ffmpeg: execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0],
  gpu: execFileSync("vainfo", ["--display", "drm", "--device", node], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\n")
    .find((x) => x.includes("Driver version")),
};
writeFileSync(directory + "/machine.json", JSON.stringify(hardware, null, 2) + "\n");
const current = "../../packages/cli/src/bin.ts";
const profiles = {
  native: [current, "--raster", "native", "--workers", "8", "--encoder", "vaapi-h264"],
  resident: ["cli/src/bin.ts", "--resident"],
  staged: [current, "--raster", "gpu", "--workers", "1", "--encoder", "vaapi-h264"],
};
const mode = process.argv[3];
const orders =
  mode === "staged"
    ? [["staged"], ["staged"], ["staged"]]
    : mode === "warm"
      ? [["native", "resident"]]
      : [
          ["native", "resident"],
          ["resident", "native"],
          ["native", "resident"],
        ];
for (const [round, order] of orders.entries())
  for (const studio of studios)
    for (const path of order) {
      const [cli, ...options] = profiles[path];
      const filename = directory + "/" + studio.key + "-" + path;
      const trace = filename + "-" + round + ".json";
      const output = filename + ".mp4";
      const args = [
        cli,
        "render",
        "films/" + studio.key + "/film.tsx",
        ...options,
        "--qp",
        "8",
        "--json",
        "--out",
        output,
      ];
      const result = JSON.parse(
        execFileSync("/usr/bin/time", ["-f", "%e %U %S %M", "-o", directory + "/time.txt", "bun", ...args], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "inherit"],
        }),
      );
      const [elapsed, user, system, peakKiB] = readFileSync(directory + "/time.txt", "utf8")
        .trim()
        .split(" ")
        .map(Number);
      assert(
        result.ok &&
          result.seconds > 0 &&
          result.frames === studio.frames &&
          result.width === 1920 &&
          result.height === 1080,
      );
      assert.equal(result.encoder, "vaapi-h264 qp 8");
      assert.equal(result.raster, path === "native" ? "native" : "gpu");
      assert.equal(result.workers, path === "native" ? 8 : 1);
      if (path === "resident")
        assert.deepEqual(result.profile.surfaces, {
          starts: studio.sources,
          imports: studio.frames * studio.sources,
          outputs: studio.frames,
          skipped: 0,
          rewinds: 0,
        });
      const sha256 = createHash("sha256").update(readFileSync(output)).digest("hex");
      const { out, ...render } = result;
      writeFileSync(
        trace,
        JSON.stringify(
          { key: studio.key, path, round, render, sha256, process: { elapsed, user, system, peakKiB } },
          null,
          2,
        ) + "\n",
      );
      console.log(round, studio.key, path, result.seconds.toFixed(3), result.fps.toFixed(1), sha256.slice(0, 9));
    }
