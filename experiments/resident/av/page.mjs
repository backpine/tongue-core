import cases from "./cases.mjs";
import { readFileSync as read, writeFileSync as write } from "node:fs";
process.chdir(import.meta.dir + "/..");
const audio = {},
  items = [];
const group = process.argv.find((x) => x.startsWith("--pack="))?.split("=")[1];
const one = new Set(["flight", "prism", "iris", "signal", "camera", "hevc"]);
for (const k of [
  "flight",
  "prism",
  "iris",
  "signal",
  "broadcast",
  "camera",
  "parallel",
  "ladder",
  "cadence",
  "detail",
  "rewind",
  "hevc",
  "mosaic",
  "orbit",
]) {
  if (group && (one.has(k) ? "1" : "2") !== group) continue;
  const e = cases.find((x) => x.key === k);
  const r = JSON.parse(read("av/results/" + k + ".json"));
  for (const ref of [r.a, r.b]) audio[ref.pcm] ??= read("out/av/" + ref.pcm + ".pcm").toString("base64");
  items.push({
    ...e,
    ...r,
    name: k === "flight" ? "One Coherent Thought" : e.name,
    detail: k === "orbit" ? "Near-silent control. Watch the rings and the degree counter." : e.detail,
    movie: read("out/av/" + k + "-view.mp4").toString("base64"),
  });
}
const page = read("av/page.html", "utf8")
  .replace("__PLAYER__", () => read("av/player.js", "utf8"))
  .replace("__CASES__", () => JSON.stringify(items))
  .replace("__AUDIO__", () => JSON.stringify(audio));
write(group ? "out/av/pack-" + group + ".html" : "out/av/index.html", page.replace("__FULL__", "true"));
if (!group) write("out/av/listening-room.html", page.replace("__FULL__", "false"));
