import { createHash } from "node:crypto";
import { mkdir, rename, unlink } from "node:fs/promises";
import { basename } from "node:path";
import { Document, getBounds, NodeIO } from "@gltf-transform/core";
import type { Material, Node } from "@gltf-transform/core";
import { KHRMaterialsClearcoat } from "@gltf-transform/extensions";
import { decode, encode } from "jpeg-js";
import { FloatType, Mesh, Object3D, Quaternion, Vector3 } from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import type { BufferGeometry } from "three";
import { cabinet, doorClearsSide, doorTransform, linkYaw } from "./dimensions.ts";
import type { Side } from "./dimensions.ts";
import { maps, rooms } from "./materials.ts";
import { buildCabinet, finishes } from "./model.ts";
import { smoother } from "../src/motion.ts";

const cache = new URL("../assets/cache/pantry/", import.meta.url);
const output = new URL("../out/pantry/", import.meta.url);
const digest = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");
await mkdir(cache, { recursive: true });
await mkdir(output, { recursive: true });

async function write(path: URL, data: Uint8Array | string) {
  const temporary = new URL(path.href + "." + crypto.randomUUID() + ".tmp");
  try {
    await Bun.write(temporary, data);
    await rename(temporary, path);
  } finally {
    await unlink(temporary).catch(() => undefined);
  }
}

async function download(name: string, url: string) {
  const destination = new URL(name, cache);
  const local = Bun.file(destination);
  if (!(await local.exists())) {
    const result = await fetch(url, { signal: AbortSignal.timeout(85_000) });
    if (!result.ok) throw new Error("Download returned " + result.status + " for " + name);
    await write(destination, new Uint8Array(await result.arrayBuffer()));
  }
  const bytes = await Bun.file(destination).bytes();
  if (name.endsWith(".jpg") ? bytes[0] !== 255 || bytes[1] !== 216 : new TextDecoder().decode(bytes.subarray(0, 10)) !== "#?RADIANCE") {
    throw new Error("Unexpected texture encoding for " + name);
  }
  return { name, source: url, bytes: bytes.byteLength, sha256: digest(bytes) };
}

function balance(bytes: Uint8Array, target: readonly [number, number, number], contrast: number) {
  const image = decode(bytes, { useTArray: true });
  let pixels = 0;
  const mean = [0, 0, 0];
  for (let i = 0; i < image.data.length; i += 64) {
    for (let c = 0; c < 3; c++) mean[c] = (mean[c] ?? 0) + (image.data[i + c] ?? 0);
    pixels++;
  }
  for (let i = 0; i < image.data.length; i += 4) {
    for (const [c, value] of target.entries()) {
      const adjusted = ((image.data[i + c] ?? 0) - (mean[c] ?? 0) / pixels) * contrast + value;
      image.data[i + c] = Math.round(Math.min(255, Math.max(0, adjusted)));
    }
  }
  return encode(image, 96).data;
}

const grade = {
  face: [183, 159, 129], frame: [177, 152, 121], maple: [204, 183, 151],
  marble: [181, 171, 155], wall: [213, 205, 190], stone: [179, 169, 152],
} satisfies Record<keyof typeof maps, readonly [number, number, number]>;

async function bake(key: keyof typeof maps) {
  const material = maps[key];
  return Promise.all((["color", "normal", "roughness"] satisfies readonly string[]).map(async (channel, index) => {
    const urls = [material.diffuse, material.normal, material.roughness];
    const url = urls[index];
    if (!url) throw new Error("No texture URL");
    const source = await download("source-" + basename(url), url);
    const bytes = await Bun.file(new URL(source.name, cache)).bytes();
    const corrected = channel === "color"
      ? balance(bytes, grade[key], key === "marble" ? 0.67 : key === "wall" || key === "stone" ? 0.18 : key === "maple" ? 0.78 : 0.8)
      : bytes;
    const name = key + "-" + channel + ".jpg";
    await write(new URL(name, cache), corrected);
    return { ...source, prepared: name, preparedSha256: digest(corrected) };
  }));
}

const sources = (await Promise.all([
  ...(["face", "frame", "maple", "wall", "stone", "marble"] satisfies ReadonlyArray<keyof typeof maps>).map(bake),
  ...Object.entries(rooms).map(([key, url]) => download(key + ".hdr", url)),
])).flat();

