import {
  AdditiveBlending,
  MeshBasicMaterial,
  DepthTexture,
  HalfFloatType,
  Matrix3,
  Matrix4,
  Mesh,
  MeshNormalMaterial,
  NearestFilter,
  Uniform,
  ShaderMaterial,
  Vector2,
  WebGLRenderTarget,
} from "three";
import type {
  IUniform,
  ShaderMaterialParameters,
  Texture,
  Object3D,
  PerspectiveCamera,
  Scene,
  WebGLRenderer,
} from "three";
import { FullScreenQuad } from "three/addons/postprocessing/Pass.js";
import { WebGLPathTracer } from "three-gpu-pathtracer";

function buffer(w: number, h: number, depth = false) {
  const target = new WebGLRenderTarget(w, h, { type: HalfFloatType, depthBuffer: depth });
  if (depth) target.depthTexture = new DepthTexture(w, h);
  return target;
}

const screen = `
varying vec2 uv0;
void main() { uv0 = uv; gl_Position = vec4(position.xy, 0., 1.); }
`;
const depthFunction = `
float metres(float d) { return 0.03 * 26.0 / (26.0 + d * (0.03 - 26.0)); }
`;

function pass<T extends Record<string, IUniform>>(
  parameters: ShaderMaterialParameters & { uniforms: T },
) {
  return Object.assign(new ShaderMaterial(parameters), { uniforms: parameters.uniforms });
}
const sampler = () => new Uniform<Texture | null>(null);

function smoothingPass() {
  return pass({
    uniforms: {
      values: sampler(),
      base: sampler(),
      normals: sampler(),
      depth: sampler(),
      stride: { value: 1 },
      initial: { value: true },
    },
    vertexShader: screen,
    fragmentShader: `
      varying vec2 uv0;
      uniform sampler2D values, base, normals, depth;
      uniform float stride;
      uniform bool initial;
      ${depthFunction}
      void main() {
        vec2 texel = 1. / vec2(textureSize(values, 0));
        float z = metres(texture2D(depth, uv0).r);
        vec3 n = texture2D(normals, uv0).xyz * 2. - 1.;
        vec3 sum = vec3(0.);
        float total = 0.;
        for (int j=-2; j<=2; j++) for (int i=-2; i<=2; i++) {
          vec2 p = uv0 + vec2(i,j) * texel * stride;
          vec3 n2 = texture2D(normals,p).xyz * 2. - 1.;
          float dz = abs(z - metres(texture2D(depth,p).r));
          float w = exp(-0.48 * float(i*i+j*j) - dz / (0.009 + 0.004 * stride))
            * pow(max(dot(n, n2), 0.), 12.);
          vec3 light = texture2D(values, p).rgb;
          if(initial) light = clamp(light / max(texture2D(base,p).rgb, vec3(0.01)), vec3(0.045), vec3(3.8));
          sum += light * w;
          total += w;
        }
        gl_FragColor = vec4(total > 0.00001 ? sum / total : vec3(1.), 1.);
      }`,
  });
}

type LightingKey = {
  frame: number;
  irradiance: WebGLRenderTarget;
  guide: WebGLRenderTarget;
  projection: Matrix4;
  view: Matrix4;
  transforms: Map<Object3D, Matrix4>;
};

function projectionPass() {
  return pass({
    uniforms: {
      oldClip: { value: new Matrix4() },
      oldNormal: { value: new Matrix3() },
      normals: sampler(),
      light: sampler(),
      depth: sampler(),
    },
    vertexShader: `uniform mat4 oldClip; uniform mat3 oldNormal; varying vec4 previous; varying vec3 nKey;
      void main(){nKey = oldNormal * normal; previous = oldClip * vec4(position,1.); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);}`,
    fragmentShader: `varying vec4 previous; varying vec3 nKey; uniform sampler2D light, depth, normals;
      ${depthFunction}
      void main(){
        vec3 p = previous.xyz / previous.w * 0.5 + 0.5;
        vec2 size = vec2(textureSize(light,0)), at=p.xy*size-0.5, cell=floor(at), f=fract(at);
        float z=metres(p.z), total=0., support=0.; vec3 sum=vec3(0.);
        for(int y=-1;y<=2;y++) for(int x=-1;x<=2;x++){
          vec2 uv=(cell+vec2(x,y)+0.5)/size;
          float delta=abs(z-metres(texture2D(depth,uv).r));
          vec2 offset=vec2(x,y)-f; float w=exp(-1.3*dot(offset,offset));
          vec3 n=texture2D(normals,uv).rgb*2.-1.;
          support=max(support,exp(-delta/0.08));
          w *= (0.002+exp(-delta/0.025)) * mix(0.09,1.,smoothstep(0.5,0.97,dot(n,normalize(nKey))));
          sum+=texture2D(light,uv).rgb*w; total+=w;
        }
        float inside = float(all(greaterThanEqual(p.xy,vec2(0.))) && all(lessThanEqual(p.xy,vec2(1.))));
        gl_FragColor=vec4(sum/max(total,0.00001),support*inside);
      }`,
  });
}

