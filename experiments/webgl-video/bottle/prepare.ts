import { mkdir } from "node:fs/promises";
import { Document, getBounds, NodeIO } from "@gltf-transform/core";
import { ALL_EXTENSIONS, KHRMaterialsIOR, KHRMaterialsTransmission, KHRMaterialsVolume } from "@gltf-transform/extensions";
import { PNG } from "pngjs";
import { attribute, bottleSurfaces, liquidY, optical } from "./geometry.ts";

import { cache, checksum, idea, references, source } from "./reference.ts";

const existing = {
  label: { name: "matrix-support-label-photo-wrap.png", id: "c9a168b3-d084-4710-8bd9-99fe30d58450", digest: "df159db5703026978bc7e2fd36a1a9e42d73ac89d57864d5d839c512af76675f" },
  scan: { name: "reference/matrix-support-hunyuan-shape-reference.glb", id: "584c80a8-221a-4516-8a7f-27e9e6e4ecf9", digest: "35a13adf19e08c8705a07189b84a474e8a2b7cf2ff9ba65c6f946f2116e5fbc2" },
};
function linear(value: number): number {
  const s = value / 255;
  return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
}

function srgb(input: number): number {
  const x = Math.min(1, Math.max(0, input));
  return Math.round(255 * (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055));
}

function neutralField(photo: PNG, channel: 0 | 1 | 2): Float32Array {
  const { data, width, height } = photo;
  const field = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    const sample: number[] = [];
    for (let y = Math.round(height * 0.04); y < height * 0.93; y += 3) {
      const index = 4 * (y * width + x);
      const red = data[index] ?? 0;
      const green = data[index + 1] ?? 0;
      const blue = data[index + 2] ?? 0;
      if ((data[index + 3] ?? 0) < 245 || Math.min(red, green, blue) < 142
          || Math.max(red, green, blue) - Math.min(red, green, blue) > 33) continue;
      sample.push(data[index + channel] ?? 0);
    }
    sample.sort((a, b) => a - b);
    field[x] = sample.length > 15 ? (sample[Math.floor(sample.length * 0.81)] ?? 183) : NaN;
  }
  const smooth = new Float32Array(width);
  for (let x = 0; x < width; x++) {
    let weighted = 0;
    let weight = 0;
    for (let d = -24; d <= 24; d++) {
      const at = (x + d + width) % width;
      const white = field[at];
      if (white === undefined || !Number.isFinite(white)) continue;
      const influence = 25 - Math.abs(d);
      weighted += white * influence;
      weight += influence;
    }
    smooth[x] = weight > 0 ? weighted / weight : 187;
  }
  return smooth;
}

function deLight(label: Buffer) {
  const photo = PNG.sync.read(label);
  const { width, height, data } = photo;
  const fields = [neutralField(photo, 0), neutralField(photo, 1), neutralField(photo, 2)];
  const corrected = new PNG({ width, height });
  const paper = [0.86, 0.853, 0.83];
  let coverage = 0;
  for (let i = 0; i < data.length; i += 4) {
    const x = (i / 4) % width;
    const alpha = data[i + 3] ?? 0;
    if (alpha > 127) coverage++;
    for (const [channel, field] of fields.entries()) {
      const pixel = linear(data[i + channel] ?? 0);
      const localWhite = linear(field[x] ?? 187);
      const gain = Math.min(2.05, Math.max(0.92, (paper[channel] ?? 0.85) / localWhite));
      // Correct white fields and preserve ink contrast and the paper's pale blue artwork.
      corrected.data[i + channel] = srgb(pixel * (0.31 + 0.69 * gain));
    }
    corrected.data[i + 3] = alpha;
  }
  return { png: PNG.sync.write(corrected), resolution: [width, height], paperCoverage: coverage / (width * height) };
}

function measure(bytes: Buffer) {
  const { width, height, data } = PNG.sync.read(bytes);
  const rows: Array<{ y: number; width: number }> = [];
  for (let y = 0; y < height; y++) {
    let first = width;
    let last = 0;
    for (let x = 0; x < width; x++) {
      if ((data[(y * width + x) * 4 + 3] ?? 0) > 180) {
        first = Math.min(first, x);
        last = Math.max(last, x);
      }
    }
    if (last - first >= 4) rows.push({ y, width: last - first + 1 });
  }
  const first = rows[0];
  const last = rows.at(-1);
  if (!first || !last) throw new Error("Empty reference silhouette");
  const size = last.y - first.y + 1;
  const widths = (top: number, bottom: number) => rows
    .filter(row => ((row.y - first.y) / size) >= top && ((row.y - first.y) / size) <= bottom)
    .map(row => row.width);
  const median = (values: number[]) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)] ?? 0;
  return { pixelsHigh: size, bodyWidthPixels: median(widths(0.52, 0.82)), capWidthPixels: median(widths(0.19, 0.25)) };
}

