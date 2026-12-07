import { PerspectiveCamera, Vector3 } from "three";
import { cabinet } from "../dimensions.ts";

export const frames = 360, fps = 30, wallZ = -cabinet.depth / 2;
export function ramp(time: number, from: number, to: number) {
  const t = Math.min(1, Math.max(0, (time - from) / (to - from)));
  return t * t * (3 - 2 * t);
}
export function pose(frame: number) {
  const s = frame / fps, t = frame / (frames - 1);
  const angle = (19 * t + 4 * Math.sin(t * Math.PI)) * Math.PI / 180;
  const r = 4.45 + .26 * t;
  const camera = new PerspectiveCamera(39, .8, .02, 30);
  camera.position.set(Math.sin(angle) * r, 1.36 + .07 * t, Math.cos(angle) * r);
  camera.lookAt(.015 - .04 * t, 1.22 + .06 * t, .06 + .07 * t);
  camera.updateMatrixWorld(true);
  return { camera, left: 97 * ramp(s, .85, 5.80), right: 88 * ramp(s, 1.25, 6.85),
    upper: .86 * ramp(s, 1.85, 6.45), lower: .66 * ramp(s, 6.15, 10.8) };
}
export function screen(p: Vector3, camera: PerspectiveCamera, width: number, height: number) {
  const v = p.clone().project(camera);
  return [(v.x + 1) * width / 2, (1 - v.y) * height / 2];
}
