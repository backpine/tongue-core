import cases from "./cases.mjs";
import { readFileSync as read, writeFileSync as write } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
process.chdir(import.meta.dir + "/..");
const get = (path) => JSON.parse(read(path));
const inputs = get("phase45/results/inputs.json");
const results = get("phase6/results/renders.json");
const audit = get("phase6/results/audit.json");
const camera = { "5994b27ea": "Camera · H.264" };
const signal = { "97059f87b": "Signal · H.264" };
const orbit = { dac9af69a: "Orbit · H.264" };
const mosaic = { ...camera, ...orbit, ...signal };
const sources = {
  flight: { d4d515612: "Speaker · VP9 alpha", ...camera, afc9877e7: "Room · H.264" },
  cadence: { c5783c30f: "Dial · Variable rate" },
  iris: { "0588af858": "Iris · VP9 alpha" },
  prism: {},
  signal: {},
  hevc: camera,
  broadcast: { "95dcb856d": "Lower third · VP9 alpha", ...camera },
  rewind: orbit,
  camera,
  parallel: mosaic,
  mosaic,
  ladder: { f5cecd624: "Opacity · VP9 alpha" },
  detail: signal,
  orbit: {},
  loop: { hevc: "Portrait · HEVC" },
};
const scenes = [],
  movies = {};
for (const [key, tracks] of Object.entries(sources)) {
  const { name, type, detail, codec } = cases.find((c) => c.key === key);
  const r = results[key];
  const referenceHash = r.referenceHash;
  assert.equal(r.sha256, referenceHash);
  assert.equal(
    createHash("sha256")
      .update(read("out/p6/" + key + "-n.mp4"))
      .digest("hex"),
    referenceHash,
  );
  assert(audit.replay[key].stats.outputs === r.frames);
  assert.equal(r.output.count, r.frames);
  for (const id of Object.keys(tracks)) assert(inputs[id].timeline.length > 0);
  scenes.push({
    key,
    name: key === "flight" ? "One Coherent Thought" : key === "parallel" ? "Mosaic · Four workers" : name,
    type,
    detail,
    codec,
    ...r,
    referenceHash,
    tracks,
  });
  if (["flight", "iris", "broadcast", "ladder"].includes(key))
    movies[key + "Mask"] = read("out/p6/" + key + "-mask.mp4").toString("base64");
  movies[key] = read("out/p6/" + key + "-view.mp4").toString("base64");
}
assert.equal(scenes.length, 15);
assert.equal(
  scenes.reduce((a, b) => a + b.frames, 0),
  3426,
);
const page = read("phase6/view.html", "utf8")
  .replace("__PLAYER__", () => read("phase6/player.js", "utf8"))
  .replace("__SCENES__", () => JSON.stringify(scenes))
  .replace("__INPUTS__", () => JSON.stringify(inputs))
  .replace("__AUDIT__", () => JSON.stringify(audit))
  .replace("__MOVIES__", () => JSON.stringify(movies));
write("out/p6/index.html", page);
console.log(scenes.length, Buffer.byteLength(page));