export class CabinetTracer {
  private readonly path: WebGLPathTracer;
  private readonly normal = new MeshNormalMaterial();
  private readonly smooth = smoothingPass();
  private readonly projector = projectionPass();
  private readonly finish = pass({
    blending: AdditiveBlending,
    transparent: true,
    depthTest: false,
    depthWrite: false,
    uniforms: { a: sampler(), b: sampler(), base: sampler(), t: { value: 0 } },
    vertexShader: screen,
    fragmentShader: `varying vec2 uv0; uniform sampler2D a,b,base; uniform float t;
      void main(){vec4 x=texture2D(a,uv0), y=texture2D(b,uv0);
        float wx=x.a*(1.-t),wy=y.a*t, sum=wx+wy;
        vec3 ratio=(x.rgb*wx+y.rgb*wy)/max(sum,0.0001);
        gl_FragColor=vec4(0.25 * texture2D(base,uv0).rgb * mix(vec3(0.38),ratio,smoothstep(0.,0.40,sum)),1.);
      }`,
  });
  private readonly quad = new FullScreenQuad();
  private readonly keys = new Map<number, LightingKey>();
  private readonly exposure: WebGLRenderTarget;
  private readonly display: MeshBasicMaterial;
  private readonly current: WebGLRenderTarget;
  private readonly first: WebGLRenderTarget;
  private readonly second: WebGLRenderTarget;
  private readonly size: Vector2;
  private active?: LightingKey;
  private primed = false;

  constructor(private readonly renderer: WebGLRenderer) {
    this.size = renderer.getDrawingBufferSize(new Vector2());
    const create = () => buffer(this.size.x, this.size.y, true);
    this.exposure = buffer(this.size.x, this.size.y);
    this.display = new MeshBasicMaterial({
      map: this.exposure.texture,
      depthTest: false,
      depthWrite: false,
    });
    this.current = create();
    this.first = create();
    this.second = create();
    this.path = new WebGLPathTracer(renderer);
    this.path.renderScale = Math.min(1, 544 / this.size.y);
    this.path.bounces = 4;
    this.path.stableNoise = true;
    this.path.filterGlossyFactor = 0.6;
    this.path.tiles.set(4, 4);
    this.path.textureSize.set(768, 768);
    this.path.renderDelay = 0;
    this.path.renderToCanvas = false;
    this.path.rasterizeScene = false;
  }

