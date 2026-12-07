import {
  Box3, BufferAttribute, Color, Float32BufferAttribute, GLSL3, Mesh, MeshStandardMaterial,
  NoToneMapping, OrthographicCamera, PlaneGeometry, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderer,
} from "three";
import type { BufferGeometry, Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { FloatVertexAttributeTexture, MeshBVH, MeshBVHUniformStruct, SAH } from "three-mesh-bvh";
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, QUALITY_VERY_HIGH } from "mediabunny";
import { safeId } from "../src/assets.ts";
import { degrees, read } from "../src/motion.ts";
import { layersAt } from "../src/plan.ts";
import { finishes, optical } from "./geometry.ts";
import { opticalFragment } from "./optics.ts";
import { turntable } from "./turntable.tsx";

export type BottleJob = {
  readonly width: number; readonly height: number; readonly samples: number;
  readonly frame?: number; readonly range?: { readonly start: number; readonly frames: number };
  readonly result: string;
};
export type BottleMetrics = {
  readonly frames: number; readonly width: number; readonly height: number;
  readonly samples: number; readonly elapsedMs: number; readonly bytes: number; readonly renderer: string;
};

declare global {
  interface Window {
    bottleExperiment: (job: BottleJob) => Promise<BottleMetrics>;
  }
}

async function packModel(id: string, targetHeight: number) {
  const { scene } = await new GLTFLoader().loadAsync("/asset/" + safeId(id) + ".glb");
  scene.updateMatrixWorld(true);
  const box = new Box3().setFromObject(scene, true);
  const modelHeight = box.max.y - box.min.y;
  if (modelHeight <= 0) throw new Error("Bottle asset has empty bounds");
  const scale = targetHeight / modelHeight;
  const center = box.getCenter(new Vector3());
  const surfaces: BufferGeometry[] = [];
  let atlas: Texture | undefined;
  scene.traverse(item => {
    if (!(item instanceof Mesh) || !(item.material instanceof MeshStandardMaterial)) return;
    const index = finishes.indexOf(item.material.name);
    if (index < 0) throw new Error("Unexpected optical surface " + item.material.name);
    const geometry = item.geometry.clone();
    geometry.applyMatrix4(item.matrixWorld);
    geometry.translate(-center.x, -box.min.y, -center.z);
    geometry.scale(scale, scale, scale);
    const uv = geometry.getAttribute("uv");
    const data = new Float32Array(uv.count * 3);
    for (let i = 0; i < uv.count; i++) {
      data[i * 3] = uv.getX(i);
      data[i * 3 + 1] = uv.getY(i);
      data[i * 3 + 2] = index;
    }
    geometry.setAttribute("optical", new Float32BufferAttribute(data, 3));
    geometry.deleteAttribute("uv");
    surfaces.push(geometry);
    if (index === 6 && item.material.map) atlas = item.material.map;
  });
  if (!atlas || surfaces.length !== finishes.length) throw new Error("Missing bottle surfaces or photo label");
  const geometry = mergeGeometries(surfaces);
  if (!geometry) throw new Error("Unable to combine optical surfaces for ray tracing");
  const acceleration = new MeshBVHUniformStruct();
  acceleration.updateFrom(new MeshBVH(geometry, { strategy: SAH }));
  const atlasGeometry = new FloatVertexAttributeTexture();
  const normalTex = new FloatVertexAttributeTexture();
  const points = geometry.getAttribute("optical");
  const normals = geometry.getAttribute("normal");
  if (!(points instanceof BufferAttribute) || !(normals instanceof BufferAttribute)) {
    throw new Error("Ray tracing requires packed vertex attributes");
  }
  atlasGeometry.updateFrom(points);
  normalTex.updateFrom(normals);
  for (const surface of surfaces) surface.dispose();
  return { acceleration, atlas, atlasGeometry, normalTex, scale };
}

function savePng(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error("PNG encoding failed")), "image/png");
  });
}

class OpticalRenderer {
  private readonly gl = new WebGLRenderer({ preserveDrawingBuffer: true, antialias: false, alpha: false, powerPreference: "high-performance" });
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly scene = new Scene();
  private readonly quad = new PlaneGeometry(2, 2);
  readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly up = new Vector3(0, 1, 0);
  private readonly material: ShaderMaterial;
  private readonly uniforms;

