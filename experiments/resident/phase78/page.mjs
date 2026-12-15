import base from "../phase6/cases.mjs";
import catalog from "./catalog.mjs";
import { readFileSync as read, writeFileSync as write } from "node:fs";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
process.chdir(import.meta.dir + "/..");
const { films, totals } = JSON.parse(read("phase78/results/audit.json"));
const remote = process.argv[2] === "remote";
const published = remote ? JSON.parse(read("phase78/results/publication.json")).clips : {};
const dest = "out/p78/";
const details = {
  hevc: "Check the fine hair, skin tones and highlighted words in this HEVC portrait.",
  orbit: "Watch the rotating rings and the gradient on the sphere. This is the near-silent control.",
  flight:
    "Follow the words from the speaker’s chest around his shoulder and behind his cap. The room cuts to black at 2.8 s." +
    (totals.exact === 15 ? "" : " See Render checks for the first-frame difference."),
};
const names = { flight: "One Coherent Thought", parallel: "Mosaic × 4", hevc: "Portrait in HEVC" };
const reel = [...catalog, ...base.map((x) => ({ ...x, type: "Benchmarks" }))].map((s) => {
  const k = s.key,
    file = dest + "suite/" + k,
    r = films[k];
  assert(r.frames === s.frames);
  const item = {
    key: k,
    type: s.type,
    name: names[k] || s.name,
    detail: details[k] || s.detail,
    frames: r.frames,
    codec: s.codec === "hevc" ? "HEVC" : "H.264",
    poster: "data:image/webp;base64," + read(file + ".webp").toString("base64"),
    bytes: r.previewBytes,
    render: r.renderSeconds,
    wall: r.wallSeconds,
  };
  if (remote) {
    assert.equal(published[k].sha256, r.preview);
    item.url = published[k].url;
  } else {
    const bytes = read(file + "-web.mp4");
    assert.equal(createHash("sha256").update(bytes).digest("hex"), r.preview);
    item.file = bytes.toString("base64");
  }
  return item;
});
assert.equal(reel.length, 51);
const html = read("phase78/view.html", "utf8")
  .replace("__FONT__", () => read("films/flight/assets/fonts/Inter.woff2").toString("base64"))
  .replace("__TOTALS__", () => JSON.stringify(totals))
  .replace("__PLAYER__", () => read("phase78/player.js", "utf8"))
  .replace("__FILMS__", () => JSON.stringify(reel).replaceAll("<", "\\u003c"));
const path = dest + (remote ? "index" : "offline") + ".html";
write(path, html);
console.log(path, html.length);