  private async bake(scene: Scene, camera: PerspectiveCamera, frame: number, samples: number) {
    this.path.setScene(scene, camera);
    const gl = this.renderer.getContext();
    const pixel = new Float32Array(4);
    const deadline = performance.now() + 180000;
    let tiles = 0;
    do {
      this.path.renderSample();
      if (++tiles % 4 === 0 || this.path.samples === 0) {
        this.renderer.readRenderTargetPixels(this.path.target, 0, 0, 1, 1, pixel);
        if (gl.isContextLost() || performance.now() > deadline)
          throw new Error("Cabinet light transport interrupted");
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    } while (this.path.samples < samples);

    const { width: w, height: h } = this.path.target;
    const base = buffer(w, h, true),
      guide = buffer(w, h, true);
    const even = buffer(w, h),
      odd = buffer(w, h);
    this.renderer.setRenderTarget(base);
    this.renderer.render(scene, camera);
    scene.overrideMaterial = this.normal;
    this.renderer.setRenderTarget(guide);
    this.renderer.render(scene, camera);
    scene.overrideMaterial = null;
    const u = this.smooth.uniforms;
    u.base.value = base.texture;
    u.normals.value = guide.texture;
    u.depth.value = guide.depthTexture;
    u.values.value = this.path.target.texture;
    this.quad.material = this.smooth;
    let output = even;
    for (const [i, stride] of [1, 2, 4].entries()) {
      output = i % 2 === 0 ? even : odd;
      u.initial.value = i === 0;
      u.stride.value = stride;
      this.renderer.setRenderTarget(output);
      this.quad.render(this.renderer);
      u.values.value = output.texture;
    }
    output.texture.magFilter = NearestFilter;
    for (const item of [even, odd]) if (item !== output) item.dispose();
    base.dispose();
    const transforms = new Map<Object3D, Matrix4>();
    scene.traverse((mesh) => {
      if (!(mesh instanceof Mesh)) return;
      transforms.set(mesh, mesh.matrixWorld.clone());
      mesh.onBeforeRender = () => {
        if (scene.overrideMaterial !== this.projector || !this.active) return;
        const transform = this.active.transforms.get(mesh);
        if (!transform) throw new Error("Missing reference transform");
        this.projector.uniforms.oldClip.value.multiplyMatrices(this.active.projection, transform);
        this.projector.uniforms.oldNormal.value.getNormalMatrix(
          new Matrix4().multiplyMatrices(this.active.view, transform),
        );
        this.projector.uniformsNeedUpdate = true;
      };
    });
    return {
      frame,
      irradiance: output,
      guide,
      transforms,
      view: camera.matrixWorldInverse.clone(),
      projection: new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    };
  }

  async draw(
    scene: Scene,
    camera: PerspectiveCamera,
    frame: number,
    last: number,
    samples: number,
    pose: (frame: number) => void,
  ) {
    if (!this.primed) {
      // Initialize the renderer and its environment maps before retaining any light field.
      await this.expose(scene, camera, frame, last, 1, pose);
      this.clearKeys();
      this.primed = true;
    }
    await this.expose(scene, camera, frame, last, samples, pose);
  }

  private async expose(scene: Scene, camera: PerspectiveCamera, frame: number, last: number,
    samples: number, pose: (frame: number) => void) {
    const start = frame - (frame % 12),
      end = Math.min(start + 12, last);
    for (const [index, key] of this.keys)
      if (index !== start && index !== end) {
        key.guide.dispose();
        key.irradiance.dispose();
        this.keys.delete(index);
      }
    const keyAt = async (index: number) => {
      const existing = this.keys.get(index);
      if (existing) return existing;
      pose(index);
      const key = await this.bake(scene, camera, index, samples);
      this.keys.set(index, key);
      return key;
    };
    const a = await keyAt(start),
      b = frame === start ? a : await keyAt(end);
    this.renderer.setRenderTarget(this.exposure);
    this.renderer.setClearColor(0, 0);
    this.renderer.clear();
    const offsets = [
      [-0.375, 0.125],
      [0.125, 0.375],
      [-0.125, -0.375],
      [0.375, -0.125],
    ] satisfies [number, number][];
    for (const [index, [dx, dy]] of offsets.entries()) {
      pose(Math.max(0, Math.min(last, frame + (index - 1.5) * 0.15)));
      camera.setViewOffset(this.size.x, this.size.y, dx, dy, this.size.x, this.size.y);
      this.renderer.setRenderTarget(this.current);
      this.renderer.render(scene, camera);
      const background = scene.background;
      scene.background = null;
      this.renderer.setClearColor(0, 0);
      scene.overrideMaterial = this.projector;
      for (const [key, dest] of [
        [a, this.first],
        [b, this.second],
      ] satisfies [LightingKey, WebGLRenderTarget][]) {
        this.active = key;
        this.projector.uniforms.light.value = key.irradiance.texture;
        this.projector.uniforms.depth.value = key.guide.depthTexture;
        this.projector.uniforms.normals.value = key.guide.texture;
        this.renderer.setRenderTarget(dest);
        this.renderer.render(scene, camera);
      }
      scene.overrideMaterial = null;
      scene.background = background;
      this.active = undefined;
      this.finish.uniforms.a.value = this.first.texture;
      this.finish.uniforms.b.value = this.second.texture;
      this.finish.uniforms.base.value = this.current.texture;
      const t = (frame - start) / Math.max(end - start, 1);
      this.finish.uniforms.t.value = t * t * (3 - 2 * t);
      this.renderer.setRenderTarget(this.exposure);
      this.renderer.autoClear = false;
      this.quad.material = this.finish;
      this.quad.render(this.renderer);
      this.renderer.autoClear = true;
    }
    camera.clearViewOffset();
    this.renderer.setRenderTarget(null);
    this.quad.material = this.display;
    this.quad.render(this.renderer);
  }

  private clearKeys() {
    for (const key of this.keys.values()) {
      key.guide.dispose();
      key.irradiance.dispose();
    }
    this.keys.clear();
  }

  dispose() {
    this.clearKeys();
    for (const target of [this.first, this.second, this.current, this.exposure]) target.dispose();
    for (const mat of [this.normal, this.projector, this.finish, this.smooth, this.display])
      mat.dispose();
    this.quad.dispose();
    this.path.dispose();
  }
}
