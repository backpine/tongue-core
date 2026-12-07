import {
  BoxGeometry, CylinderGeometry, ExtrudeGeometry, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial,
  Path, Quaternion, Shape, Vector3,
} from "three";
import type { BufferGeometry } from "three";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import { cabinet, doorOrigin, drawers, hinge, mm } from "./dimensions.ts";
import type { Side } from "./dimensions.ts";
import type { Vec3 } from "../src/motion.ts";

type Axis = "x" | "y" | "z";
export type Finish = "oak-face" | "oak-frame" | "oak-interior" | "maple" | "maple-end" | "chrome" | "runner" | "gasket";

export const finishes: Record<Finish, MeshStandardMaterial> = {
  "oak-face": new MeshStandardMaterial({ name: "oak-face", color: "#fffaf4", roughness: 0.56 }),
  "oak-frame": new MeshStandardMaterial({ name: "oak-frame", color: "#fffbf5", roughness: 0.56 }),
  "oak-interior": new MeshStandardMaterial({ name: "oak-interior", color: "#f5efe5", roughness: 0.59 }),
  maple: new MeshStandardMaterial({ name: "maple", color: "#fff7ec", roughness: 0.49 }),
  "maple-end": new MeshStandardMaterial({ name: "maple-end", color: "#c4a17b", roughness: 0.60 }),
  chrome: new MeshStandardMaterial({ name: "chrome", color: "#eef1f2", metalness: 1, roughness: 0.145 }),
  runner: new MeshStandardMaterial({ name: "runner", color: "#c3c5c1", metalness: 0.92, roughness: 0.36 }),
  gasket: new MeshStandardMaterial({ name: "gasket", color: "#474640", roughness: 0.76 }),
};

function texture(geometry: BufferGeometry, grain: Axis, finish: Finish, offset: number) {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const coordinates = new Float32Array(position.count * 2);
  const width = finish === "oak-frame" ? 0.50 : finish === "maple" || finish === "maple-end" ? 0.68 : 0.97;
  const length = finish === "oak-face" ? 2.36 : finish === "oak-interior" ? 1.88 : 1.25;
  for (let index = 0; index < position.count; index++) {
    const x = position.getX(index);
    const y = position.getY(index);
    const z = position.getZ(index);
    const nx = Math.abs(normal.getX(index));
    const ny = Math.abs(normal.getY(index));
    const nz = Math.abs(normal.getZ(index));
    let across: number;
    let along: number;
    if (grain === "y") {
      across = nx > nz ? z + 0.055 : x;
      along = y + (ny > Math.max(nx, nz) ? z : 0);
    } else if (grain === "x") {
      across = ny > nz ? z + 0.11 : y;
      along = x + (nx > Math.max(ny, nz) ? z : 0);
    } else {
      across = ny > nx ? x + 0.09 : y;
      along = z + (nz > Math.max(nx, ny) ? x : 0);
    }
    const horizontalScan = finish === "oak-face" || finish === "maple" || finish === "maple-end";
    const u = across / width + offset * 0.271;
    const v = along / length + offset * 0.149;
    coordinates[index * 2] = horizontalScan ? v : u;
    coordinates[index * 2 + 1] = horizontalScan ? u : v;
  }
  geometry.setAttribute("uv", new Float32BufferAttribute(coordinates, 2));
}

export function piece(group: Group, name: string, geometry: BufferGeometry, at: Vec3, finish: Finish, grain: Axis = "y", offset = 0) {
  if (finish.startsWith("oak") || finish.startsWith("maple")) texture(geometry, grain, finish, offset);
  const item = new Mesh(geometry, finishes[finish]);
  item.name = name;
  item.position.set(...at);
  item.castShadow = true;
  item.receiveShadow = true;
  group.add(item);
  return item;
}

export function block(group: Group, name: string, size: Vec3, at: Vec3, finish: Finish, grain: Axis = "y", n = 0, radius = mm(0.8)) {
  const max = Math.min(...size) * 0.40;
  const geometry = radius > 0
    ? new RoundedBoxGeometry(size[0], size[1], size[2], 2, Math.min(max, radius))
    : new BoxGeometry(...size);
  return piece(group, name, geometry, at, finish, grain, n);
}

function mirrorGeometry(geometry: BufferGeometry, x: number, z: number) {
  if (x === 1 && z === 1) return;
  geometry.scale(x, 1, z);
  if (x * z > 0) return;
  const indices = geometry.getIndex();
  if (indices) {
    for (let i = 0; i < indices.count; i += 3) {
      const second = indices.getX(i + 1);
      indices.setX(i + 1, indices.getX(i + 2));
      indices.setX(i + 2, second);
    }
  } else {
    for (const attribute of Object.values(geometry.attributes)) {
      for (let i = 0; i < attribute.count; i += 3) {
        for (let channel = 0; channel < attribute.itemSize; channel++) {
          const second = attribute.getComponent(i + 1, channel);
          attribute.setComponent(i + 1, channel, attribute.getComponent(i + 2, channel));
          attribute.setComponent(i + 2, channel, second);
        }
      }
    }
  }
}