const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);

function makeAsset(atlas: Uint8Array) {
  const document = new Document();
  const scene = document.createScene("Matrix Support · optical surfaces");
  const buffer = document.createBuffer();
  const paper = document.createTexture("Balanced cylindrical label plate").setImage(atlas).setMimeType("image/png");
  const materialIor = document.createExtension(KHRMaterialsIOR);
  const materialTransmission = document.createExtension(KHRMaterialsTransmission);
  const materialVolume = document.createExtension(KHRMaterialsVolume);
  let triangles = 0;

  for (const [index, { name, geometry }] of bottleSurfaces().entries()) {
    const indices = geometry.getIndex();
    if (!indices || !(indices.array instanceof Uint32Array || indices.array instanceof Uint16Array)) {
      throw new Error(name + " requires unsigned mesh indices");
    }
    const primitive = document.createPrimitive()
      .setAttribute("POSITION", document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(attribute(geometry, "position")))
      .setAttribute("NORMAL", document.createAccessor().setType("VEC3").setBuffer(buffer).setArray(attribute(geometry, "normal")))
      .setAttribute("TEXCOORD_0", document.createAccessor().setType("VEC2").setBuffer(buffer).setArray(attribute(geometry, "uv")))
      .setIndices(document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(indices.array instanceof Uint16Array ? new Uint16Array(indices.array) : new Uint32Array(indices.array)));
    const material = document.createMaterial(name).setMetallicFactor(0);
    if (index <= 3) {
      const meniscus = index === 3;
      const [r = 0, g = 0, b = 0] = meniscus ? optical.fillAbsorptionPerMeter : optical.glassAbsorptionPerMeter;
      material.setDoubleSided(true).setRoughnessFactor(0.032)
        .setExtension("KHR_materials_ior", materialIor.createIOR().setIOR(meniscus ? optical.fillIor : optical.glassIor))
        .setExtension("KHR_materials_transmission", materialTransmission.createTransmission().setTransmissionFactor(1))
        .setExtension("KHR_materials_volume", materialVolume.createVolume().setThicknessFactor(meniscus ? 0.03 : 0.00154)
          .setAttenuationDistance(0.01).setAttenuationColor([Math.exp(-0.01 * r), Math.exp(-0.01 * g), Math.exp(-0.01 * b)]));
    } else if (index === 6) {
      material.setBaseColorTexture(paper).setAlphaMode("MASK").setAlphaCutoff(0.5).setRoughnessFactor(0.61);
    } else {
      material.setBaseColorFactor([0.013, 0.014, 0.015, 1]).setRoughnessFactor(index === 5 ? 0.51 : 0.38);
    }
    primitive.setMaterial(material);
    const mesh = document.createMesh(name).addPrimitive(primitive);
    scene.addChild(document.createNode(name).setMesh(mesh));
    triangles += indices.count / 3;
  }
  scene.setExtras({ optical, liquidY, input: "Four original Tongue product photos and the registered Idea label wrap" });
  return { document, scene, triangles };
}

await mkdir(cache, { recursive: true });
const [label, scan, ...cutouts] = await Promise.all([
  source(existing.label.name, existing.label.id, existing.label.digest),
  source(existing.scan.name, existing.scan.id, existing.scan.digest),
  ...references.map(ref => source("matrix-support-" + ref.view + "-cutout.png", ref.cutout)),
]);
const texture = deLight(label);
const model = makeAsset(texture.png);
const original = await io.readBinary(scan);
const scanScene = original.getRoot().listScenes()[0];
if (!scanScene) throw new Error("Idea geometry reference has no scene");
const exported = await io.writeBinary(model.document);
await Bun.write(new URL("matrix-support-optical.glb", cache), exported);
await Bun.write(new URL("matrix-support-optical-label.png", cache), texture.png);
const report = {
  idea: idea + "/ideas/daae6d39-3fe4-48d5-948f-5a07fc1696e7",
  sourceWrap: { id: existing.label.id, sha256: checksum(label) },
  referenceMesh: { id: existing.scan.id, sha256: checksum(scan), bounds: getBounds(scanScene) },
  photos: references.map((ref, i) => {
    const cutout = cutouts[i];
    if (!cutout) throw new Error("Missing photo " + ref.view);
    return { ...ref, ...measure(cutout) };
  }),
  prepared: { boundsMeters: getBounds(model.scene), triangles: model.triangles,
    labelResolution: texture.resolution, paperCoverage: texture.paperCoverage, sha256: checksum(exported), bytes: exported.length },
  optical: { ...optical, fillHeightMm: liquidY, wallMm: 1.54, bottomGlassMm: 2.7 },
};
await Bun.write(new URL("matrix-support-optical.json", cache), JSON.stringify(report, null, 2) + "\n");
console.log(JSON.stringify(report, null, 2));
