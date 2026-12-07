import { expect, test } from "bun:test";
import { Box3, Vector3 } from "three";
import { continuousFilm } from "../pantry/film.tsx";
import { read } from "../src/motion.ts";
import { children, layersAt } from "../src/plan.ts";
import { cabinet, doorClearsSide, doorTransform, hinge, hingePose } from "../pantry/dimensions.ts";
import { buildCabinet } from "../pantry/model.ts";

test("the cabinet box and fronts fit the 44 by 96 by 24 inch envelope", () => {
  const bounds = new Box3().setFromObject(buildCabinet(), true);
  const dimension = bounds.getSize(new Vector3());
  expect(dimension.x).toBeCloseTo(44 * 0.0254, 6);
  expect(dimension.y).toBeCloseTo(96 * 0.0254, 6);
  expect(bounds.min.z).toBeCloseTo(-0.3048, 6);
  expect(bounds.max.z - 0.0254).toBeCloseTo(0.3048, 6);
});

test("left and right four-bar hinges keep their link lengths and clear the carcass", () => {
  const [baseA, baseB] = hinge.fixed;
  if (!baseA || !baseB) throw new Error("Missing hinge attachment");
  for (let i = 0; i <= 210; i++) {
    const angle = i / 2;
    const { endA, endB } = hingePose(angle);
    expect(doorClearsSide(angle)).toBe(true);
    expect(Math.hypot(endA[0] - baseA[0], endA[1] - baseA[1])).toBeCloseTo(hinge.length[0] ?? 0, 9);
    expect(Math.hypot(endB[0] - baseB[0], endB[1] - baseB[1])).toBeCloseTo(hinge.length[1] ?? 0, 9);
    const left = doorTransform("left", angle);
    const right = doorTransform("right", angle);
    expect(left.position[0]).toBeCloseTo(-right.position[0], 9);
    expect(left.position[2]).toBeCloseTo(right.position[2], 9);
  }
});

test("the drawer boxes leave the concealed runner clearance", () => {
  expect(cabinet.opening - (cabinet.drawerWidth - 2 * cabinet.drawerSide)).toBeCloseTo(0.042, 8);
  expect((cabinet.opening - cabinet.drawerWidth) / 2).toBeCloseTo(0.006, 8);
  expect(cabinet.drawerTravel).toBeCloseTo(0.5334, 8);
  const root = buildCabinet();
  expect(root.getObjectByName("Upper intermediate runner")).toBeDefined();
  expect(root.getObjectByName("Lower intermediate runner")).toBeDefined();
});

test("the camera travels forward on one uninterrupted arc through the opening sequence", () => {
  expect(continuousFilm.shots).toHaveLength(1);
  expect(continuousFilm.frames).toBe(360);
  let previous: Vector3 | undefined;
  let previousAngle = -Infinity;
  let previousSpeed: number | undefined;
  for (let frame = 0; frame < continuousFilm.frames; frame++) {
    const [layer] = layersAt(continuousFilm, frame);
    if (!layer) throw new Error("Missing camera at frame " + frame);
    const eye = new Vector3(...read(layer.shot.camera.props.at, layer));
    const angle = Math.atan2(eye.x, eye.z);
    expect(angle).toBeGreaterThan(previousAngle);
    if (previous) {
      const speed = eye.distanceTo(previous);
      expect(speed).toBeLessThan(0.017);
      if (previousSpeed !== undefined) expect(Math.abs(speed - previousSpeed)).toBeLessThan(0.0002);
      previousSpeed = speed;
    }
    previousAngle = angle;
    previous = eye;
  }
});

test("doors and drawers open continuously and hold their positions for the final pass", () => {
  const shot = continuousFilm.shots[0];
  const model = shot?.objects.find(node => node.kind === "model");
  if (!model) throw new Error("Missing cabinet");
  for (const [name, fullTravel] of [
    ["Left door", 103], ["Right door", 101],
    ["Upper drawer", 0.98 * cabinet.drawerTravel], ["Lower drawer", 0.73 * cabinet.drawerTravel],
  ] satisfies [string, number][]) {
    const part = children(model.props.children).find(node => node.kind === "part" && node.props.names.includes(name));
    if (part?.kind !== "part") throw new Error("Missing " + name);
    let previous = 0;
    for (let frame = 0; frame < continuousFilm.frames; frame++) {
      const [beat] = layersAt(continuousFilm, frame);
      if (!beat) throw new Error("Missing clock");
      const travel = part.props.rotation ? Math.abs(read(part.props.rotation, beat)[1])
        : read(part.props.position ?? [0, 0, 0], beat)[2];
      const fraction = travel / fullTravel;
      expect(fraction).toBeGreaterThanOrEqual(previous - 1e-9);
      expect(fraction - previous).toBeLessThan(0.02);
      if (frame === 0) expect(fraction).toBeCloseTo(0);
      if (frame >= 310) expect(fraction).toBeCloseTo(1);
      previous = fraction;
    }
  }
});