function rod(group: Group, name: string, from: Vec3, to: Vec3, radius: number, finish: Finish, radiusEnd = radius) {
  const a = new Vector3(...from);
  const b = new Vector3(...to);
  const axis = b.clone().sub(a);
  const length = axis.length();
  const geometry = new CylinderGeometry(radiusEnd, radius, length, 24);
  const q = new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), axis.normalize());
  geometry.applyQuaternion(q);
  const p = a.lerp(b, 0.5);
  return piece(group, name, geometry, [p.x, p.y, p.z], finish);
}

function hardwarePull(group: Group, name: string, center: Vec3, distance: number, vertical: boolean) {
  const [x, y, z] = center;
  const a: Vec3 = vertical ? [x, y - distance / 2, z] : [x - distance / 2, y, z];
  const b: Vec3 = vertical ? [x, y + distance / 2, z] : [x + distance / 2, y, z];
  for (const p of [a, b]) {
    rod(group, name + " foot", p, [p[0], p[1], p[2] + mm(24.4)], mm(4.8), "chrome", mm(4.6));
    rod(group, name + " escutcheon", p, [p[0], p[1], p[2] + mm(2.9)], mm(6.1), "chrome");
  }
  const grip: Vec3 = vertical ? [mm(10.6), distance + mm(16), mm(10.6)] : [distance + mm(16), mm(10.6), mm(10.6)];
  block(group, name + " grip", grip, [x, y, z + mm(25)], "chrome", "y", 0, mm(4.2));
}

function exteriorFace(parent: Group, width: number, height: number, originX: number, baseY: number, front: number, grain: Axis, offset: number) {
  const stile = cabinet.frame;
  block(parent, "Recessed oak center skin", [width - stile * 2, height - stile * 2, mm(3)],
    [originX, baseY + height / 2, front - cabinet.centerRecess - mm(1.5)], "oak-face", grain, offset, mm(0.42));
  for (const sign of [-1, 1]) {
    block(parent, "Skinny shaker stile", [stile, height, mm(8.0)],
      [originX + sign * (width / 2 - stile / 2), baseY + height / 2, front - mm(4)], "oak-frame", "y", offset + 0.73 * sign, mm(0.8));
    block(parent, "Skinny shaker rail", [width - 2 * stile, stile, mm(8.0)],
      [originX, baseY + height / 2 + sign * (height / 2 - stile / 2), front - mm(4)], "oak-frame", "x", offset + 1.21 * sign, mm(0.8));
  }
}

function doorCore(group: Group, mirror: number) {
  const { doorWidth, doorHeight, hingeHeights } = cabinet;
  const shape = new Shape();
  shape.moveTo(0, 0);
  shape.lineTo(doorWidth, 0);
  shape.lineTo(doorWidth, doorHeight);
  shape.lineTo(0, doorHeight);
  shape.closePath();
  for (const y of hingeHeights) {
    const hole = new Path();
    hole.absarc(mm(21.5), y, mm(17.5), 0, Math.PI * 2, true);
    shape.holes.push(hole);
  }
  const rabbet = new ExtrudeGeometry(shape, { depth: mm(12.8), steps: 1, bevelEnabled: false, curveSegments: 22 });
  mirrorGeometry(rabbet, mirror, 1);
  piece(group, "Bored hinge pockets and flat rear veneer", rabbet, [0, 0, -cabinet.panelThickness], "oak-face", "y", mirror === 1 ? 1.28 : 1.88);
  block(group, "Continuous door skin", [doorWidth, doorHeight, mm(1.08)],
    [mirror * doorWidth / 2, doorHeight / 2, -mm(7.48)], "oak-frame", "y", mirror, mm(0.2));
}

