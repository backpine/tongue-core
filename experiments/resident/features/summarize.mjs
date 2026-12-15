import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { cpus, release } from "node:os";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { resolve } from "node:path";
import features from "./cases.json" with { type: "json" };
import transparency from "../alpha/cases.json" with { type: "json" };
const alpha = process.env.TONGUE_SUITE === "alpha";
const cases = alpha ? transparency : features;
process.chdir(import.meta.dir + "/..");
const [measure, audited, markers, sweep] = alpha
  ? process.argv.slice(2)
  : [process.argv[2], process.argv[4], process.argv[5], process.argv[3]];
assert(measure && (alpha || sweep) && audited && markers, "Supply the timing, audit and marker directories");
const load = (path) => JSON.parse(readFileSync(path + ".json", "utf8"));
const suite = alpha ? "alpha" : "features";
const dir = resolve(suite + "/results");
mkdirSync(dir, { recursive: true });
const save = (key, body) => writeFileSync(dir + "/" + key + ".json", JSON.stringify(body, null, 2) + "\n");
const audit = load(audited + "/audit"),
  quality = load("out/" + suite + "/quality"),
  runs = [],
  urls = {},
  compatibility = {};
const device = process.env.TONGUE_VAAPI_DEVICE || "/dev/dri/renderD128";
const hardware = {
  cpu: cpus()[0].model,
  os: release(),
  bun: Bun.version,
  device,
  gpu: execFileSync("vainfo", ["--display", "drm", "--device", device], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
  })
    .split("\n")
    .find((l) => l.includes("Driver version")),
  ffmpeg: execFileSync("ffmpeg", ["-version"], { encoding: "utf8" }).split("\n")[0],
};
function collect(c, side, workers, folder) {
  const records = (alpha ? [0, 1, 2, 3, 4, 5] : [0, 1, 2]).map((i) =>
    load(folder + "/" + c.key + "-" + side + (folder === sweep ? "-" + workers : "") + "-" + i),
  );
  for (const [i, item] of records.entries()) {
    assert.equal(item.round, i);
    assert.equal(item.side, side);
    assert.equal(item.key, c.key);
    assert.equal(item.render.workers, workers);
    assert.equal(item.render.frames, c.frames);
    assert.equal(item.render.encoder, "vaapi-" + c.codec + " qp " + (c.qp ?? 8));
    assert(item.render.seconds > 0);
    if (side === "resident" && workers === c.workers) assert.equal(item.sha256, quality[c.key].resident.sha256);
    runs.push({ suite: folder === sweep ? "worker scaling" : "comparison", ...item });
  }
  const times = records.map((r) => r.render.seconds);
  const sorted = [...times].sort((a, b) => a - b);
  const seconds = alpha ? (sorted[2] + sorted[3]) / 2 : sorted[1];
  return { workers, times, seconds, fps: c.frames / seconds };
}
const studios = cases.map((c) => {
  const native = collect(c, "native", c.key === "cadence" ? 1 : 8, measure);
  const resident = collect(c, "resident", c.workers, measure);
  const q = quality[c.key];
  assert.equal(q.resident.sha256, audit[c.key].sha256);
  assert(q.ssim >= 0.995 && q.lowSSIM.min >= 0.99 && q.psnr >= 45);
  for (const side of ["native", "resident"]) {
    const id = c.key + "-" + side;
    for (const name of c.codec === "hevc" ? [id, id + "-avc"] : [id]) {
      const bytes = readFileSync("out/" + suite + "/" + name + ".mp4");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const receipt = load((alpha ? ".lab/alpha" : ".lab/v2") + "/receipts/" + name);
      assert.equal(receipt.sha256, sha256);
      assert.equal(receipt.bytes, bytes.length);
      assert.match(receipt.url, /^https:\/\/media\.tongue\.dev\/[a-z0-9]+$/);
      if (name === id) assert.equal(q[side].sha256, sha256);
      else compatibility[name] = { sha256, bytes: bytes.length };
      urls[name] = receipt.url;
    }
  }
  return { ...c, native, resident, speedup: native.seconds / resident.seconds };
});
const scaling = alpha
  ? undefined
  : [1, 2, 4].map((n) =>
      collect(
        cases.find((c) => c.key === "parallel"),
        "resident",
        n,
        sweep,
      ),
    );
const checks = load(markers + "/markers");
assert.equal(checks.length, alpha ? 4 : 7);
save("summary", { hardware, studios, ...(alpha ? { transparency: true } : { scaling, compatibility }) });
save("runs", runs);
save("audit", audit);
save("quality", quality);
save("markers", checks);
save("urls", urls);
console.table(
  studios.map((s) => ({ name: s.name, current: s.native.seconds, gpu: s.resident.seconds, speedup: s.speedup })),
);
if (scaling) console.table(scaling);
