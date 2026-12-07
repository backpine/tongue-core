import { createHash } from "node:crypto";
import { mkdir, rename, unlink } from "node:fs/promises";
import { resolve } from "node:path";
import { NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS } from "@gltf-transform/extensions";
import { dedup, meshopt } from "@gltf-transform/functions";
import { MeshoptDecoder, MeshoptEncoder } from "meshoptimizer";
import { safeId, sources } from "./assets.ts";

export const cacheRoot = new URL("../assets/cache/", import.meta.url);
const sourceRoot = new URL("source/", cacheRoot);

type Source = {
  readonly url: string;
  readonly page: string;
  readonly credit: string;
  readonly license: string;
  readonly sha256?: string;
  readonly local?: URL;
};

function hash(bytes: Uint8Array): string {
  return createHash("sha256").update(bytes).digest("hex");
}

async function atomicWrite(path: URL, data: Uint8Array | string) {
  const temporary = new URL(path.href + "." + crypto.randomUUID() + ".tmp");
  try {
    await Bun.write(temporary, data);
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function input(source: Source, file: URL) {
  const fileOnDisk = Bun.file(file);
  const local = source.local ? Bun.file(source.local) : undefined;
  let bytes: Uint8Array;
  if (await fileOnDisk.exists()) bytes = await fileOnDisk.bytes();
  else if (local && await local.exists()) bytes = await local.bytes();
  else {
    const response = await fetch(source.url, { signal: AbortSignal.timeout(120_000) });
    if (!response.ok) throw new Error(source.url + " returned HTTP " + response.status);
    bytes = new Uint8Array(await response.arrayBuffer());
  }
  const sha256 = hash(bytes);
  if (source.sha256 && source.sha256 !== sha256) throw new Error("Source checksum mismatch for " + source.url);
  if (!(await fileOnDisk.exists())) await atomicWrite(file, bytes);
  return { sha256, bytes };
}

await MeshoptEncoder.ready;
await MeshoptDecoder.ready;
const io = new NodeIO()
  .registerExtensions(ALL_EXTENSIONS)
  .registerDependencies({ "meshopt.encoder": MeshoptEncoder, "meshopt.decoder": MeshoptDecoder });

async function prepareModel(id: string, path: string | Uint8Array, provenance: object) {
  const doc = typeof path === "string" ? await io.read(path) : await io.readBinary(path);
  const root = doc.getRoot();
  if (!root.listScenes().length || !root.listMeshes().length) throw new Error(id + " contains no scene geometry");
  await doc.transform(dedup(), meshopt({ encoder: MeshoptEncoder, level: "medium" }));
  const bytes = await io.writeBinary(doc);
  const report = {
    id, ...provenance, bytes: bytes.byteLength, sha256: hash(bytes),
    nodes: root.listNodes().map(node => node.getName()).filter(Boolean),
    meshes: root.listMeshes().length,
    materials: root.listMaterials().map(material => material.getName()),
    animations: root.listAnimations().map(clip => clip.getName()),
    extensions: root.listExtensionsUsed().map(extension => extension.extensionName),
  };
  await atomicWrite(new URL(id + ".glb", cacheRoot), bytes);
  await atomicWrite(new URL(id + ".json", cacheRoot), JSON.stringify(report, null, 2) + "\n");
  console.log(id + " · " + report.meshes + " meshes · " + report.bytes.toLocaleString() + " B");
}

async function modelFromSource(id: string, source: Source, refresh: boolean) {
  if (!refresh && await Bun.file(new URL(id + ".glb", cacheRoot)).exists() && await Bun.file(new URL(id + ".json", cacheRoot)).exists()) return;
  const { bytes, sha256 } = await input(source, new URL(id + ".glb", sourceRoot));
  await prepareModel(id, bytes, { source: source.url, page: source.page, credit: source.credit, license: source.license, sourceBytes: bytes.byteLength, sourceSha256: sha256 });
}

async function environmentFromSource(id: string, source: Source) {
  const file = new URL(id + ".hdr", cacheRoot);
  if (await Bun.file(file).exists()) return;
  const { bytes, sha256 } = await input(source, new URL(id + ".hdr", sourceRoot));
  const magic = new TextDecoder().decode(bytes.subarray(0, 11));
  if (!magic.startsWith("#?RADIANCE") && !magic.startsWith("#?RGBE")) throw new Error("Not a Radiance HDR: " + id);
  await atomicWrite(file, bytes);
  await atomicWrite(new URL(id + ".json", cacheRoot), JSON.stringify({ id, ...source, sha256, bytes: bytes.byteLength }, null, 2) + "\n");
  console.log(id + " · HDR environment · " + bytes.byteLength.toLocaleString() + " B");
}

if (import.meta.main) {
  await mkdir(sourceRoot, { recursive: true });
  const [command, path, identifier] = Bun.argv.slice(2);
  if (command === "import" && path && identifier) {
    const id = safeId(identifier);
    const file = Bun.file(resolve(path));
    await prepareModel(id, resolve(path), { source: path, sourceBytes: file.size, sourceSha256: hash(await file.bytes()) });
  } else if (command === undefined || command === "--rebuild") {
    const results = await Promise.allSettled([
      ...Object.entries(sources.models).map(([id, source]) => modelFromSource(id, source, command === "--rebuild")),
      ...Object.entries(sources.environments).map(([id, source]) => environmentFromSource(id, source)),
    ]);
    const errors = results.flatMap(result => result.status === "rejected" ? [result.reason] : []);
    if (errors.length) throw new AggregateError(errors, errors.map(String).join("\n"));
  } else {
    throw new Error("Usage: bun run assets [--rebuild | import <file.glb|file.gltf> <id>]");
  }
}
