import { createHash } from "node:crypto";
import { existsSync, readFileSync as read, writeFileSync as write } from "node:fs";
import assert from "node:assert/strict";
import base from "../phase6/cases.mjs";
import catalog from "./catalog.mjs";
process.chdir(import.meta.dir + "/..");
const site = "https://idea.backpine.com",
  study = "tongue-core-amd-native-studios-v78";
const desc =
  "Watch 36 new Tongue studios and 15 regression renders with stereo sound, including native cold media preparation, direct GPU decoding and hardware export.";
async function request(path, opts) {
  const response = await fetch(site + path, { ...opts, signal: AbortSignal.timeout(240000) });
  if (!response.ok) throw Error(path + " " + response.status + " " + (await response.text()).slice(0, 120));
  return response.json();
}
function valid(s) {
  assert.match(s, /^[\w-]+$/);
  return s;
}
const { ideas } = await request("/ideas");
const existing = ideas.find((v) => v.metadata?.study === study);
const idea = valid(
  (
    existing ??
    (await request("/ideas", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Tongue · Native studio gallery",
        description: desc,
        kind: "render-comparison",
        metadata: { study },
      }),
    }))
  ).id,
);
const path = "/ideas/" + idea + "/files";
const { files } = await request(path);
const folder = "out/p78/suite/";
const record = "phase78/results/publication.json";
const publication = existsSync(record) ? JSON.parse(read(record)) : { idea, clips: {} };
assert.equal(publication.idea, idea);
async function send(file, name, type, description, expected) {
  const data = read(file),
    sha256 = createHash("sha256").update(data).digest("hex");
  if (expected) assert.equal(sha256, expected);
  let result = files.find((x) => x.filename === name && x.metadata?.sha256 === sha256);
  if (!result) {
    const form = new FormData();
    form.set("file", new Blob([data], { type }), name);
    form.set("description", description);
    form.set("metadata", JSON.stringify({ sha256 }));
    result = await request(path, { method: "POST", body: form });
  }
  const url = site + "/files/" + valid(result.id) + "/content";
  console.log(name, url);
  return { url, sha256 };
}
const all = [...catalog, ...base];
if (process.argv[2] === "page") {
  for (const s of all)
    assert.equal(publication.clips[s.key].sha256, JSON.parse(read(folder + s.key + ".verified")).preview);
  const result = await send("out/p78/index.html", "index.html", "text/html", desc);
  Object.assign(publication, result);
} else {
  for (const s of all) {
    const file = folder + s.key;
    if (!existsSync(file + ".verified")) continue;
    const check = JSON.parse(read(file + ".verified"));
    if (publication.clips[s.key]?.sha256 === check.preview) continue;
    publication.clips[s.key] = await send(
      file + "-web.mp4",
      s.key + ".mp4",
      "video/mp4",
      s.name + " · Stereo preview",
      check.preview,
    );
    write(record, JSON.stringify(publication, null, 2) + "\n");
  }
}
write(record, JSON.stringify(publication, null, 2) + "\n");
