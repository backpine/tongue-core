import { describe, expect, test } from "bun:test";
import { DoubleSide, Mesh, MeshBasicMaterial, Raycaster, Vector3 } from "three";
import { bottleSurfaces, liquidY, optical } from "../bottle/geometry.ts";

const material = new MeshBasicMaterial({ side: DoubleSide });
const surfaces = bottleSurfaces().slice(0, 4).map(({ name, geometry }) => {
  const mesh = new Mesh(geometry, material);
  mesh.name = name;
  return mesh;
});

function rayAt(y: number, angle: number) {
  const direction = new Vector3(-Math.sin(angle), 0, -Math.cos(angle));
  const origin = direction.clone().multiplyScalar(-0.15).add(new Vector3(0.0023, y, 0.0011));
  const hits = new Raycaster(origin, direction).intersectObjects(surfaces);
  return hits.map(hit => ({ surface: hit.object.name, distance: hit.distance,
    entering: (hit.face?.normal.dot(direction) ?? 0) < 0 }));
}

describe("Matrix Support optical mesh", () => {
  test("glass surfaces face the right media above and below the liquid", () => {
    const airPath = ["Glass exterior", "Glass cavity", "Glass cavity", "Glass exterior"];
    const liquidPath = ["Glass exterior", "Glass against liquid", "Glass against liquid", "Glass exterior"];
    for (const angle of [0.08, 0.83, 1.68, 2.75, 3.7, 5.1]) {
      const wet = rayAt(0.031, angle);
      const dry = rayAt(0.059, angle);
      expect(wet.map(hit => hit.surface)).toEqual(liquidPath);
      expect(dry.map(hit => hit.surface)).toEqual(airPath);
      expect(wet.map(hit => hit.entering)).toEqual([true, false, true, false]);
      expect(dry.map(hit => hit.entering)).toEqual([true, false, true, false]);
      const [first, second] = wet;
      if (!first || !second) throw new Error("Missing glass wall");
      expect(second.distance - first.distance).toBeGreaterThan(0.0014);
      expect(second.distance - first.distance).toBeLessThan(0.0019);
    }
  });

  test("the meniscus meets the continuous wall between the two media", () => {
    const meniscus = surfaces.find(surface => surface.name === "Liquid meniscus");
    if (!meniscus) throw new Error("Missing liquid surface");
    const hits = new Raycaster(new Vector3(0.0031, 0.065, -0.002), new Vector3(0, -1, 0)).intersectObject(meniscus);
    const [top] = hits;
    if (!top) throw new Error("Liquid surface is open");
    expect(top.point.y).toBeCloseTo(liquidY / 1000, 6);
    expect(top.face?.normal.y).toBeGreaterThan(0.99);
    expect(optical.glassIor).toBeGreaterThan(optical.fillIor);
  });
});
