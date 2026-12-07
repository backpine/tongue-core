import {
  ACESFilmicToneMapping, MeshPhysicalMaterial, HalfFloatType, Mesh, MeshStandardMaterial, Object3D, PCFShadowMap, PerspectiveCamera,
  Scene, Vector2, WebGLRenderer, WebGLRenderTarget, PropertyBinding,
} from "three";
import { EffectComposer } from "three/addons/postprocessing/EffectComposer.js";
import { GTAOPass } from "three/addons/postprocessing/GTAOPass.js";
import { RenderPass } from "three/addons/postprocessing/RenderPass.js";
import { OutputPass } from "three/addons/postprocessing/OutputPass.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_VERY_HIGH } from "mediabunny";
import { children, layersAt } from "../src/plan.ts";
import type { PlannedShot } from "../src/plan.ts";
import { degrees, read } from "../src/motion.ts";
import type { Beat, Vec3 } from "../src/motion.ts";
import type { PartNode } from "../src/markup.ts";
import { CabinetTracer } from "./tracing.ts";
import { continuousFilm, pantryFilm as studioFilm } from "./film.tsx";
import { prepareRoom } from "./room.ts";

export type Job = {
  readonly width: number; readonly height: number;
  readonly appearance: "clay" | "finished" | "maps" | "traced"; readonly samples: number;
  readonly frame?: number; readonly range?: { readonly start: number; readonly frames: number };
  readonly result: string;
};
declare global {
  interface Window {
    pantryExperiment: (job: Job) => Promise<{ readonly bytes: number; readonly milliseconds: number; readonly backend: string }>;
  }
}

type Update = (beat: Beat) => void;
const zero: Vec3 = [0, 0, 0];

function pose(part: PartNode, subject: Object3D): Update[] {
  return part.props.names.map(name => {
    const object = subject.getObjectByName(name) ?? subject.getObjectByName(PropertyBinding.sanitizeNodeName(name));
    if (!object) throw new Error("The cabinet has no part " + name);
    const origin = object.position.clone();
    const base = object.rotation.clone();
    return (beat: Beat) => {
      const [x, y, z] = read(part.props.position ?? zero, beat);
      const [rx, ry, rz] = read(part.props.rotation ?? zero, beat);
      object.position.set(origin.x + x, origin.y + y, origin.z + z);
      object.rotation.set(base.x + degrees(rx), base.y + degrees(ry), base.z + degrees(rz));
    };
  });
}

class Stage {
  readonly world = new Scene();
  readonly camera: PerspectiveCamera;
  readonly updates: Update[] = [];

  constructor(private readonly shot: PlannedShot, size: Vector2) {
    this.camera = new PerspectiveCamera(37, size.x / size.y, 0.03, 26);
  }

  async load(appearance: Job["appearance"]) {
    const model = this.shot.objects.find(item => item.kind === "model");
    if (!model) throw new Error("The pantry shot has no cabinet");
    const [{ scene }] = await Promise.all([
      new GLTFLoader().loadAsync("/model/" + model.props.asset.id + ".glb"),
      prepareRoom(this.world, this.shot, appearance === "clay", appearance === "traced"),
    ]);
    if (appearance === "traced") {
      let whiteOak: MeshStandardMaterial | undefined;
      scene.traverse(node => {
        if (node instanceof Mesh && node.material instanceof MeshStandardMaterial && node.material.name === "oak-frame") whiteOak = node.material;
      });
      scene.traverse(node => {
        if (!whiteOak || !(node instanceof Mesh) || !(node.material instanceof MeshStandardMaterial) || node.material.name !== "oak-face") return;
        const uv = node.geometry.getAttribute("uv");
        for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getY(i), uv.getX(i));
        uv.needsUpdate = true;
        node.material.map = whiteOak.map;
        node.material.normalMap = whiteOak.normalMap;
        node.material.roughnessMap = whiteOak.roughnessMap;
      });
    }
    scene.traverse(node => {
      if (!(node instanceof Mesh)) return;
      node.castShadow = true;
      node.receiveShadow = true;
      if (appearance === "clay") {
        const hardware = node.material instanceof MeshStandardMaterial && ["chrome", "runner", "gasket"].includes(node.material.name);
        node.material = hardware ? rawMetal : clay;
      } else if (node.material instanceof MeshStandardMaterial) {
        if (appearance === "traced" && node.material instanceof MeshPhysicalMaterial && (node.material.name.startsWith("oak") || node.material.name.startsWith("maple"))) {
          node.material.roughness = 0.93;
          node.material.clearcoat = 0.055;
          node.material.clearcoatRoughness = 0.52;
          node.material.normalScale.setScalar(0.34);
        }
        for (const map of [node.material.map, node.material.normalMap, node.material.roughnessMap]) {
          if (map) map.anisotropy = 8;
        }
      }
    });
    for (const element of children(model.props.children)) {
      if (element.kind === "part") this.updates.push(...pose(element, scene));
    }
    this.world.add(scene);
  }

  update(beat: Beat) {
    for (const update of this.updates) update(beat);
    const camera = this.shot.camera.props;
    this.camera.position.set(...read(camera.at, beat));
    this.camera.lookAt(...read(camera.target, beat));
    this.camera.fov = read(camera.fov ?? 37, beat);
    this.camera.updateProjectionMatrix();
    this.camera.updateMatrixWorld();
  }
}

