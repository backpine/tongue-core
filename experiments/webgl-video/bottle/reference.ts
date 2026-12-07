import { createHash } from "node:crypto";

export const cache = new URL("../assets/cache/", import.meta.url);
const archive = new URL("../../../../backpine-youtube/matrix-support-asset-prep/deliverables/", import.meta.url);
export const idea = "https://idea.backpine.com";

export const references = [
  { view: "front", photo: "xmnz4j74hype", cutout: "8d979e43-6256-4b37-9279-083581363eca" },
  { view: "barcode-side", photo: "t3jvqf4vqsea", cutout: "c337a131-8023-451b-bff3-005c6d050a17" },
  { view: "drug-facts", photo: "g73m4ffnwgbs", cutout: "f35a5f66-0203-451b-bff3-005c6d050a17" },
  { view: "lot-side", photo: "sgnbv08drky2", cutout: "f6b9bf66-f571-4f3d-b7f0-d8ed00c796d6" },
];

export const checksum = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

export async function source(name: string, id: string, digest?: string) {
  const local = Bun.file(new URL(name, archive));
  const url = idea + "/files/" + id + "/content";
  let bytes: Buffer;
  if (await local.exists()) bytes = Buffer.from(await local.arrayBuffer());
  else {
    const response = await fetch(url, { signal: AbortSignal.timeout(90_000) });
    if (!response.ok) throw new Error(response.status + " fetching " + name);
    bytes = Buffer.from(await response.arrayBuffer());
  }
  if (digest && checksum(bytes) !== digest) throw new Error("Unexpected source digest for " + name);
  return bytes;
}
