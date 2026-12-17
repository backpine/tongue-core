// Publish the self-contained viewer once per revision. The movies live on Tongue.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const site = "https://idea.backpine.com";
const features = process.argv.includes("--features");
const alpha = process.argv.includes("--alpha");
assert(!(alpha && features));
const marker = alpha
  ? "tongue-core-amd-alpha-v3"
  : features
    ? "tongue-core-amd-features-v2"
    : "tongue-core-amd-resident-v1";
const file = readFileSync(alpha ? "out/alpha/index.html" : features ? "out/features/index.html" : "out/index.html");
const sha256 = createHash("sha256").update(file).digest("hex");
const description = alpha
  ? "Transparent VP9 WebM composited by both Tongue pipelines. Includes One Coherent Thought — Orbit, eight full HD movies, original overlays, hardware trace counts and opacity checks."
  : features
    ? "Five AMD render tests covering variable timing, resizing, reverse playback, HEVC and parallel workers. Includes ten original videos and frame checks."
    : "Four full HD Tongue studios rendered by the current and GPU-resident pipelines, with synchronized playback, timings and decoded output checks.";
async function request(path, init) {
  const response = await fetch(site + path, { ...init, signal: AbortSignal.timeout(60000) });
  if (!response.ok) throw Error(path + " HTTP " + response.status);
  return response.json();
}
function valid(id) {
  assert.equal(typeof id, "string");
  assert.match(id, /^[a-zA-Z0-9_-]+$/);
  return id;
}
const { ideas } = await request("/ideas");
const existing = ideas.find((x) => x.metadata?.study === marker);
const idea = valid(
  (
    existing ??
    (await request("/ideas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: alpha
          ? "Tongue · WebM transparency"
          : features
            ? "Tongue · AMD render tests"
            : "Tongue · GPU render lab",
        kind: "render-comparison",
        description,
        metadata: { study: marker },
      }),
    }))
  ).id,
);
const endpoint = "/ideas/" + idea + "/files";
const { files } = await request(endpoint);
let published = files.find((f) => f.filename === "index.html" && f.metadata?.sha256 === sha256);
if (!published) {
  const form = new FormData();
  form.set("file", new Blob([file], { type: "text/html" }), "index.html");
  form.set("description", description);
  form.set("metadata", JSON.stringify({ sha256 }));
  published = await request(endpoint, { method: "POST", body: form });
}
const url = site + "/files/" + valid(published.id) + "/content";
console.log(url);
writeFileSync(
  alpha
    ? "alpha/results/publication.json"
    : features
      ? "features/results/publication.json"
      : "results/publication.json",
  JSON.stringify({ idea, url, sha256 }, null, 2) + "\n",
);
