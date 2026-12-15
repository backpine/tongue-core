import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const read = (file) => readFileSync(file, "utf8");
const load = (key) => JSON.parse(read("results/" + key + ".json"));
const data = {
  ...load("summary"),
  urls: load("urls"),
  quality: load("quality"),
  runs: load("runs"),
  audit: load("audit"),
  clock: load("clock"),
  posters: {},
  thumbs: {},
};
function still(path, size, time) {
  return (
    "data:image/jpeg;base64," +
    execFileSync("ffmpeg", [
      "-v",
      "error",
      "-ss",
      time,
      "-i",
      path,
      "-frames:v",
      "1",
      "-vf",
      "scale=" + size + ":-2",
      "-q:v",
      "3",
      "-f",
      "mjpeg",
      "pipe:1",
    ]).toString("base64")
  );
}
for (const { key } of data.studios) {
  const q = data.quality[key];
  assert.equal(q.native.audioSha256, q.resident.audioSha256);
  assert.equal(data.audit[key].sha256, q.resident.sha256);
  data.posters[key] = ["native", "resident"].map((side) => {
    const name = key + "-" + side,
      file = "out/" + name + ".mp4";
    assert.match(data.urls[name], /^https:\/\/media\.tongue\.dev\/[a-z0-9]+$/);
    assert.equal(q[side].sha256, createHash("sha256").update(readFileSync(file)).digest("hex"));
    return still(file, 960, "0");
  });
  data.thumbs[key] = still("out/" + key + "-resident.mp4", 208, "3.6");
}
const html = read("report/page.html")
  .replace("__FONT__", () => readFileSync("films/orbit/assets/fonts/Inter.woff2").toString("base64"))
  .replace("__DATA__", () => JSON.stringify(data).replaceAll("<", "\\u003c"))
  .replace("__PLAYER__", () => read("report/player.js"));
writeFileSync("out/index.html", html);