// A defocused view from the interior lens, sampled from a photographed exterior panorama.
const exterior = new HDRLoader().setDataType(FloatType).parse(await Bun.file(new URL("exterior.hdr", cache)).arrayBuffer());
if (!(exterior.data instanceof Float32Array) || !exterior.width || !exterior.height) throw new Error("Missing exterior radiance data");
const garden = { width: 132, height: 96, data: Buffer.alloc(132 * 96 * 4) };
for (let y = 0; y < garden.height; y++) for (let x = 0; x < garden.width; x++) {
  const u = Math.floor((0.31 + x / garden.width * 0.29) * exterior.width);
  const v = Math.floor((0.32 + y / garden.height * 0.23) * exterior.height);
  for (let channel = 0; channel < 3; channel++) {
    let radiance = 0;
    for (let j = -4; j <= 4; j++) for (let i = -4; i <= 4; i++) {
      radiance += exterior.data[4 * ((v + 2*j) * exterior.width + u + 2*i) + channel] ?? 0;
    }
    const light = radiance * 3.2 / 81;
    garden.data[4*(y*garden.width+x)+channel] = Math.round(255 * (light / (light + 0.65)) ** (1/2.2));
  }
  garden.data[4*(y*garden.width+x)+3] = 255;
}
await write(new URL("garden.jpg", cache), encode(garden, 96).data);

const document = new Document();
const clearcoat = document.createExtension(KHRMaterialsClearcoat);
const buffer = document.createBuffer();
const materials = new Map<string, Material>();
for (const [id, finish] of Object.entries(finishes)) {
  materials.set(id, document.createMaterial(id)
    .setBaseColorFactor([finish.color.r, finish.color.g, finish.color.b, 1])
    .setMetallicFactor(finish.metalness).setRoughnessFactor(finish.roughness));
}
for (const [map, names] of [["face", ["oak-face"]], ["frame", ["oak-frame", "oak-interior"]], ["maple", ["maple", "maple-end"]]] satisfies ReadonlyArray<readonly [string, string[]]>) {
  const image = async (kind: string) => document.createTexture(map + "-" + kind)
    .setMimeType("image/jpeg").setImage(await Bun.file(new URL(map + "-" + kind + ".jpg", cache)).bytes());
  const [color, normal, roughness] = await Promise.all([image("color"), image("normal"), image("roughness")]);
  for (const name of names) {
    const material = materials.get(name);
    if (!material) throw new Error("Missing finish " + name);
    material.setBaseColorTexture(color).setNormalTexture(normal).setMetallicRoughnessTexture(roughness)
      .setNormalScale(name === "maple-end" ? 0.42 : 0.57);
    material.setExtension("KHR_materials_clearcoat", clearcoat.createClearcoat().setClearcoatFactor(0.09).setClearcoatRoughnessFactor(0.44));
  }
}

function attr(geometry: BufferGeometry, key: string, type: "VEC2" | "VEC3") {
  const source = geometry.getAttribute(key);
  if (!(source.array instanceof Float32Array)) throw new Error("Expected float geometry for " + key);
  return document.createAccessor().setType(type).setBuffer(buffer).setArray(new Float32Array(source.array));
}

const parts = new Map<string, Node>();
let meshCount = 0;
let triangleCount = 0;

function add(object: Object3D): Node {
  const node = document.createNode(object.name)
    .setTranslation([object.position.x, object.position.y, object.position.z])
    .setRotation([object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w]);
  if (object instanceof Mesh && !Array.isArray(object.material)) {
    const material = materials.get(object.material.name);
    if (!material) throw new Error("Unknown mesh finish " + object.material.name);
    const geometry = object.geometry;
    const mesh = document.createMesh(object.name);
    const primitive = document.createPrimitive()
      .setAttribute("POSITION", attr(geometry, "position", "VEC3"))
      .setAttribute("NORMAL", attr(geometry, "normal", "VEC3"))
      .setAttribute("TEXCOORD_0", attr(geometry, "uv", "VEC2"))
      .setMaterial(material);
    const indices = geometry.getIndex();
    if (indices?.array instanceof Uint16Array) {
      primitive.setIndices(document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint16Array(indices.array)));
    } else if (indices?.array instanceof Uint32Array) {
      primitive.setIndices(document.createAccessor().setType("SCALAR").setBuffer(buffer).setArray(new Uint32Array(indices.array)));
    }
    triangleCount += (indices?.count ?? geometry.getAttribute("position").count) / 3;
    meshCount++;
    node.setMesh(mesh.addPrimitive(primitive));
  }
  if (!parts.has(object.name)) parts.set(object.name, node);
  for (const child of object.children) node.addChild(add(child));
  return node;
}

