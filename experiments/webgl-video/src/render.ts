import {
  AdditiveBlending, HalfFloatType, Mesh, NoBlending, NoToneMapping, OrthographicCamera,
  PCFShadowMap, PlaneGeometry, Scene, ShaderMaterial, Vector2, WebGLRenderer, WebGLRenderTarget,
} from "three";
import type { Texture } from "three";
import { clamp, read } from "./motion.ts";
import type { Beat } from "./motion.ts";
import type { TextNode } from "./markup.ts";
import { layersAt } from "./plan.ts";
import type { Plan, PlannedShot } from "./plan.ts";
import { Stage, StageAssets } from "./stage.ts";

const vertex = `
  varying vec2 uv0;
  void main() {
    uv0 = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }`;

const accumulate = `
  varying vec2 uv0;
  uniform sampler2D picture;
  uniform float weight;
  void main() { gl_FragColor = vec4(texture2D(picture, uv0).rgb * weight, 1.0); }`;

const grade = `
  varying vec2 uv0;
  uniform sampler2D picture;
  uniform vec2 size;
  uniform float exposure, bloom, vignette, grain, frame;
  vec3 highlights(vec2 uv) {
    return max(vec3(0.0), texture2D(picture, uv).rgb * exposure - 0.80);
  }
  vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
  }
  void main() {
    vec3 color = texture2D(picture, uv0).rgb * exposure;
    if (bloom > 0.0) {
      vec2 d = vec2(min(size.x, size.y)) * 0.009 / size;
      vec3 halo = vec3(0.0);
      for (int i = 0; i < 8; i++) {
        float theta = float(i) * 0.78539816;
        vec2 offset = vec2(cos(theta), sin(theta)) * d;
        halo += highlights(uv0 + offset) * 0.65 + highlights(uv0 + offset * 2.7) * 0.35;
      }
      color += halo * (bloom / 8.0);
    }
    vec2 p = (uv0 - 0.5) * vec2(1.0, 0.88);
    color *= 1.0 - vignette * smoothstep(0.10, 0.49, dot(p, p));
    color = aces(color);
    color = mix(12.92 * color, 1.055 * pow(color, vec3(1.0 / 2.4)) - 0.055,
      step(vec3(0.0031308), color));
    float noise = fract(sin(dot(gl_FragCoord.xy + frame, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
    gl_FragColor = vec4(clamp(color + grain * noise, 0.0, 1.0), 1.0);
  }`;

function halton(index: number, base: number): number {
  let denominator = 1;
  let result = 0;
  for (let digit = index; digit > 0; digit = Math.floor(digit / base)) {
    denominator *= base;
    result += (digit % base) / denominator;
  }
  return result;
}

export async function loadFonts(): Promise<void> {
  const fonts = [
    new FontFace("FilmSerif", "url('/fonts/serif.ttf')"),
    new FontFace("FilmMono", "url('/fonts/mono.ttf')"),
    new FontFace("FilmSans", "url('/fonts/sans.ttf')"),
  ];
  await Promise.all(fonts.map(async font => { document.fonts.add(await font.load()); }));
}

function drawText(ctx: CanvasRenderingContext2D, nodes: readonly TextNode[], beat: Beat, width: number, height: number) {
  const unit = Math.min(width, height);
  for (const { props } of nodes) {
    const opacity = clamp(read(props.opacity ?? 1, beat));
    if (opacity === 0) continue;
    const x = props.x * width;
    const y = props.y * height + (1 - opacity) * unit * 0.012;
    const size = unit * props.size;
    const align = props.align ?? "left";
    const family = props.font === "serif" ? "FilmSerif" : props.font === "mono" ? "FilmMono" : "FilmSans";
    const lines = props.title.split("\n");
    ctx.save();
    ctx.globalAlpha *= opacity;
    ctx.textAlign = align;
    ctx.textBaseline = "top";
    ctx.fillStyle = props.color;
    ctx.shadowColor = "rgba(0,0,0,0.11)";
    ctx.shadowBlur = size * 0.12;
    ctx.font = size + "px " + family;
    for (const [row, line] of lines.entries()) ctx.fillText(line, x, y + row * size * 0.95, width * 0.88);
    if (props.detail) {
      ctx.shadowBlur = 0;
      ctx.fillStyle = props.accent ?? props.color;
      ctx.font = Math.max(8, unit * 0.022) + "px FilmMono";
      for (const [row, line] of props.detail.split("\n").entries()) {
        ctx.fillText(line, x, y + lines.length * size * 0.95 + unit * (0.04 + 0.032 * row), width * 0.88);
      }
    }
    ctx.restore();
  }
}

export class Renderer {
  readonly canvas = document.createElement("canvas");
  private readonly ctx: CanvasRenderingContext2D;
  private readonly renderer = new WebGLRenderer({ alpha: false, antialias: false, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  private readonly stages = new Map<string, Stage>();
  private readonly assets = new StageAssets();
  private readonly camera = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly passes = new Scene();
  private readonly quad = new Mesh(new PlaneGeometry(2, 2));
  private readonly raw = new WebGLRenderTarget(1, 1, { type: HalfFloatType });
  private readonly sum = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, stencilBuffer: false });
  private readonly accumUniforms = { picture: { value: this.raw.texture }, weight: { value: 1 } };
  private readonly gradeUniforms = {
    picture: { value: this.raw.texture }, size: { value: new Vector2() },
    exposure: { value: 1 }, bloom: { value: 0 }, vignette: { value: 0 }, grain: { value: 0 }, frame: { value: 0 },
  };
  private readonly blend = new ShaderMaterial({
    uniforms: this.accumUniforms, vertexShader: vertex, fragmentShader: accumulate,
    depthTest: false, depthWrite: false, blending: AdditiveBlending, transparent: true,
  });
  private readonly finishing = new ShaderMaterial({
    uniforms: this.gradeUniforms, vertexShader: vertex, fragmentShader: grade,
    depthTest: false, depthWrite: false, blending: NoBlending,
  });

