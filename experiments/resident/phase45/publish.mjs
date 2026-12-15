// Publish the self-contained viewer once per revision. Previews are embedded in the HTML.
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
process.chdir(import.meta.dir + "/..");
const site = "https://idea.backpine.com";
const marker = "tongue-core-amd-native-input-v5";
const file = readFileSync("out/p45/index.html");
const sha256 = createHash("sha256").update(file).digest("hex");
const description =
  "Compare Phase 3 with native media inspection and MP4/WebM packet reading on 14 Tongue scenes. Includes playable previews, an interactive packet timeline and per-file verification.";
async function request(path, init) {
  const response = await fetch(site + path, { ...init, signal: AbortSignal.timeout(240000) });
  if (!response.ok) throw Error(path + " HTTP " + response.status + " " + (await response.text()).slice(0, 200));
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
        title: "Tongue · Native media reader",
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
writeFileSync("phase45/results/publication.json", JSON.stringify({ idea, url, sha256 }, null, 2) + "\n");