const scene = document.createScene("White Oak Pantry");
scene.addChild(add(buildCabinet()));
const axis = new Vector3(0, 1, 0);
const q = new Quaternion();
const frames = 121;
const times = document.createAccessor().setType("SCALAR").setBuffer(buffer)
  .setArray(Float32Array.from({ length: frames }, (_, i) => i / 30));

function channel(animation: ReturnType<Document["createAnimation"]>, name: string, property: "translation" | "rotation", data: Float32Array<ArrayBuffer>) {
  const node = parts.get(name);
  if (!node) throw new Error("No articulated node named " + name);
  const output = document.createAccessor().setBuffer(buffer).setType(property === "rotation" ? "VEC4" : "VEC3").setArray(data);
  const sampler = document.createAnimationSampler().setInput(times).setOutput(output).setInterpolation("LINEAR");
  animation.addSampler(sampler).addChannel(document.createAnimationChannel().setSampler(sampler).setTargetNode(node).setTargetPath(property));
}

function angleAt(index: number) {
  const t = index / (frames - 1);
  return 105 * smoother(Math.min(t * 2, (1 - t) * 2));
}

function turn(angle: number) {
  q.setFromAxisAngle(axis, angle * Math.PI / 180);
  return [q.x, q.y, q.z, q.w];
}

const doors = document.createAnimation("Concealed hinge sweep");
for (const side of ["left", "right"] satisfies Side[]) {
  const name = side === "left" ? "Left" : "Right";
  const node = parts.get(name + " door");
  if (!node) throw new Error("Door missing from export");
  const [x, y, z] = node.getTranslation();
  const offsets: number[] = [];
  const turns: number[] = [];
  const arms: [number[], number[]] = [[], []];
  for (let index = 0; index < frames; index++) {
    const angle = angleAt(index);
    const pose = doorTransform(side, angle);
    offsets.push(x + pose.position[0], y, z + pose.position[2]);
    turns.push(...turn(pose.yaw));
    arms[0].push(...turn(linkYaw(side, 0, angle)));
    arms[1].push(...turn(linkYaw(side, 1, angle)));
  }
  channel(doors, name + " door", "translation", Float32Array.from(offsets));
  channel(doors, name + " door", "rotation", Float32Array.from(turns));
  channel(doors, name + " hinge link 1", "rotation", Float32Array.from(arms[0]));
  channel(doors, name + " hinge link 2", "rotation", Float32Array.from(arms[1]));
}
const runner = document.createAnimation("Undermount extension");
for (const name of ["Upper drawer", "Lower drawer"]) {
  const moving: number[] = [];
  const intermediate: number[] = [];
  for (let index = 0; index < frames; index++) {
    const travel = cabinet.drawerTravel * angleAt(index) / 105;
    moving.push(0, 0, travel);
    intermediate.push(0, 0, travel / 2);
  }
  channel(runner, name, "translation", Float32Array.from(moving));
  channel(runner, name.replace("drawer", "intermediate runner"), "translation", Float32Array.from(intermediate));
}

const collisions = Array.from({ length: 211 }, (_, i) => i / 2).filter(angle => !doorClearsSide(angle));
if (collisions.length) throw new Error("Door sweep intersects cabinet at " + collisions.join(", "));

const glb = await new NodeIO().registerExtensions([KHRMaterialsClearcoat]).writeBinary(document);
await write(new URL("white-oak-pantry.glb", output), glb);
const report = {
  cabinet, boundsMeters: getBounds(scene), meshes: meshCount, triangles: triangleCount, sha256: digest(glb),
  sweep: { checks: 211, collisions },
  drawers: { insideWidth: cabinet.opening - 0.042, outsideWidth: cabinet.drawerWidth, travel: cabinet.drawerTravel },
  maps: sources,
};
await write(new URL("white-oak-pantry-model.json", output), JSON.stringify(report, null, 2) + "\n");
console.log("Prepared " + meshCount + " modeled pieces and " + sources.length + " PBR maps");
