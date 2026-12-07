import {
  BoxGeometry, Color, DirectionalLight, EquirectangularReflectionMapping, Mesh, MeshStandardMaterial,
  Object3D, PlaneGeometry, RectAreaLight, RepeatWrapping, Scene, SpotLight, SRGBColorSpace, TextureLoader, Vector2,
} from "three";
import type { MeshStandardMaterialParameters } from "three";
import { HDRLoader } from "three/addons/loaders/HDRLoader.js";
import { RectAreaLightUniformsLib } from "three/addons/lights/RectAreaLightUniformsLib.js";
import type { PlannedShot } from "../src/plan.ts";
import { read } from "../src/motion.ts";
import type { Vec3 } from "../src/motion.ts";

RectAreaLightUniformsLib.init();

async function surface(id: string, repeat: number, parameters: MeshStandardMaterialParameters) {
  const loader = new TextureLoader();
  const [albedo, normalMap, roughnessMap] = await Promise.all(
    ["color", "normal", "roughness"].map(kind => loader.loadAsync("/maps/" + id + "-" + kind + ".jpg")),
  );
  if (!albedo || !normalMap || !roughnessMap) throw new Error("Incomplete room surface");
  albedo.colorSpace = SRGBColorSpace;
  for (const map of [albedo, normalMap, roughnessMap]) {
    map.wrapS = RepeatWrapping;
    map.wrapT = RepeatWrapping;
    map.repeat.setScalar(repeat);
    map.anisotropy = 8;
  }
  return new MeshStandardMaterial({ map: albedo, normalMap, roughnessMap, ...parameters });
}

