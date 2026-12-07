import { expect, test } from "bun:test";
import { environment } from "../src/assets.ts";
import { Camera, Film, Look, Shot } from "../src/markup.ts";
import { keys, linear } from "../src/motion.ts";
import { layersAt, planFilm } from "../src/plan.ts";

const camera = Camera({ at: [0, 1, 5], target: [0, 1, 0] });
const look = Look({ environment: environment("softbox"), backdrop: "#ffeedd", floor: "#aabbcc" });

test("a dissolve overlaps two local shot clocks and preserves the last frame", () => {
  const plan = planFilm(Film({ id: "test", title: "Test", width: 1920, height: 1080, children: [
    Shot({ id: "first", seconds: 2, children: [camera, look] }),
    Shot({ id: "second", seconds: 2, dissolve: 0.4, children: [camera, look] }),
  ] }));
  expect(plan.frames).toBe(108);
  expect(layersAt(plan, 47).map(layer => layer.shot.id)).toEqual(["first"]);
  const layers = layersAt(plan, 48);
  expect(layers.map(layer => layer.sec)).toEqual([48 / 30, 0]);
  expect(layers[1]?.opacity).toBeGreaterThan(0);
  expect(layers[1]?.opacity).toBeLessThan(1);
  expect(layersAt(plan, 107).map(layer => layer.progress)).toEqual([1]);
});

test("a middle shot cannot overlap both its neighbors at once", () => {
  expect(() => planFilm(Film({ id: "test", title: "Test", width: 1920, height: 1080, children: [
    Shot({ id: "first", seconds: 2, children: [camera, look] }),
    Shot({ id: "second", seconds: 1, dissolve: 0.6, children: [camera, look] }),
    Shot({ id: "third", seconds: 1, dissolve: 0.5, children: [camera, look] }),
  ] }))).toThrow("third has an invalid duration or dissolve");
});

test("keyframed motion has the same value when sampled backwards or out of order", () => {
  const value = keys([0, 9], [2, 1, linear], [3, 4]);
  expect([4, 1, -1, 1, 2].map(sec => value({ sec, progress: 0 }))).toEqual([4, 5, 9, 5, 1]);
  expect(() => keys([0, 2], [0, 9])).toThrow("strictly increasing");
});
