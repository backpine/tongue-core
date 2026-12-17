import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const features = process.argv.includes("--features");
const alpha = process.argv.includes("--alpha");
assert(!(alpha && features));
const results = alpha ? "alpha/results/" : features ? "features/results/" : "results/";
const output = alpha ? "out/alpha/" : features ? "out/features/" : "out/";
const read = (file) => readFileSync(file, "utf8");
const load = (key) => JSON.parse(read(results + key + ".json"));
const data = {
  ...load("summary"),
  urls: load("urls"),
  quality: load("quality"),
  runs: load("runs"),
  audit: load("audit"),
  ...(features || alpha ? { markers: load("markers") } : { clock: load("clock") }),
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
      file = output + name + ".mp4";
    assert.match(data.urls[name], /^https:\/\/media\.tongue\.dev\/[a-z0-9]+$/);
    assert.equal(q[side].sha256, createHash("sha256").update(readFileSync(file)).digest("hex"));
    return still(file, 960, "0");
  });
  data.thumbs[key] = still(output + key + "-resident.mp4", 208, key === "flight" ? "1.56" : "3.6");
}
let template = read("report/page.html");
if (features) {
  template = template
    .replace("GPU render lab</title>", "AMD feature tests</title>")
    .replace("<h1>GPU render lab</h1>", "<h1>AMD render tests</h1>")
    .replace("#bbf55c", "#ffc952")
    .replace('fill="#bbf55c"', 'fill="#ffc952"')
    .replace("</style>", read("report/features.css") + "\n</style>")
    .replace(/<!-- method -->[\s\S]*?<!-- end method -->/, () => read("report/features.html"));
}
if (alpha) {
  assert.equal(data.studios.length, 4);
  for (const s of data.studios) {
    assert.match(s.source, /^https:\/\/media\.tongue\.dev\/[a-z0-9]+$/);
    const count = s.alphaFrames ?? s.frames;
    assert.deepEqual(data.audit[s.key].vp9, [count, count]);
  }
  template = template
    .replaceAll("GPU render lab", "WebM transparency")
    .replace("Median of 3 runs", "Median of 6 runs")
    .replaceAll("#bbf55c", "#8cf1e1")
    .replace("</style>", read("report/alpha.css") + "\n</style>")
    .replace(/<!-- method -->[\s\S]*?<!-- end method -->/, () => read("report/alpha.html"))
    .replace('<a id="studio"', '<a id="webm" target="_blank" rel="noopener">Source WebM ↗</a><a id="studio"')
    .replace(
      /<footer><span>.*?<\/span>/,
      '<footer><span>Tongue Core · <a href="https://idea.backpine.com/files/892c8442-b5aa-4209-8607-199fd256bca1/content">Previous AMD tests ↗</a></span>',
    );
}
const html = template
  .replace("__FONT__", () => readFileSync("films/orbit/assets/fonts/Inter.woff2").toString("base64"))
  .replace("__DATA__", () => JSON.stringify(data).replaceAll("<", "\\u003c"))
  .replace("__PLAYER__", () => read("report/player.js"));
writeFileSync(output + "index.html", html);
