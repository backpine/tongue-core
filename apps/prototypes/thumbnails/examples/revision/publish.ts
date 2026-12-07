import { Schema } from "effect";
import { join } from "node:path";
import { recipes } from "./recipes.ts";

const out = join(import.meta.dir, "../../out/revision");
const site = "https://idea.backpine.com";
const marker = "tongue-thumbnail-layer-revisions-1";
const publish = process.argv.includes("--publish");
const id = Schema.Struct({ id: Schema.String });
const ideaRows = Schema.Struct({
  ideas: Schema.Array(Schema.Struct({ id: Schema.String, metadata: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)) })),
});
const fileRows = Schema.Struct({
  files: Schema.Array(Schema.Struct({ id: Schema.String, filename: Schema.String, metadata: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)) })),
});

async function request(path: string, options?: RequestInit) {
  const response = await fetch(site + path, { ...options, signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`${path} · ${response.status} · ${(await response.text()).slice(0, 200)}`);
  return response;
}

async function getIdea() {
  const { ideas } = Schema.decodeUnknownSync(ideaRows)(await (await request("/ideas")).json());
  const existing = ideas.find((entry) => entry.metadata?.["study"] === marker);
  if (existing) return existing.id;
  const response = await request("/ideas", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Thumbnail revisions · Tongue",
      kind: "thumbnail-layer-study",
      description: "24 thumbnails composed and refined with the layer CLI. Compares final images, first drafts and isolated layers.",
      metadata: { study: marker },
    }),
  });
  return Schema.decodeUnknownSync(id)(await response.json()).id;
}

const idea = publish ? await getIdea() : undefined;
const endpoint = idea ? `/ideas/${idea}/files` : undefined;
const previous = endpoint ? Schema.decodeUnknownSync(fileRows)(await (await request(endpoint)).json()).files : [];
const fingerprints = new Map<string, string>();
const digest = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

async function upload(filename: string, mime: string, path: string, description: string) {
  if (!endpoint) return path;
  const bytes = await Bun.file(join(out, path)).bytes();
  const sha256 = digest(bytes);
  const old = previous.find((entry) => entry.filename === filename && entry.metadata?.["sha256"] === sha256);
  let fileId = old?.id;
  if (!fileId) {
    const form = new FormData();
    form.set("file", new Blob([Buffer.from(bytes)], { type: mime }), filename);
    form.set("description", description);
    form.set("metadata", JSON.stringify({ sha256 }));
    fileId = Schema.decodeUnknownSync(id)(await (await request(endpoint, { method: "POST", body: form })).json()).id;
  }
  const url = `/files/${fileId}/content`;
  fingerprints.set(url, sha256);
  return url;
}

async function groups<A, B>(items: readonly A[], run: (item: A) => Promise<B>) {
  const result: B[] = [];
  for (let i = 0; i < items.length; i += 6) result.push(...await Promise.all(items.slice(i, i + 6).map(run)));
  return result;
}

async function evidence(path: string) {
  const bytes = await Bun.file(join(out, path)).bytes();
  return `data:image/webp;base64,${Buffer.from(bytes).toString("base64")}`;
}

const gallery = await groups(recipes, async ({ id, title, category, width, height, critique }) => ({
  id, title, category, width, height, critique,
  final: await upload(`${id}.webp`, "image/webp", `final/${id}.webp`, critique),
  draft: await evidence(`draft/${id}.webp`),
  type: await evidence(`type/${id}.webp`),
  subject: await evidence(`subject/${id}.webp`),
}));

const template = await Bun.file(join(import.meta.dir, "page.html")).text();
const source = template.replace("__REVISION_DATA__", () => JSON.stringify(gallery).replaceAll("<", "\\u003c"));
const filename = publish ? "published.html" : "index.html";
await Bun.write(join(out, filename), source);
if (idea) {
  const url = await upload("index.html", "text/html", filename, "Thumbnail revision gallery");
  await groups([...fingerprints], async ([path, sha256]) => {
    const bytes = new Uint8Array(await (await request(path)).arrayBuffer());
    if (digest(bytes) === sha256) return;
    if (path === url) {
      const served = new TextDecoder().decode(bytes);
      const injected = [...served.matchAll(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g)].find(([script]) =>
        script.includes("window.__CF$cv$params=") && script.includes("/cdn-cgi/challenge-platform/scripts/jsd/main.js"),
      )?.[0];
      if (injected && served.replace(injected, "") === source) return;
    }
    throw new Error(`Published bytes differ: ${path}`);
  });
  await Bun.write(join(out, "links.json"), JSON.stringify({ idea, url: site + url, attachments: fingerprints.size }) + "\n");
  console.log(site + url);
} else {
  console.log(join(out, filename));
}
