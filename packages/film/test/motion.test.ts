import { describe, expect, test } from "bun:test";
import { bezier, enter, math, springAt } from "@tongue-core/film";
import { easeOf, enterLength, enterPose, enterSpec, exitPose, exitSpec, mixPose, rest } from "@tongue-core/film/model";

describe("deterministic math", () => {
  test("agrees with the platform's Math to about 15 digits (it is deterministic, not identical)", () => {
    const close = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * 2e-15 + 1e-15;
    for (let i = -200; i <= 200; i++) {
      const x = i * 0.137;
      expect(close(math.sin(x), Math.sin(x))).toBe(true);
      expect(close(math.cos(x), Math.cos(x))).toBe(true);
      expect(close(math.exp(x / 10), Math.exp(x / 10))).toBe(true);
      if (x > 0) expect(close(math.log(x), Math.log(x))).toBe(true);
    }
    expect(math.pow(2, 10)).toBe(1024);
    expect(math.pow(9, 0.5)).toBeCloseTo(3, 14);
    expect(math.exp(800)).toBe(Infinity);
    expect(math.log(0)).toBe(-Infinity);
  });

  test("helpers", () => {
    expect(math.clamp(5, 0, 1)).toBe(1);
    expect(math.lerp(0, 10, 0.25)).toBe(2.5);
    expect(math.unlerp(10, 20, 15)).toBe(0.5);
    expect(math.unlerp(10, 10, 9)).toBe(0);
    expect(math.radians(180)).toBe(math.PI);
  });
});

describe("eases and springs", () => {
  test("named eases run 0 → 1, and bezier solves CSS curves", () => {
    const names: ReadonlyArray<"linear" | "glide" | "settle" | "snap" | "in" | "out" | "swift"> = ["linear", "glide", "settle", "snap", "in", "out", "swift"];
    for (const name of names) {
      const f = easeOf(name);
      expect(f(0)).toBeCloseTo(0, 9);
      expect(f(1)).toBeCloseTo(1, 9);
    }
    const ease = bezier(0.25, 0.1, 0.25, 1);
    expect(ease(0.5)).toBeCloseTo(0.8024, 3);
  });

  test("a spring is closed-form: any moment on its own, settling at 1", () => {
    const spring = { stiffness: 420, damping: 22 };
    expect(springAt(spring, 0)).toBe(0);
    expect(springAt(spring, 2)).toBeCloseTo(1, 4);
    expect(springAt(spring, 0.1)).toBe(springAt(spring, 0.1));
  });
});

describe("poses", () => {
  test("enter presets start away and come to rest", () => {
    const rise = enterSpec("rise");
    expect(enterPose(rise, -1, 30)).toMatchObject({ y: 26, opacity: 0 });
    expect(enterPose(rise, 100, 30)).toEqual(rest);
    const pop = enterSpec("pop");
    expect(enterLength(pop, 30)).toBeGreaterThan(5);
    expect(exitPose(exitSpec("fade"), 100).opacity).toBe(0);
    const custom = enter({ from: { x: -40 }, frames: 10, ease: "linear" });
    expect(enterPose(custom, 5, 30).x).toBe(-20);
  });

  test("mixing poses clamps what must not overshoot", () => {
    const mixed = mixPose(rest, { ...rest, opacity: 0, blur: 4 }, 1.4);
    expect(mixed.opacity).toBe(0);
    expect(mixed.blur).toBeCloseTo(5.6);
  });
});