const clay = new MeshStandardMaterial({ color: "#c6c9cc", roughness: 0.84 });
const rawMetal = new MeshStandardMaterial({ color: "#9ea4aa", metalness: 0.18, roughness: 0.56 });

class Raster {
  private readonly compositor: EffectComposer;
  private readonly ao: GTAOPass;
  constructor(renderer: WebGLRenderer, stage: Stage, size: Vector2, raw: boolean) {
    const target = new WebGLRenderTarget(size.x, size.y, { type: HalfFloatType, samples: 4 });
    this.compositor = new EffectComposer(renderer, target);
    this.compositor.addPass(new RenderPass(stage.world, stage.camera));
    this.ao = new GTAOPass(stage.world, stage.camera, size.x, size.y);
    this.ao.blendIntensity = raw ? 0.58 : 0.79;
    this.ao.updateGtaoMaterial({ radius: 0.10, distanceExponent: 1.4, thickness: 0.022, distanceFallOff: 0.85, scale: 1.5, samples: 12 });
    this.ao.updatePdMaterial({ radius: 4, rings: 2, samples: 12, normalPhi: 3.5, depthPhi: 5.6 });
    this.compositor.addPass(this.ao);
    this.compositor.addPass(new OutputPass());
  }
  draw() { this.compositor.render(); }
  dispose() {
    this.ao.dispose();
    this.compositor.dispose();
  }
}

function context(canvas: HTMLCanvasElement) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D is unavailable");
  return ctx;
}

function png(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png");
  });
}

async function materialPlate() {
  const canvas = document.createElement("canvas");
  canvas.width = 1560;
  canvas.height = 1120;
  const ctx = context(canvas);
  ctx.fillStyle = "#eeeae3";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const columns = ["Base color", "Normal", "Roughness"];
  const finishes = [
    { id: "face", title: "Oak center panels" },
    { id: "frame", title: "White oak rails and stiles" },
    { id: "maple", title: "Maple drawer boxes" },
  ];
  ctx.fillStyle = "#27241e";
  ctx.font = "600 30px sans-serif";
  for (const [index, label] of columns.entries()) ctx.fillText(label, 40 + index * 505, 51);
  for (const [row, finish] of finishes.entries()) {
    const top = 88 + row * 341;
    ctx.font = "500 23px sans-serif";
    ctx.fillText(finish.title, 40, top + 6);
    for (const [index, kind] of ["color", "normal", "roughness"].entries()) {
      const response = await fetch("/maps/" + finish.id + "-" + kind + ".jpg");
      if (!response.ok) throw new Error("Missing material swatch");
      const bitmap = await createImageBitmap(await response.blob());
      const x = 40 + index * 505;
      ctx.drawImage(bitmap, bitmap.width * 0.22, bitmap.height * 0.12, bitmap.width * 0.55, bitmap.height * 0.64,
        x, top + 28, 464, 274);
      bitmap.close();
    }
  }
  return png(canvas);
}

async function deliver(job: Job, blob: Blob) {
  const result = await fetch(job.result, { method: "POST", body: blob });
  if (!result.ok) throw new Error("Could not write the cabinet artifact");
}

