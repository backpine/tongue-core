import {
  AnimationMixer, BackSide, Box3, BoxGeometry, CapsuleGeometry, Color, CylinderGeometry,
  DirectionalLight, EquirectangularReflectionMapping, FogExp2, Group, Mesh, MeshPhysicalMaterial,
  MeshStandardMaterial, Object3D, PerspectiveCamera, PlaneGeometry, PointLight, Points, PointsMaterial, PropertyBinding,
  BufferGeometry, Float32BufferAttribute, RectAreaLight, RingGeometry, Scene, ShaderMaterial,
  ShadowMaterial, SphereGeometry, TorusGeometry, Vector3,
} from "three";
import type { DataTexture, Material as ThreeMaterial } from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import type { GLTF } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import { Reflector } from "three/addons/objects/Reflector.js";
import { clone } from "three/addons/utils/SkeletonUtils.js";
import { safeId } from "./assets.ts";
import { clamp, degrees, mix, read } from "./motion.ts";
import type { Beat, Timed, Vec3 } from "./motion.ts";
import type { LightNode, ModelNode, ObjectNode, PartNode, ShapeNode } from "./markup.ts";
import { children, isObject } from "./plan.ts";
import type { PlannedShot } from "./plan.ts";

type Update = (beat: Beat) => void;
type Transform = { readonly position?: Timed<Vec3>; readonly rotation?: Timed<Vec3>; readonly scale?: Timed<number> };

const zero: Vec3 = [0, 0, 0];
const set = (vector: Vector3, value: Vec3) => vector.set(...value);
const point = (value: Vec3) => new Vector3(...value);

function namedNode(subject: Object3D, name: string): Object3D {
  const found = subject.getObjectByName(name) ?? subject.getObjectByName(PropertyBinding.sanitizeNodeName(name));
  if (!found) throw new Error("Model part not found: " + name);
  return found;
}

