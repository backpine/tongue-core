import type { Vec3 } from "../src/motion.ts";

export const mm = (value: number): number => value / 1000;
const inches = (value: number): number => mm(value * 25.4);

const width = inches(44);
const height = inches(96);
const depth = inches(24);
const side = inches(0.75);
const edgeReveal = mm(2.3);
const centerReveal = mm(3.2);
const bodyFront = depth / 2 - mm(22.5);
const doorBottom = mm(727);
const panelThickness = mm(20);
const drawerSide = mm(15);
const opening = width - side * 2;
const drawerWidth = opening - mm(42) + drawerSide * 2;

export const cabinet = {
  width, height, depth, side, edgeReveal, centerReveal, bodyFront, doorBottom, panelThickness, drawerSide, opening, drawerWidth,
  doorWidth: (width - 2 * edgeReveal - centerReveal) / 2,
  doorHeight: height - doorBottom - edgeReveal,
  drawerTravel: inches(21),
  frame: inches(0.875),
  centerRecess: mm(4.9),
  toeHeight: mm(103),
  shelfHeights: [mm(1138), mm(1554), mm(1981)],
  hingeHeights: [mm(122), mm(464), mm(844), mm(1215), mm(1572)],
};

export const drawers = [
  { name: "Lower drawer", faceBottom: mm(110), faceTop: mm(410), bottom: mm(136), boardHeight: mm(234) },
  { name: "Upper drawer", faceBottom: mm(413.2), faceTop: mm(723.8), bottom: mm(438), boardHeight: mm(216) },
];

export type Plane = readonly [number, number];
export type Side = "left" | "right";
const fixedA: Plane = [60, -27];
const fixedB: Plane = [37, -34];
const movingA: Plane = [11, -22];
const movingB: Plane = [2, -19];

export const hinge = {
  fixed: [fixedA, fixedB],
  moving: [movingA, movingB],
  length: [Math.hypot(fixedA[0] - movingA[0], fixedA[1] - movingA[1]),
    Math.hypot(fixedB[0] - movingB[0], fixedB[1] - movingB[1])],
  max: 105,
};

const radians = (degrees: number) => degrees * Math.PI / 180;
const degrees = (radians: number) => radians * 180 / Math.PI;

export function rotatePlane(position: Plane, angle: number): Plane {
  const cos = Math.cos(radians(angle));
  const sin = Math.sin(radians(angle));
  return [cos * position[0] - sin * position[1], sin * position[0] + cos * position[1]];
}

export function hingePose(angle: number) {
  if (!Number.isFinite(angle) || angle < 0 || angle > hinge.max) throw new Error("Door angle must be from 0° to 105°");
  const u = rotatePlane(movingA, angle);
  const v = rotatePlane(movingB, angle);
  const x = fixedA[0] - u[0];
  const z = fixedA[1] - u[1];
  const dx = fixedB[0] - v[0] - x;
  const dz = fixedB[1] - v[1] - z;
  const d = Math.hypot(dx, dz);
  const [a = 0, b = 0] = hinge.length;
  const along = (a * a - b * b + d * d) / (2 * d);
  const acrossSquared = a * a - along * along;
  if (d < 1e-6 || acrossSquared < 0) throw new Error("Hinge links cannot reach this angle");
  const across = -Math.sqrt(acrossSquared);
  const offset: Plane = [x + (along * dx - across * dz) / d, z + (along * dz + across * dx) / d];
  const endA: Plane = [offset[0] + u[0], offset[1] + u[1]];
  const endB: Plane = [offset[0] + v[0], offset[1] + v[1]];
  return { offset, endA, endB };
}

export function doorOrigin(side: Side): Vec3 {
  return [side === "left" ? -width / 2 + edgeReveal : width / 2 - edgeReveal, doorBottom, depth / 2];
}

export function doorTransform(side: Side, angle: number) {
  const pose = hingePose(angle);
  const mirror = side === "left" ? 1 : -1;
  const position: Vec3 = [mm(mirror * pose.offset[0]), 0, mm(pose.offset[1])];
  return { position, yaw: -mirror * angle };
}

export function linkYaw(side: Side, arm: 0 | 1, angle: number): number {
  const pose = hingePose(angle);
  const base = arm === 0 ? fixedA : fixedB;
  const closed = arm === 0 ? movingA : movingB;
  const open = arm === 0 ? pose.endA : pose.endB;
  const local = degrees(Math.atan2(open[1] - base[1], open[0] - base[0])
    - Math.atan2(closed[1] - base[1], closed[0] - base[0]));
  return side === "left" ? -local : local;
}

export function doorClearsSide(angle: number): boolean {
  const { offset } = hingePose(angle);
  const span = cabinet.doorWidth * 1000;
  const distance = cabinet.panelThickness * 1000;
  // Separate the door's oriented cross-section from the side panel's rectangular cross-section.
  const door = [[0, 0], [span, 0], [span, -distance], [0, -distance]].map(([x = 0, z = 0]) => {
    const [u, v] = rotatePlane([x, z], angle);
    return [u + offset[0], v + offset[1]];
  });
  const left = -edgeReveal * 1000;
  const right = (side - edgeReveal) * 1000;
  const sidePanel = [[left, -22.5], [right, -22.5], [right, -depth * 1000], [left, -depth * 1000]];
  const axes = [[1, 0], [0, 1], rotatePlane([1, 0], angle), rotatePlane([0, 1], angle)];
  return axes.some(([dx = 0, dz = 0]) => {
    const a = door.map(([x = 0, z = 0]) => x * dx + z * dz);
    const b = sidePanel.map(([x = 0, z = 0]) => x * dx + z * dz);
    return Math.max(...a) <= Math.min(...b) || Math.max(...b) <= Math.min(...a);
  });
}
