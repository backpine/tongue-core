import { expect, test } from "bun:test";
import { Vector3 } from "three";
import { cabinet } from "../pantry/dimensions.ts";
import { fps, frames, pose, screen, wallZ } from "../pantry/installed/motion.ts";

test("the installed camera advances smoothly across every room cut and drawer opening", () => {
  let previous = pose(0);
  let previousStep = 0;
  const anchor = new Vector3(cabinet.width / 2, cabinet.height / 2, wallZ);
  for (let frame = 1; frame < frames; frame++) {
    const current = pose(frame);
    const a = screen(anchor, previous.camera, 1080, 1350);
    const b = screen(anchor, current.camera, 1080, 1350);
    const step = Math.hypot((a[0] ?? 0) - (b[0] ?? 0), (a[1] ?? 0) - (b[1] ?? 0));
    expect(step).toBeGreaterThan(0);
    expect(step).toBeLessThan(3);
    if (frame > 1) expect(Math.abs(step - previousStep)).toBeLessThan(0.02);
    for (const component of ["left", "right", "upper", "lower"] satisfies (keyof typeof current)[]) {
      expect(current[component]).toBeGreaterThanOrEqual(previous[component]);
    }
    previousStep = step;
    previous = current;
  }
  expect(pose(0).left).toBe(0);
  expect(pose(0).upper).toBe(0);
  expect(pose(fps * 11).lower).toBeCloseTo(0.66, 6);
  expect(pose(fps * 11).upper).toBeCloseTo(0.86, 6);
  expect(wallZ).toBe(-cabinet.depth / 2);
});