  constructor(private readonly packed: Awaited<ReturnType<typeof packModel>>, width: number, height: number, samples: number) {
    const look = turntable.shots[0]?.look.props;
    if (!look) throw new Error("Optical studio look is missing");
    this.uniforms = {
      bottle: { value: packed.acceleration }, label: { value: packed.atlas },
      attributes: { value: packed.atlasGeometry }, normals: { value: packed.normalTex },
      resolution: { value: new Vector2(width, height) },
      eye: { value: new Vector3() }, direction: { value: new Vector3() }, rightAxis: { value: new Vector3() },
      frontAxis: { value: new Vector3() }, upAxis: { value: new Vector3() },
      glassAbsorption: { value: new Vector3(...optical.glassAbsorptionPerMeter).divideScalar(packed.scale) },
      liquidAbsorption: { value: new Vector3(...optical.fillAbsorptionPerMeter).divideScalar(packed.scale) },
      glassIor: { value: optical.glassIor }, liquidIor: { value: optical.fillIor },
      backdrop: { value: new Color(look.backdrop) }, horizon: { value: new Color(look.horizon ?? look.backdrop) },
      floorTint: { value: new Color(look.floor) }, fovFactor: { value: 1 }, phase: { value: 0 },
      textureGrain: { value: look.grain ?? 0 }, floorReflectance: { value: look.reflection ?? 0.04 },
      exposure: { value: look.exposure ?? 1 }, samples: { value: samples },
    };
    this.material = new ShaderMaterial({
      glslVersion: GLSL3, uniforms: this.uniforms, depthTest: false, depthWrite: false,
      vertexShader: "void main(){ gl_Position = vec4(position.xy, 0.0, 1.0); }",
      fragmentShader: opticalFragment,
    });
    const mesh = new Mesh(this.quad, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
    this.gl.setSize(width, height, false);
    this.gl.toneMapping = NoToneMapping;
    this.gl.debug.onShaderError = (gl, program, vertex, fragment) => {
      throw new Error([gl.getProgramInfoLog(program), gl.getShaderInfoLog(vertex), gl.getShaderInfoLog(fragment)].join("\n"));
    };
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    this.ctx = ctx;
    document.body.replaceChildren(this.canvas);
  }

  draw(frame: number) {
    if (this.gl.getContext().isContextLost()) throw new Error("The optical WebGL context was lost");
    const layer = layersAt(turntable, frame)[0];
    if (!layer) throw new Error("No camera at frame " + frame);
    const camera = layer.shot.camera.props;
    const uniforms = this.uniforms;
    const eye = uniforms.eye.value.set(...read(camera.at, layer));
    uniforms.direction.value.set(...read(camera.target, layer)).sub(eye).normalize();
    uniforms.rightAxis.value.crossVectors(uniforms.direction.value, this.up).normalize();
    uniforms.upAxis.value.crossVectors(uniforms.rightAxis.value, uniforms.direction.value).normalize();
    uniforms.frontAxis.value.set(eye.x, 0, eye.z).normalize();
    uniforms.fovFactor.value = Math.tan(degrees(read(camera.fov ?? 35, layer)) / 2);
    uniforms.phase.value = layer.sec * Math.PI / 5;
    this.gl.render(this.scene, this.camera);
    this.ctx.drawImage(this.gl.domElement, 0, 0);
  }

  rendererName(): string {
    const gl = this.gl.getContext();
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    const name: unknown = extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : null;
    return typeof name === "string" ? name : "WebGL 2";
  }

  dispose() {
    this.material.dispose();
    this.quad.dispose();
    this.packed.atlas.dispose();
    this.packed.atlasGeometry.dispose();
    this.packed.normalTex.dispose();
    this.packed.acceleration.dispose();
    this.gl.dispose();
    this.gl.forceContextLoss();
  }
}

let engine: OpticalRenderer | undefined;
let settings: string | undefined;

window.bottleExperiment = async (job: BottleJob) => {
  const start = performance.now();
  const asset = turntable.shots[0]?.objects.find(node => node.kind === "model");
  if (!asset) throw new Error("Optical turntable requires a model");
  const key = JSON.stringify([job.width, job.height, job.samples]);
  if (settings !== key) {
    engine?.dispose();
    engine = new OpticalRenderer(await packModel(asset.props.asset.id, asset.props.size), job.width, job.height, job.samples);
    settings = key;
  }
  if (!engine) throw new Error("Renderer is missing");
  let blob: Blob;
  const range = job.range ?? { start: 0, frames: turntable.frames };
  if (job.frame !== undefined) {
    engine.draw(job.frame);
    blob = await savePng(engine.canvas);
  } else {
    const target = new BufferTarget();
    const output = new Output({ target, format: new Mp4OutputFormat({ fastStart: "in-memory" }) });
    const source = new CanvasSource(engine.canvas, {
      codec: "avc", quality: QUALITY_VERY_HIGH, keyFrameInterval: 1, hardwareAcceleration: "prefer-software",
    });
    output.addVideoTrack(source, { frameRate: turntable.fps });
    await output.start();
    try {
      for (let local = 0; local < range.frames; local++) {
        engine.draw(range.start + local);
        await source.add(local / turntable.fps, 1 / turntable.fps);
      }
      source.close();
      await output.finalize();
      if (!target.buffer) throw new Error("MP4 encoder returned no data");
      blob = new Blob([target.buffer], { type: "video/mp4" });
    } catch (error) {
      await output.cancel();
      throw error;
    }
  }
  const status = await fetch(job.result, { method: "POST", body: blob });
  if (!status.ok) throw new Error("Could not save output: " + status.statusText);
  return {
    width: job.width, height: job.height, frames: job.frame === undefined ? range.frames : 1,
    elapsedMs: Math.round(performance.now() - start), renderer: engine.rendererName(), bytes: blob.size, samples: job.samples,
  };
};