function reflectionShader(horizon: string, strength: number) {
  return {
    uniforms: {
      color: { value: new Color() }, tDiffuse: { value: null }, textureMatrix: { value: null },
      horizonColor: { value: new Color(horizon) }, strength: { value: strength },
    },
    vertexShader: `
      uniform mat4 textureMatrix;
      varying vec4 reflectedUv;
      varying vec3 worldPosition;
      void main() {
        reflectedUv = textureMatrix * vec4(position, 1.0);
        worldPosition = (modelMatrix * vec4(position, 1.0)).xyz;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 color, horizonColor;
      uniform sampler2D tDiffuse;
      uniform float strength;
      varying vec4 reflectedUv;
      varying vec3 worldPosition;
      void main() {
        vec3 viewer = cameraPosition - worldPosition;
        float range = length(viewer);
        float rim = pow(1.0 - max(0.0, normalize(viewer).y), 4.0);
        float pool = exp(-0.16 * dot(worldPosition.xz, worldPosition.xz));
        vec3 base = mix(color * (0.80 + 0.31 * pool), horizonColor, smoothstep(4.0, 24.0, range));
        vec3 reflection = min(vec3(3.0), texture2DProj(tDiffuse, reflectedUv).rgb);
        float amount = strength * (0.25 + 0.75 * rim) * (1.0 - smoothstep(5.0, 14.0, range));
        gl_FragColor = vec4(mix(base, reflection, amount), 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  };
}

export class StageAssets {
  private readonly gltf = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  private readonly hdr = new HDRLoader();
  private readonly models = new Map<string, Promise<GLTF>>();
  private readonly environments = new Map<string, Promise<DataTexture>>();

  model(id: string): Promise<GLTF> {
    const ready = this.models.get(id);
    if (ready) return ready;
    const loading = this.gltf.loadAsync("/assets/" + safeId(id) + ".glb");
    this.models.set(id, loading);
    return loading;
  }

  environment(id: string): Promise<DataTexture> {
    const ready = this.environments.get(id);
    if (ready) return ready;
    const loading = this.hdr.loadAsync("/assets/" + safeId(id) + ".hdr").then(texture => {
      texture.mapping = EquirectangularReflectionMapping;
      return texture;
    });
    this.environments.set(id, loading);
    return loading;
  }
}

RectAreaLightUniformsLib.init();

function transform(subject: Object3D, props: Transform): Update {
  return beat => {
    if (props.position) set(subject.position, read(props.position, beat));
    if (props.rotation) {
      const [x, y, z] = read(props.rotation, beat);
      subject.rotation.set(degrees(x), degrees(y), degrees(z));
    }
    if (props.scale !== undefined) subject.scale.setScalar(read(props.scale, beat));
  };
}

function seedRandom(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4_294_967_296;
  };
}

function geometry(props: ShapeNode["props"]): BufferGeometry {
  const [x, y, z] = props.size;
  switch (props.geometry) {
    case "sphere": return new SphereGeometry(0.5, 40, 24).scale(x, y, z);
    case "cylinder": return new CylinderGeometry(x / 2, z / 2, y, 64);
    case "capsule": return new CapsuleGeometry(x / 2, Math.max(0, y - x), 12, 32);
    case "ring": return new RingGeometry(x, y, 96);
    case "box": return new BoxGeometry(x, y, z);
    case "plane": return new PlaneGeometry(x, y);
    case "torus": return new TorusGeometry(x, y, 16, 80);
  }
}

export class Stage {
  readonly scene = new Scene();
  readonly camera: PerspectiveCamera;
  private readonly owned: (() => void)[] = [];
  private readonly updates: Update[] = [];
  private readonly right = new Vector3();
  private readonly up = new Vector3();
  private readonly focal = new Vector3();

  constructor(
    readonly shot: PlannedShot,
    private readonly assets: StageAssets,
    private readonly width: number,
    private readonly height: number,
  ) {
    this.camera = new PerspectiveCamera(35, width / height, 0.02, 90);
  }

  async build() {
    const look = this.shot.look.props;
    this.scene.environment = await this.assets.environment(look.environment.id);
    this.scene.environmentIntensity = look.ambient ?? 0.83;
    const backdrop = new Color(look.backdrop);
    const horizon = new Color(look.horizon ?? look.backdrop);
    this.scene.background = backdrop;
    if (look.haze) this.scene.fog = new FogExp2(horizon, look.haze);
    this.updates.push(beat => {
      this.scene.environmentRotation.y = degrees(read(look.environmentYaw ?? 0, beat));
    });

    const sky = new ShaderMaterial({
      side: BackSide, depthWrite: false, fog: false, toneMapped: false,
      uniforms: { topColor: { value: backdrop }, lowColor: { value: horizon } },
      vertexShader: `
        varying vec3 direction;
        void main() {
          direction = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }`,
      fragmentShader: `
        varying vec3 direction;
        uniform vec3 topColor, lowColor;
        void main() {
          vec3 ray = normalize(direction);
          float falloff = smoothstep(-0.13, 0.55, ray.y);
          float glow = pow(max(0.0, dot(ray, normalize(vec3(-0.4, 0.18, -1.0)))), 5.0);
          gl_FragColor = vec4(mix(lowColor, topColor, falloff) + lowColor * glow * 0.18, 1.0);
        }`,
    });
    const dome = this.mesh(new SphereGeometry(55, 32, 16), sky);
    dome.renderOrder = -20;
    this.scene.add(dome);
    this.floor();
    for (const child of this.shot.objects) await this.object(this.scene, child);
  }

  private mesh(geometry: BufferGeometry, material: ThreeMaterial): Mesh {
    this.owned.push(() => { geometry.dispose(); material.dispose(); });
    return new Mesh(geometry, material);
  }

  private floor() {
    const look = this.shot.look.props;
    const plane = new PlaneGeometry(120, 120);
    if (look.reflection) {
      const scale = Math.min(1, Math.max(0.23, look.reflection));
      const reflector = new Reflector(plane, {
        color: new Color(look.floor), textureWidth: Math.max(160, Math.round(this.width * scale)),
        textureHeight: Math.max(160, Math.round(this.height * scale)), multisample: 0,
        clipBias: 0.002, shader: reflectionShader(look.horizon ?? look.backdrop, look.reflection),
      });
      reflector.rotation.x = -Math.PI / 2;
      reflector.position.y = -0.012;
      this.scene.add(reflector);
      this.owned.push(() => { reflector.dispose(); plane.dispose(); });
      const shadow = this.mesh(new PlaneGeometry(40, 40), new ShadowMaterial({ opacity: 0.26 }));
      shadow.rotation.x = -Math.PI / 2;
      shadow.position.y = -0.006;
      shadow.receiveShadow = true;
      this.scene.add(shadow);
    } else {
      const floor = this.mesh(plane, new MeshStandardMaterial({
        color: look.floor, roughness: look.roughness ?? 0.62, metalness: 0.08,
      }));
      floor.rotation.x = -Math.PI / 2;
      floor.position.y = -0.012;
      floor.receiveShadow = true;
      this.scene.add(floor);
    }
  }

  private light(parent: Object3D, node: LightNode) {
    const props = node.props;
    const target = point(props.target ?? [0, 0.8, 0]);
    if (props.type === "softbox") {
      const [width, height] = props.size ?? [3, 2];
      const light = new RectAreaLight(props.color, 1, width, height);
      parent.add(light);
      this.updates.push(beat => {
        set(light.position, read(props.at, beat));
        light.lookAt(target);
        light.intensity = read(props.intensity, beat);
      });
    } else if (props.type === "point") {
      const light = new PointLight(props.color);
      parent.add(light);
      this.updates.push(beat => {
        set(light.position, read(props.at, beat));
        light.intensity = read(props.intensity, beat);
      });
    } else {
      const light = new DirectionalLight(props.color);
      light.target.position.copy(target);
      light.castShadow = props.shadow ?? true;
      const resolution = Math.max(this.width, this.height) >= 960 ? 1024 : 512;
      light.shadow.mapSize.set(resolution, resolution);
      light.shadow.camera.left = -3.3;
      light.shadow.camera.right = 3.3;
      light.shadow.camera.top = 3.3;
      light.shadow.camera.bottom = -3.3;
      light.shadow.camera.near = 0.1;
      light.shadow.camera.far = 22;
      light.shadow.normalBias = 0.017;
      light.shadow.bias = -0.00015;
      light.shadow.radius = 4;
      light.shadow.camera.updateProjectionMatrix();
      parent.add(light, light.target);
      this.owned.push(() => light.shadow.dispose());
      this.updates.push(beat => {
        set(light.position, read(props.at, beat));
        light.intensity = read(props.intensity, beat);
      });
    }
  }

  private async model(parent: Object3D, node: ModelNode) {
    const props = node.props;
    const asset = await this.assets.model(props.asset.id);
    const subject = clone(asset.scene);
    for (const name of props.omit ?? []) namedNode(subject, name).removeFromParent();
    const orient = props.orient ?? zero;
    subject.rotation.set(degrees(orient[0]), degrees(orient[1]), degrees(orient[2]));
    subject.traverse(item => {
      if (item instanceof Mesh) {
        item.castShadow = props.shadows ?? true;
        item.receiveShadow = props.shadows ?? true;
      }
    });

    const sized = new Group();
    sized.add(subject);
    const bounds = new Box3().setFromObject(sized, true);
    const size = bounds.getSize(new Vector3());
    const extent = Math.max(size.x, size.y, size.z);
    if (extent <= 0 || !Number.isFinite(extent)) throw new Error(props.asset.id + " has empty bounds");
    const center = bounds.getCenter(new Vector3());
    if (props.anchor !== "center") center.y = bounds.min.y;
    // Keep imported node transforms intact so animation channels resolve in their native space.
    const aligned = new Group();
    aligned.position.copy(center).negate();
    aligned.add(subject);
    sized.add(aligned);
    sized.scale.setScalar(props.size / extent);
    const actor = new Group();
    actor.add(sized);
    parent.add(actor);
    this.updates.push(transform(actor, props));

    if (props.animation) {
      const clip = asset.animations.find(clip => clip.name === props.animation);
      if (!clip) throw new Error(props.asset.id + " has no animation " + props.animation);
      const mixer = new AnimationMixer(subject);
      mixer.clipAction(clip).play();
      this.updates.push(beat => mixer.setTime(beat.sec * (props.speed ?? 1)));
      this.owned.push(() => { mixer.stopAllAction(); mixer.uncacheRoot(subject); });
    }

    for (const part of children(props.children)) {
      if (part.kind !== "part") throw new Error("Model accepts Part children");
      await this.part(actor, subject, part);
    }
  }

  private async part(actor: Object3D, subject: Object3D, part: PartNode) {
    const props = part.props;
    const joint = new Group();
    const pivot = point(props.pivot ?? zero);
    joint.position.copy(pivot);
    actor.add(joint);
    for (const name of props.names) joint.attach(namedNode(subject, name));
    const offset = new Group();
    offset.position.copy(pivot);
    actor.add(offset);
    offset.attach(joint);
    this.updates.push(beat => {
      const position = read(props.position ?? zero, beat);
      offset.position.set(pivot.x + position[0], pivot.y + position[1], pivot.z + position[2]);
      const [x, y, z] = read(props.rotation ?? zero, beat);
      offset.rotation.set(degrees(x), degrees(y), degrees(z));
      offset.scale.setScalar(read(props.scale ?? 1, beat));
    });
    for (const node of children(props.children)) {
      if (!isObject(node)) throw new Error("Part accepts 3D objects");
      await this.object(joint, node);
    }
  }

  private shape(parent: Object3D, node: ShapeNode) {
    const props = node.props;
    const material = props.material;
    const surface = new MeshPhysicalMaterial({
      color: material.color, roughness: material.roughness ?? 0.32, metalness: material.metalness ?? 0,
      transmission: material.transmission ?? 0, ior: material.ior ?? 1.48,
      thickness: material.thickness ?? 0, attenuationColor: material.attenuation ?? "#ffffff",
      attenuationDistance: material.attenuation ? 0.7 : Infinity, clearcoat: material.clearcoat ?? 0,
      emissive: material.color, emissiveIntensity: material.emission ?? 0,
    });
    const object = this.mesh(geometry(props), surface);
    object.castShadow = props.shadows ?? false;
    object.receiveShadow = props.shadows ?? true;
    parent.add(object);
    this.updates.push(transform(object, props));
  }

  private ripples(parent: Object3D, props: Extract<ObjectNode, { kind: "ripples" }>["props"]) {
    const count = props.count ?? 5;
    for (let index = 0; index < count; index++) {
      const surface = new MeshPhysicalMaterial({
        color: props.color, transparent: true, roughness: 0.18, metalness: 0.46,
        depthWrite: false, clearcoat: 0.8,
      });
      const ripple = this.mesh(new TorusGeometry(1, 0.012, 7, 88), surface);
      ripple.rotation.x = -Math.PI / 2;
      set(ripple.position, props.at);
      ripple.position.y += index * 0.001;
      parent.add(ripple);
      this.updates.push(beat => {
        const age = (beat.sec - (props.start ?? 0) - index * 0.16) * (props.speed ?? 0.85);
        ripple.visible = age > 0 && age < 1;
        ripple.scale.setScalar(0.018 + clamp(age) * props.radius);
        surface.opacity = Math.sin(clamp(age) * Math.PI) * (1 - clamp(age)) * 0.72;
      });
    }
  }

  private dust(parent: Object3D, props: Extract<ObjectNode, { kind: "dust" }>["props"]) {
    const random = seedRandom(props.seed ?? 17);
    const extent = props.extent ?? [5, 3, 4];
    const vectors = Array.from({ length: props.count }, () => [random() - 0.5, random() - 0.38, random() - 0.5]);
    const geo = new BufferGeometry();
    geo.setAttribute("position", new Float32BufferAttribute(vectors.flatMap(([x = 0, y = 0, z = 0]) => [x * extent[0], y * extent[1], z * extent[2]]), 3));
    const mat = new PointsMaterial({ color: props.color, size: props.size ?? 0.014, transparent: true, opacity: 0.42, depthWrite: false });
    const dust = new Points(geo, mat);
    parent.add(dust);
    this.owned.push(() => { geo.dispose(); mat.dispose(); });
    this.updates.push(beat => {
      const [x, y, z] = props.drift ?? [0.14, 0.19, 0.03];
      dust.position.set(x * beat.sec, y * beat.sec, z * beat.sec);
      dust.rotation.y = beat.sec * 0.035;
    });
  }

  private async object(parent: Object3D, node: ObjectNode): Promise<void> {
    switch (node.kind) {
      case "light": this.light(parent, node); return;
      case "model": return this.model(parent, node);
      case "shape": this.shape(parent, node); return;
      case "ripples": this.ripples(parent, node.props); return;
      case "dust": this.dust(parent, node.props); return;
      case "group": {
        const group = new Group();
        parent.add(group);
        this.updates.push(transform(group, node.props));
        for (const item of children(node.props.children)) {
          if (!isObject(item)) throw new Error("Group accepts 3D objects");
          await this.object(group, item);
        }
      }
    }
  }

  update(beat: Beat, lens: readonly [number, number], jitter: readonly [number, number]) {
    for (const update of this.updates) update(beat);
    const props = this.shot.camera.props;
    this.camera.fov = read(props.fov ?? 35, beat);
    set(this.camera.position, read(props.at, beat));
    const target = read(props.target, beat);
    this.camera.lookAt(...target);
    this.camera.rotateZ(degrees(read(props.roll ?? 0, beat)));
    this.camera.updateMatrixWorld();
    this.right.setFromMatrixColumn(this.camera.matrixWorld, 0);
    this.up.setFromMatrixColumn(this.camera.matrixWorld, 1);
    this.focal.set(...read(props.focus ?? target, beat));
    const focus = Math.max(0.04, -this.focal.applyMatrix4(this.camera.matrixWorldInverse).z);
    const aperture = props.aperture ?? 0;
    const dx = lens[0] * aperture;
    const dy = lens[1] * aperture;
    this.camera.position.addScaledVector(this.right, dx).addScaledVector(this.up, dy);
    const pixelsPerUnit = this.height / (2 * focus * Math.tan(degrees(this.camera.fov / 2)));
    const [shiftX, shiftY] = props.shift ?? [0, 0];
    const offsetX = mix(0, this.width, shiftX) + jitter[0] - dx * pixelsPerUnit;
    const offsetY = mix(0, this.height, shiftY) + jitter[1] + dy * pixelsPerUnit;
    this.camera.setViewOffset(this.width, this.height, offsetX, offsetY, this.width, this.height);
  }

  dispose() {
    for (const dispose of this.owned) dispose();
    this.scene.clear();
  }
}