function piece(root: Object3D, size: Vec3, position: Vec3, material: MeshStandardMaterial) {
  const mesh = new Mesh(new BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  root.add(mesh);
  return mesh;
}

export async function prepareRoom(scene: Scene, shot: PlannedShot, plain: boolean, traced = false) {
  const look = shot.look.props;
  const env = await new HDRLoader().loadAsync("/maps/" + (traced ? "dawn" : plain ? "neutral" : look.environment.id) + ".hdr");
  env.mapping = EquirectangularReflectionMapping;
  scene.environment = env;
  scene.environmentIntensity = plain ? 0.53 : (look.ambient ?? 0.43) * 0.34;
  scene.environmentRotation.y = plain ? 0.35 : 1.22;
  scene.background = new Color(plain ? "#d6d7d7" : look.backdrop);
  if (traced) {
    scene.background = env;
    scene.backgroundRotation.y = scene.environmentRotation.y = 2.6;
    scene.backgroundIntensity = 2.3;
    scene.environmentIntensity = 0.7;
  }
  const backdrop = plain ? new MeshStandardMaterial({ color: "#d5d6d8", roughness: 0.82 })
    : await surface("wall", 3, { color: "#fffdf9", roughness: 0.86, normalScale: new Vector2(0.14, 0.14) });
  const deck = plain ? new MeshStandardMaterial({ color: "#bfc1c2", roughness: 0.84 })
    : await surface(traced ? "marble" : "stone", traced ? 2.6 : 1, { color: "#ede8de", roughness: traced ? 0.68 : 0.89, normalScale: new Vector2(0.11, 0.11) });
  const casing = new MeshStandardMaterial({ color: "#e9e0d4", roughness: 0.7 });
  const glassOpening = new MeshStandardMaterial({ color: "#dce7dc", emissive: "#fff7e8", emissiveIntensity: 0.58, roughness: 1 });
  const wallZ = -0.383;
  piece(scene, [7, 3.6, 0.08], [0.8, 1.8, wallZ - 0.04], backdrop);
  if (plain) piece(scene, [8, 0.06, 9], [0, -0.031, 2.5], deck);
  else {
    const groutMaterial = new MeshStandardMaterial({ color: "#aaa295", roughness: 0.94 });
    piece(scene, [8.1, 0.025, 7.8], [0.36, -0.02, 2.7], groutMaterial);
    const tileX = 0.83;
    const tileZ = 0.71;
    const plane = new PlaneGeometry(tileX - 0.0028, tileZ - 0.0028).rotateX(-Math.PI / 2);
    if (traced) piece(scene, [8, 0.04, 8], [0, -0.021, 2.7], deck);
    for (let j = 0; !traced && j < 8; j++) {
      for (let i = -3; i < 5; i++) {
        const tile = new Mesh(plane, deck);
        tile.position.set((i + 0.5 + 0.31 * (j % 2)) * tileX, -0.0012, wallZ + (j + 0.5) * tileZ);
        tile.receiveShadow = true;
        scene.add(tile);
      }
    }
    const x = traced ? -1.12 : -1.44;
    const sillStart = traced ? -0.30 : 0.32;
    piece(scene, [0.10, 0.38, 3.4], [x - 0.05, 0.19, 1.3], backdrop);
    piece(scene, [0.10, 0.62, 3.4], [x - 0.05, 3.29, 1.3], backdrop);
    piece(scene, [0.10, 2.62, sillStart + 0.54], [x - 0.05, 1.69, (sillStart - 0.54) / 2], backdrop);
    piece(scene, [0.10, 2.62, 1.05], [x - 0.05, 1.69, 2.68], backdrop);
    for (const y of [0.397, 1.242, 2.076, 2.983]) {
      piece(scene, [0.065, 0.038, 2.2 - sillStart], [x - 0.019, y, (2.2 + sillStart) / 2], casing);
    }
    for (const z of [sillStart + 0.025, (2.2 + sillStart) / 2, 2.167]) {
      piece(scene, [0.065, 2.58, 0.036], [x - 0.019, 1.691, z], casing);
    }
    if (traced) {
      const garden = await new TextureLoader().loadAsync("/maps/garden.jpg");
      garden.colorSpace = SRGBColorSpace;
      const exterior = new Mesh(new PlaneGeometry(11, 8), new MeshStandardMaterial({ map: garden, color: "#ffffff", emissive: "#e4e2cc", emissiveIntensity: 0.6 }));
      exterior.rotation.y = Math.PI/2;
      exterior.position.set(x - 2.8, 1.8, -0.5);
      scene.add(exterior);
      piece(scene, [0.20, 0.03, 2.25 - sillStart], [x + 0.018, 0.38, (2.2 + sillStart)/2], casing);
      piece(scene, [5.8, 0.08, 6.8], [1.55, 3.48, 2.6], backdrop);
      piece(scene, [0.10, 3.5, 6.8], [4.26, 1.75, 2.6], backdrop);
      piece(scene, [5.4, 0.09, 0.014], [1.54, 0.045, wallZ + 0.007], casing);
    } else {
      piece(scene, [0.016, 2.7, 1.83], [x - 0.4, 1.69, 1.271], glassOpening).castShadow = false;
    }
  }

  for (const node of shot.objects) {
    if (node.kind !== "light") continue;
    const lens = node.props;
    const at = read(lens.at, { sec: 0, progress: 0 });
    const strength = read(lens.intensity, { sec: 0, progress: 0 });
    if (lens.type === "softbox") {
      const [width, height] = lens.size ?? [2, 2.5];
      const box = new RectAreaLight(lens.color, plain || traced ? strength : strength * 0.34, width, height);
      box.position.set(...at);
      if (traced && at[0] < 0) box.position.x = -1.25;
      box.lookAt(...(lens.target ?? [0, 1.2, 0]));
      scene.add(box);
      if (!plain && !traced && at[0] < 0) {
        // Integrate the daylight opening at four positions so shelves and doors occlude the key.
        for (const [dy, dz] of [[-0.54, -0.22], [0.28, -0.41], [-0.27, 0.42], [0.68, 0.18]]) {
          const daylight = new SpotLight(lens.color, strength * 0.88, 12, 1.18, 0.68, 2);
          daylight.position.set(-1.37, at[1] + (dy ?? 0), at[2] + (dz ?? 0));
          daylight.target.position.set(0, 1.16, -0.2);
          daylight.castShadow = true;
          daylight.shadow.mapSize.set(1024, 1024);
          daylight.shadow.camera.near = 0.65;
          daylight.shadow.normalBias = 0.0026;
          daylight.shadow.bias = -0.0007;
          daylight.shadow.radius = 4;
          scene.add(daylight, daylight.target);
        }
      }
    } else if (lens.type === "sun" && !traced) {
      const light = new DirectionalLight(lens.color, strength * (plain ? 0.7 : 0.20));
      light.position.set(...at);
      light.target.position.set(...(lens.target ?? [0, 1.15, 0]));
      light.castShadow = lens.shadow ?? false;
      light.shadow.mapSize.set(4096, 4096);
      light.shadow.camera.left = -2.55;
      light.shadow.camera.right = 2.5;
      light.shadow.camera.top = 2.4;
      light.shadow.camera.bottom = -2.3;
      light.shadow.camera.near = 0.3;
      light.shadow.camera.far = 11;
      light.shadow.camera.updateProjectionMatrix();
      light.shadow.normalBias = 0.0022;
      light.shadow.bias = -0.00024;
      light.shadow.radius = 3.1;
      scene.add(light, light.target);
    }
  }
}