function euroHinges(root: Group, swing: Group, side: Side) {
  const mirror = side === "left" ? 1 : -1;
  const [x, y, z] = doorOrigin(side);
  const title = side === "left" ? "Left" : "Right";
  for (const height of cabinet.hingeHeights) {
    const cupAt: Vec3 = [mirror * mm(21.5), height, -mm(20)];
    rod(swing, "35 mm cup insert", [cupAt[0], cupAt[1], -mm(19.25)], [cupAt[0], cupAt[1], -mm(10.4)], mm(16.8), "runner");
    block(swing, "Door cup flange", [mm(40), mm(26), mm(1.45)], [cupAt[0], cupAt[1], -mm(20.45)], "chrome", "y", 0, mm(2.4));
    for (const sign of [-1, 1]) {
      rod(swing, "Inset cup screw", [cupAt[0] + mirror * mm(6), height + sign * mm(15), -mm(20.8)],
        [cupAt[0] + mirror * mm(6), height + sign * mm(15), -mm(21.9)], mm(3.0), "chrome");
    }
    block(root, "Concealed hinge cabinet plate", [mm(4), mm(44), mm(57)],
      [x + mirror * mm(19), y + height, z - mm(51)], "runner", "y", 0, mm(2));
    block(root, "Hinge base bridge", [mm(40), mm(9), mm(32)], [x + mirror * mm(41), y + height, z - mm(39)],
      "runner", "y", 0, mm(2));
  }
  for (const [arm, fixed] of hinge.fixed.entries()) {
    const terminal = hinge.moving[arm];
    if (!terminal) continue;
    const link = new Group();
    link.name = title + " hinge link " + (arm + 1);
    link.position.set(x + mirror * mm(fixed[0]), 0, z + mm(fixed[1]));
    for (const height of cabinet.hingeHeights) {
      const localY = y + height + (arm === 0 ? mm(3.5) : -mm(3.5));
      const localX = mm(mirror * (terminal[0] - fixed[0]));
      const localZ = mm(terminal[1] - fixed[1]);
      const length = Math.hypot(localX, localZ);
      const linkBody = block(link, "Stamped steel hinge arm", [length, mm(6.4), mm(8.8)],
        [localX / 2, localY, localZ / 2], "chrome", "y", 0, mm(1.45));
      linkBody.rotation.y = -Math.atan2(localZ, localX);
      for (const [px, pz] of [[0, 0], [localX, localZ]]) {
        rod(link, "Hinge pivot pin", [px ?? 0, localY - mm(4), pz ?? 0], [px ?? 0, localY + mm(4), pz ?? 0], mm(3.5), "runner");
      }
    }
    root.add(link);
  }
}

function addDoor(root: Group, side: Side) {
  const door = new Group();
  door.name = side === "left" ? "Left door" : "Right door";
  door.position.set(...doorOrigin(side));
  const mirror = side === "left" ? 1 : -1;
  doorCore(door, mirror);
  exteriorFace(door, cabinet.doorWidth, cabinet.doorHeight, mirror * cabinet.doorWidth / 2, 0, 0, "y", mirror === 1 ? 0.28 : 1.63);
  hardwarePull(door, "Vertical polished chrome pull", [mirror * (cabinet.doorWidth - mm(36)), mm(440), -cabinet.centerRecess], mm(160), true);
  euroHinges(root, door, side);
  root.add(door);
}

function dovetail(group: Group, x: number, z: number, y: number, height: number, right: boolean, back: boolean) {
  const t = cabinet.drawerSide;
  const spacing = height / 4;
  const slope = t * Math.tan(9.25 * Math.PI / 180);
  const step: Array<{ at: number; angle: number }> = [{ at: 0, angle: 0 }];
  for (let index = 0; index < 4; index++) {
    step.push({ at: (index + 0.18) * spacing, angle: slope }, { at: (index + 0.82) * spacing, angle: -slope });
  }
  step.push({ at: height, angle: 0 });
  for (let index = 1; index < step.length; index++) {
    const lo = step[index - 1];
    const hi = step[index];
    if (!lo || !hi) continue;
    const shape = new Shape();
    const inset = mm(0.045);
    shape.moveTo(0, lo.at + inset);
    shape.lineTo(t, lo.at + lo.angle + inset);
    shape.lineTo(t, hi.at + hi.angle - inset);
    shape.lineTo(0, hi.at - inset);
    shape.closePath();
    const geometry = new ExtrudeGeometry(shape, { depth: t, bevelEnabled: false, steps: 1, curveSegments: 1 });
    mirrorGeometry(geometry, right ? -1 : 1, back ? -1 : 1);
    piece(group, index % 2 === 0 ? "Dovetail tail" : "Dovetail pin", geometry,
      [x, y, z], index % 2 === 0 ? "maple" : "maple-end", index % 2 === 0 ? "z" : "x", index * 0.23);
  }
}

