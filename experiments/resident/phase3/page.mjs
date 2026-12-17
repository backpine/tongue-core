import cases from "../av/cases.mjs";
import { readFileSync as read, writeFileSync as write } from "node:fs";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const sounds = {},
  scenes = [];
const order = [
  "flight",
  "prism",
  "iris",
  "signal",
  "hevc",
  "camera",
  "broadcast",
  "parallel",
  "mosaic",
  "ladder",
  "cadence",
  "detail",
  "rewind",
  "orbit",
];
for (const key of order) {
  const { name, type, detail, codec, workers, qp, frames } = cases.find((c) => c.key === key);
  const stats = JSON.parse(read("phase3/results/" + key + ".json"));
  assert.equal(stats.frames, frames);
  assert.equal(stats.b.aac, stats.c.aac);
  for (const k of ["a", "b", "c"]) {
    const handle = stats[k].pcm;
    sounds[handle] ??= read("out/p3/" + handle + ".pcm").toString("base64");
  }
  const movie = read("out/p3/" + key + "-preview.mp4").toString("base64");
  scenes.push({
    ...stats,
    key,
    name: key === "flight" ? "One Coherent Thought" : name,
    type,
    detail: key === "orbit" ? "Near-silent graphics control. Watch the moving rings and degree counter." : detail,
    codec,
    qp,
    workers,
    movie,
  });
}
const page = read("phase3/view.html", "utf8")
  .replace("__PLAYER__", () => read("phase3/player.js", "utf8"))
  .replace("__CASES__", () => JSON.stringify(scenes))
  .replace("__SOUNDS__", () => JSON.stringify(sounds));
write("out/p3/index.html", page.replace("__FULL__", "true"));
write("out/p3/phase-3.html", page.replace("__FULL__", "false"));