window.pantryExperiment = async (job: Job) => {
  const pantryFilm = job.appearance === "traced" ? continuousFilm : studioFilm;
  const started = performance.now();
  if (job.appearance === "maps") {
    const blob = await materialPlate();
    await deliver(job, blob);
    return { bytes: blob.size, milliseconds: Math.round(performance.now() - started), backend: "Canvas material proof" };
  }
  const gl = new WebGLRenderer({ preserveDrawingBuffer: true, alpha: false, antialias: false, powerPreference: "high-performance" });
  gl.toneMapping = ACESFilmicToneMapping;
  gl.shadowMap.enabled = job.appearance !== "traced";
  gl.shadowMap.type = PCFShadowMap;
  gl.debug.onShaderError = (context, program, vertex, fragment) => {
    throw new Error([context.getProgramInfoLog(program), context.getShaderInfoLog(vertex), context.getShaderInfoLog(fragment)].join("\n"));
  };
  const size = new Vector2(job.width, job.height);
  gl.setSize(job.width, job.height, false);
  const canvas = document.createElement("canvas");
  canvas.width = job.width;
  canvas.height = job.height;
  document.body.replaceChildren(canvas);
  const ctx = context(canvas);
  const tracer = job.appearance === "traced" ? new CabinetTracer(gl) : undefined;
  let stage: Stage | undefined;
  let previous: string | undefined;
  let raster: Raster | undefined;

  async function draw(frame: number) {
    if (gl.getContext().isContextLost()) throw new Error("The cabinet's WebGL context was lost");
    const layer = layersAt(pantryFilm, frame)[0];
    if (!layer) throw new Error("No shot at frame " + frame);
    if (!stage || previous !== layer.shot.id) {
      raster?.dispose();
      stage = new Stage(layer.shot, size);
      await stage.load(job.appearance);
      gl.toneMappingExposure = layer.shot.look.props.exposure ?? 1;
      raster = tracer ? undefined : new Raster(gl, stage, size, job.appearance === "clay");
      previous = layer.shot.id;
    }
    stage.update(layer);
    if (tracer) {
      const current = stage;
      await tracer.draw(current.world, current.camera, frame, pantryFilm.frames - 1, job.samples, index => {
        const pose = layersAt(pantryFilm, index)[0];
        if (!pose) throw new Error("Unknown camera pose");
        current.update(pose);
      });
    }
    else raster?.draw();
    ctx.drawImage(gl.domElement, 0, 0);
  }

  try {
    let blob: Blob;
    if (job.frame !== undefined) {
      await draw(job.frame);
      blob = await png(canvas);
    } else {
      const range = job.range ?? { start: 0, frames: pantryFilm.frames };
      const target = new BufferTarget();
      const output = new Output({ target, format: new Mp4OutputFormat({ fastStart: "in-memory" }) });
      const source = new CanvasSource(canvas, {
        codec: "avc", quality: QUALITY_VERY_HIGH, keyFrameInterval: 1, hardwareAcceleration: "prefer-software",
      });
      output.addVideoTrack(source, { frameRate: pantryFilm.fps });
      await output.start();
      try {
        for (let i = 0; i < range.frames; i++) {
          await draw(range.start + i);
          await source.add(i / pantryFilm.fps, 1 / pantryFilm.fps);
          if (tracer && (i + 1) % 30 === 0) console.info("Rendered frame " + (range.start + i + 1) + " of " + pantryFilm.frames);
        }
        source.close();
        await output.finalize();
        if (!target.buffer) throw new Error("Video encoder returned no data");
        blob = new Blob([target.buffer], { type: "video/mp4" });
      } catch (error) {
        await output.cancel();
        throw error;
      }
    }
    await deliver(job, blob);
    const extension = gl.getContext().getExtension("WEBGL_debug_renderer_info");
    const name: unknown = extension ? gl.getContext().getParameter(extension.UNMASKED_RENDERER_WEBGL) : null;
    return { bytes: blob.size, milliseconds: Math.round(performance.now() - started), backend: typeof name === "string" ? name : "WebGL 2" };
  } finally {
    raster?.dispose();
    tracer?.dispose();
    gl.dispose();
    gl.forceContextLoss();
  }
};