function drawer(root: Group, spec: typeof drawers[number], index: number) {
  const box = new Group();
  const intermediate = new Group();
  intermediate.name = spec.name.replace("drawer", "intermediate runner");
  root.add(intermediate);
  box.name = spec.name;
  const { drawerSide: t, drawerWidth: w, drawerTravel: length, width, depth } = cabinet;
  const zFace = depth / 2;
  const front = zFace - mm(21);
  const back = front - length;
  const y = spec.bottom;
  const h = spec.boardHeight;
  const facade = spec.faceTop - spec.faceBottom;
  const faceWidth = width - cabinet.edgeReveal * 2;
  block(box, "Drawer front substrate", [faceWidth, facade, mm(12.8)], [0, spec.faceBottom + facade / 2, zFace - mm(13.6)],
    "oak-frame", "x", 0.44 + index, mm(0.42));
  exteriorFace(box, faceWidth, facade, 0, spec.faceBottom, zFace, "x", 1.7 + index * 0.85);
  hardwarePull(box, "Horizontal polished chrome pull", [0, spec.faceBottom + facade / 2, zFace - cabinet.centerRecess], mm(224), false);

  for (const sign of [-1, 1]) {
    block(box, "Solid maple drawer side", [t, h, length - t * 2], [sign * (w / 2 - t / 2), y + h / 2, (front + back) / 2],
      "maple", "z", index + 0.28 * sign, mm(0.4));
    dovetail(box, sign * w / 2, front - t, y, h, sign === 1, false);
    dovetail(box, sign * w / 2, back + t, y, h, sign === 1, true);
    const runnerX = sign * (w / 2 - mm(18));
    block(root, "Fixed undermount channel", [mm(18), mm(12), length], [runnerX, y - mm(9), (front + back) / 2],
      "runner", "z", 0, mm(0.55));
    block(intermediate, "Telescoping undermount stage", [mm(14), mm(5), length - mm(15)],
      [runnerX, y - mm(6.5), (front + back) / 2], "runner", "z", 0, mm(0.48));
    block(box, "Moving undermount rail", [mm(10), mm(5), length - mm(32)], [runnerX, y - mm(3), (front + back) / 2],
      "runner", "z", 0, mm(0.4));
    block(box, "Concealed locking clip", [mm(28), mm(10), mm(40)], [runnerX, y - mm(6), front - mm(39)], "gasket");
  }
  for (const [i, end] of [front - t / 2, back + t / 2].entries()) {
    block(box, i === 0 ? "Maple front joint board" : "Maple rear joint board", [w - t * 2, h, t], [0, y + h / 2, end],
      "maple", "x", 1.33 + index + i, mm(0.4));
  }
  block(box, "Recessed maple drawer bottom", [w - 2 * t + mm(6), mm(12), length - 2 * t + mm(6)],
    [0, y + mm(17), (front + back) / 2], "maple", "x", index + 0.55);
  root.add(box);
}

export function buildCabinet(): Group {
  const group = new Group();
  group.name = "44 x 96 x 24 inch oak pantry";
  const { side, width, height, depth, bodyFront, toeHeight, opening } = cabinet;
  const rear = -depth / 2;
  const boxDepth = bodyFront - rear;
  const top = height - side;
  for (const sign of [-1, 1]) {
    block(group, "White oak side panel", [side, height - side, boxDepth], [sign * (width / 2 - side / 2), top / 2, (bodyFront + rear) / 2],
      "oak-face", "y", sign + 3, mm(1.0));
  }
  block(group, "Flush cabinet top", [width, side, boxDepth], [0, height - side / 2, (bodyFront + rear) / 2], "oak-frame", "x", 2.24, mm(1));
  block(group, "Oak veneered back", [opening, top - toeHeight, mm(15)], [0, (top + toeHeight) / 2, rear + mm(7.5)], "oak-interior", "y", 1.24);
  block(group, "Recessed oak plinth", [opening, toeHeight - mm(5), mm(20)],
    [0, (toeHeight - mm(5)) / 2, bodyFront - mm(71)], "oak-frame", "x", 1.4);
  block(group, "Drawer cabinet deck", [opening, mm(18), boxDepth - mm(15)], [0, toeHeight + mm(9), (bodyFront + rear + mm(15)) / 2],
    "oak-interior", "x", 2);
  block(group, "Fixed shelf over drawers", [opening, mm(25), boxDepth - mm(17)],
    [0, cabinet.doorBottom - mm(4), (bodyFront + rear + mm(13)) / 2], "oak-interior", "x", 2.25, mm(1.15));
  block(group, "Intermediate drawer stretcher", [opening, mm(17), mm(52)], [0, mm(410), bodyFront - mm(28)], "oak-interior", "x", 2.83);
  for (const [index, y] of cabinet.shelfHeights.entries()) {
    const recess = mm(43);
    const span = boxDepth - mm(16) - recess;
    block(group, "Adjustable oak shelf " + (index + 1), [opening - mm(3), mm(23), span],
      [0, y, rear + mm(16) + span / 2], "oak-interior", "x", 0.34 + index, mm(1.18));
    for (const sx of [-1, 1]) {
      for (const z of [bodyFront - mm(96), rear + mm(68)]) {
        rod(group, "Shelf pin", [sx * opening / 2, y - mm(13), z], [sx * (opening / 2 - mm(9)), y - mm(13), z], mm(2.6), "runner");
      }
    }
  }
  for (const [index, spec] of drawers.entries()) drawer(group, spec, index);
  addDoor(group, "left");
  addDoor(group, "right");
  return group;
}
