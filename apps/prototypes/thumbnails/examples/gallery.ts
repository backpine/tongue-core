import { createCanvas, loadImage } from "@napi-rs/canvas";
import { Schema } from "effect";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

const out = join(import.meta.dir, "../out");
const site = "https://idea.backpine.com";
const marker = "tongue-core-thumbnail-study-v1";
const publish = process.argv.includes("--publish");
const reportSchema = Schema.Struct({
  samples: Schema.Array(Schema.Struct({
    id: Schema.String, title: Schema.String, purpose: Schema.String, category: Schema.String, strategy: Schema.String,
    width: Schema.Number, height: Schema.Number, engine: Schema.String,
  })),
  comparisons: Schema.Array(Schema.Struct({
    id: Schema.String,
    engines: Schema.Array(Schema.Struct({
      engine: Schema.String, medianMs: Schema.Number, changedPixelPercent: Schema.Number, meanRgbError: Schema.Number,
    })),
  })),
});
const report = Schema.decodeUnknownSync(reportSchema)(await Bun.file(join(out, "study.json")).json());
const row = Schema.Struct({ id: Schema.String });
const ideasSchema = Schema.Struct({
  ideas: Schema.Array(Schema.Struct({ id: Schema.String, metadata: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)) })),
});
const filesSchema = Schema.Struct({
  files: Schema.Array(Schema.Struct({
    id: Schema.String, filename: Schema.String, metadata: Schema.NullOr(Schema.Record(Schema.String, Schema.Unknown)),
  })),
});

async function request(path: string, options?: RequestInit) {
  const response = await fetch(site + path, { ...options, signal: AbortSignal.timeout(45_000) });
  if (!response.ok) throw new Error(`${options?.method ?? "GET"} ${path} · ${response.status} · ${(await response.text()).slice(0, 250)}`);
  return response;
}

async function findIdea() {
  const ideas = Schema.decodeUnknownSync(ideasSchema)(await (await request("/ideas")).json()).ideas;
  const existing = ideas.find((idea) => idea.metadata?.["study"] === marker);
  if (existing) return existing.id;
  const response = await request("/ideas", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({
      title: "Thumbnail studies · Tongue Core",
      kind: "rendering-prototype",
      description: "Twenty layered thumbnail designs and five paired comparisons across native Canvas, browser Canvas, and HTML/CSS.",
      metadata: { study: marker },
    }),
  });
  return Schema.decodeUnknownSync(row)(await response.json()).id;
}

function sha(bytes: Uint8Array) {
  return new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
}

const ideaId = publish ? await findIdea() : undefined;
const filesEndpoint = ideaId ? `/ideas/${ideaId}/files` : undefined;
const previous = filesEndpoint ? Schema.decodeUnknownSync(filesSchema)(await (await request(filesEndpoint)).json()).files : [];
const uploaded = new Map<string, { path: string; sha256: string }>();
const directory = join(out, "gallery");
await mkdir(directory, { recursive: true });

async function upload(filename: string, mime: string, description: string, metadata: object = {}) {
  if (!filesEndpoint) return filename;
  const bytes = await Bun.file(join(directory, filename)).bytes();
  const sha256 = sha(bytes);
  let item = previous.find((file) => file.filename === filename && file.metadata?.["sha256"] === sha256);
  if (!item) {
    const form = new FormData();
    form.set("file", new Blob([Buffer.from(bytes)], { type: mime }), filename);
    form.set("description", description);
    form.set("metadata", JSON.stringify({ ...metadata, sha256 }));
    const saved = Schema.decodeUnknownSync(row)(await (await request(filesEndpoint, { method: "POST", body: form })).json());
    item = { filename, id: saved.id, metadata: { sha256 } };
  }
  const path = `/files/${item.id}/content`;
  uploaded.set(filename, { path, sha256 });
  return path;
}

async function copyArtwork(input: string, filename: string, description: string, metadata: object) {
  const image = await loadImage(await Bun.file(join(out, input)).bytes());
  const canvas = createCanvas(image.width, image.height);
  canvas.getContext("2d").drawImage(image, 0, 0);
  await Bun.write(join(directory, filename), await canvas.encode("webp", 93));
  return upload(filename, "image/webp", description, metadata);
}

async function batches<A, B>(items: readonly A[], run: (item: A) => Promise<B>) {
  const results: B[] = [];
  for (let offset = 0; offset < items.length; offset += 5) {
    results.push(...await Promise.all(items.slice(offset, offset + 5).map(run)));
  }
  return results;
}

const gallerySamples = await batches(report.samples, async (sample) => ({
  ...sample,
  url: await copyArtwork(`renders/${sample.id}.png`, `${sample.id}.webp`, sample.strategy, sample),
}));
const sampleById = new Map(gallerySamples.map((sample) => [sample.id, sample]));
const comparisons = [];
for (const comparison of report.comparisons) {
  const sample = sampleById.get(comparison.id);
  if (!sample) throw new Error(`Missing gallery sample: ${comparison.id}`);
  comparisons.push({
    id: comparison.id,
    engines: await Promise.all(comparison.engines.map(async (result) => ({
      ...result,
      url: result.engine === sample.engine ? sample.url : await copyArtwork(
        `compare/${sample.id}--${result.engine}.png`,
        `${sample.id}--${result.engine}.webp`,
        `${sample.title} rendered with ${result.engine}`,
        { width: sample.width, height: sample.height, ...result },
      ),
    }))),
  });
}
const template = await Bun.file(join(import.meta.dir, "gallery.html")).text();
const payload = JSON.stringify({ samples: gallerySamples, comparisons }).replaceAll("<", "\\u003c");
const localPath = join(directory, "index.html");
await Bun.write(localPath, template.replace("__STUDY_DATA__", () => payload));

if (ideaId) {
  const page = await upload("index.html", "text/html", "Interactive gallery and renderer comparison");
  await batches([...uploaded], async ([name, file]) => {
    const response = await request(file.path);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (sha(bytes) === file.sha256) return;
    if (name === "index.html") {
      const source = await Bun.file(localPath).text();
      const served = new TextDecoder().decode(bytes);
      // Cloudflare can inject one challenge script at the end of the body.
      const injected = [...served.matchAll(/<script(?:\s[^>]*)?>[\s\S]*?<\/script>/g)].find(([script]) =>
        script.includes("window.__CF$cv$params=") && script.includes("/cdn-cgi/challenge-platform/scripts/jsd/main.js"),
      )?.[0];
      if (injected && served.replace(injected, "") === source) return;
    }
    throw new Error(`Published bytes differ: ${name}`);
  });
  const url = site + page;
  await Bun.write(join(out, "links.json"), JSON.stringify({ ideaId, url, attachments: uploaded.size }, null, 2) + "\n");
  console.log(`${url} · verified ${uploaded.size} attachments`);
} else {
  console.log(localPath);
}