  constructor(readonly width: number, readonly height: number) {
    this.canvas.width = width;
    this.canvas.height = height;
    const ctx = this.canvas.getContext("2d", { alpha: false });
    if (!ctx) throw new Error("Canvas 2D is unavailable");
    this.ctx = ctx;
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(width, height);
    this.renderer.autoClear = false;
    this.renderer.toneMapping = NoToneMapping;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = PCFShadowMap;
    this.renderer.transmissionResolutionScale = Math.min(1, 700 / Math.max(width, height));
    this.raw.setSize(width, height);
    this.sum.setSize(width, height);
    this.gradeUniforms.size.value.set(width, height);
    this.passes.add(this.quad);
  }

  rendererName(): string {
    const gl = this.renderer.getContext();
    const extension = gl.getExtension("WEBGL_debug_renderer_info");
    if (!extension) return "WebGL 2";
    const name: unknown = gl.getParameter(extension.UNMASKED_RENDERER_WEBGL);
    return typeof name === "string" ? name : "WebGL 2";
  }

  private async stage(shot: PlannedShot): Promise<Stage> {
    const cached = this.stages.get(shot.id);
    if (cached) return cached;
    const stage = new Stage(shot, this.assets, this.width, this.height);
    try {
      await stage.build();
      this.stages.set(shot.id, stage);
      return stage;
    } catch (error) {
      stage.dispose();
      throw error;
    }
  }

  private pass(material: ShaderMaterial) {
    this.quad.material = material;
    this.renderer.render(this.passes, this.camera);
  }

  private picture(stage: Stage, beat: Beat, frame: number, samples: number, fps: number) {
    const { renderer } = this;
    if (renderer.getContext().isContextLost()) throw new Error("WebGL context was lost");
    if (samples > 1) {
      renderer.setRenderTarget(this.sum);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
    }
    for (let index = 0; index < samples; index++) {
      const theta = Math.PI * 2 * halton(index + 1, 3);
      const radius = samples === 1 ? 0 : Math.sqrt(halton(index + 1, 2));
      const shutter = stage.shot.camera.props.shutter ?? 0.5;
      const duration = (stage.shot.frames - 1) / fps;
      const offset = samples === 1 ? 0 : ((index + 0.5) / samples - 0.5) * shutter / fps;
      const sec = Math.min(duration, Math.max(0, beat.sec + offset));
      const jitter: readonly [number, number] = samples === 1 ? [0, 0] : [halton(index + 1, 5) - 0.5, halton(index + 1, 7) - 0.5];
      stage.update({ sec, progress: duration > 0 ? sec / duration : 0 }, [Math.cos(theta) * radius, Math.sin(theta) * radius], jitter);
      renderer.setRenderTarget(this.raw);
      renderer.clear();
      renderer.render(stage.scene, stage.camera);
      if (samples > 1) {
        this.accumUniforms.weight.value = 1 / samples;
        renderer.setRenderTarget(this.sum);
        this.pass(this.blend);
      }
    }
    this.gradePicture(samples > 1 ? this.sum.texture : this.raw.texture, stage.shot, frame);
    renderer.setRenderTarget(null);
    this.pass(this.finishing);
  }

  private gradePicture(texture: Texture, shot: PlannedShot, frame: number) {
    const look = shot.look.props;
    this.gradeUniforms.picture.value = texture;
    this.gradeUniforms.exposure.value = look.exposure ?? 1;
    this.gradeUniforms.bloom.value = look.bloom ?? 0.08;
    this.gradeUniforms.vignette.value = look.vignette ?? 0.23;
    this.gradeUniforms.grain.value = look.grain ?? 0.024;
    this.gradeUniforms.frame.value = frame % 251;
  }

  async draw(plan: Plan, frame: number, samples: number) {
    const layers = layersAt(plan, frame);
    const active = new Set(layers.map(layer => layer.shot.id));
    for (const [id, stage] of this.stages) {
      if (active.has(id)) continue;
      stage.dispose();
      this.stages.delete(id);
    }
    this.ctx.globalAlpha = 1;
    this.ctx.fillStyle = "#000000";
    this.ctx.fillRect(0, 0, this.width, this.height);
    for (const layer of layers) {
      const stage = await this.stage(layer.shot);
      this.picture(stage, layer, frame, samples, plan.fps);
      this.ctx.globalAlpha = layer.opacity;
      this.ctx.drawImage(this.renderer.domElement, 0, 0);
      drawText(this.ctx, layer.shot.text, layer, this.width, this.height);
    }
  }

  dispose() {
    for (const stage of this.stages.values()) stage.dispose();
    this.raw.dispose();
    this.sum.dispose();
    this.quad.geometry.dispose();
    this.finishing.dispose();
    this.blend.dispose();
    this.renderer.dispose();
    this.renderer.forceContextLoss();
  }
}
