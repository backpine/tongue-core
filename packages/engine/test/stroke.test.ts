import { describe, expect, test } from "bun:test";
import { flatten, strokeOutline, type StrokeOptions } from "../src/paint/stroke.ts";
import { parsePath } from "../src/style/svg.ts";
import type { PathVerb } from "../src/text/font-types.ts";

// Stroking is pure geometry: these check the polygons before any pixel is drawn.

const base: StrokeOptions = { width: 2, cap: "butt", join: "miter", trim: [0, 1] };
const out = (d: string, o: Partial<StrokeOptions> = {}) => strokeOutline(parsePath(d), { ...base, ...o }, 1);

/** Signed area of each polygon in a verb list. */
function areas(verbs: ReadonlyArray<PathVerb>): ReadonlyArray<number> {
  const list: Array<number> = [];
  let pts: Array<readonly [number, number]> = [];
  for (const v of verbs) {
    if (v.kind === "move") pts = [[v.x, v.y]];
    else if (v.kind === "line") pts.push([v.x, v.y]);
    else if (v.kind === "close") {
      let a = 0;
      pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]; if (q) a += p[0] * q[1] - q[0] * p[1]; });
      list.push(a / 2);
    }
  }
  return list;
}
const totalArea = (v: ReadonlyArray<PathVerb>) => areas(v).reduce((s, a) => s + a, 0);

describe("strokeOutline", () => {
  test("a straight line is a width × length rectangle", () => {
    expect(totalArea(out("M0 0H10"))).toBeCloseTo(20, 6);
  });

  test("every polygon winds the same way, so overlaps can't cancel", () => {
    for (const d of ["M0 0H10V10", "M10 0H0V10", "M0 0L10 10L20 0Z", "M0 0C10 0 10 10 0 10", "M0 0Q5 10 10 0"]) {
      const joins: ReadonlyArray<StrokeOptions["join"]> = ["miter", "round", "bevel"];
      for (const join of joins) {
        expect(areas(out(d, { join })).every((a) => a > 0)).toBe(true);
      }
    }
  });

  test("square caps add half a width at each end, round caps add disks, butt adds nothing", () => {
    expect(totalArea(out("M0 0H10", { cap: "square" }))).toBeCloseTo(24, 6);
    const round = totalArea(out("M0 0H10", { cap: "round" }));
    expect(round).toBeGreaterThan(20 + 2 * Math.PI * 0.9);
    expect(round).toBeLessThan(20 + 2 * Math.PI + 0.01);
  });

  test("trim draws that share of the length", () => {
    expect(totalArea(out("M0 0H10", { trim: [0, 0.5] }))).toBeCloseTo(10, 6);
    expect(totalArea(out("M0 0H10", { trim: [0.2, 0.6] }))).toBeCloseTo(8, 6);
  });

  test("trim runs across subpaths, in order", () => {
    // Two lines of 10: 75% is all of the first and half of the second.
    expect(totalArea(out("M0 0H10M0 5H10", { trim: [0, 0.75] }))).toBeCloseTo(30, 6);
  });

  test("trim of nothing draws nothing, and all of it is the whole line", () => {
    expect(out("M0 0H10", { trim: [0, 0] })).toEqual([]);
    expect(out("M0 0H10", { trim: [0.5, 0.5] })).toEqual([]);
    expect(totalArea(out("M0 0H10", { trim: [0, 1] }))).toBeCloseTo(20, 6);
    // Out of range is clamped, not an error: an animation may overshoot.
    expect(totalArea(out("M0 0H10", { trim: [-1, 2] }))).toBeCloseTo(20, 6);
  });

  test("a closed path joins its last corner; an open one does not", () => {
    const closed = areas(out("M0 0H10V10H0Z")).length;
    const open = areas(out("M0 0H10V10H0")).length;
    expect(closed).toBeGreaterThan(open);
  });

  test("miter joins fall back to bevels past the limit", () => {
    const sharp = out("M0 0L100 0L0 1", { join: "miter" });
    const bevel = out("M0 0L100 0L0 1", { join: "bevel" });
    expect(sharp.length).toBe(bevel.length);
    const square = out("M0 0H10V10", { join: "miter" });
    expect(square.length).toBeGreaterThan(out("M0 0H10V10", { join: "bevel" }).length);
  });

  test("zero width draws nothing; a lone point draws only with round caps", () => {
    expect(out("M0 0H10", { width: 0 })).toEqual([]);
    expect(out("M5 5", { cap: "butt" })).toEqual([]);
  });
});

describe("flatten", () => {
  test("curves stay within tolerance of the true curve", () => {
    const [line] = flatten(parsePath("M0 0C0 55 45 100 100 100"), 0.1);
    expect(line).toBeDefined();
    for (const p of line?.points ?? []) {
      const r = Math.sqrt((p.x - 100) * (p.x - 100) + p.y * p.y);
      expect(Math.abs(r - 100)).toBeLessThan(0.1 + 0.05); // the control points approximate a quarter circle
    }
    expect((line?.points.length ?? 0)).toBeGreaterThan(8);
  });

  test("corners a curve flattens into are marked smooth; drawn corners aren't", () => {
    const [line] = flatten(parsePath("M0 0Q5 10 10 0L20 0"), 0.05);
    const points = line?.points ?? [];
    expect(points.some((p) => p.smooth)).toBe(true);
    expect(points[points.length - 1]?.smooth).toBe(false);
  });
});
