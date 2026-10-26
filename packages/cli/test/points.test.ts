import { describe, expect, test } from "bun:test";
import { clipRange, every, parseFrame, parsePoint, PointError, spread, type Planned } from "../src/points.ts";

const plan: Planned = { fps: 30, length: 300, tracks: [{ clips: [{ id: "intro", start: 0, end: 100 }, { id: "site", start: 99.5, end: 300 }] }] };

describe("parsePoint", () => {
  test("frames, seconds, shares and the end", () => {
    expect(parsePoint("90", plan)).toBe(90);
    expect(parsePoint("3s", plan)).toBe(90);
    expect(parsePoint("2.5s", plan)).toBe(75);
    expect(parsePoint("50%", plan)).toBe(150);
    expect(parsePoint("end", plan)).toBe(300);
  });

  test("clips and points inside them", () => {
    expect(parsePoint("site", plan)).toBe(100);
    expect(parsePoint("site+30", plan)).toBe(130);
    expect(parsePoint("site+1s", plan)).toBe(130);
    expect(parsePoint("site+50%", plan)).toBe(200);
    expect(clipRange("intro", plan)).toEqual({ from: 0, to: 100 });
    expect(() => parsePoint("outro", plan)).toThrow('There is no clip "outro" in the film (clips: intro, site).');
    expect(() => parsePoint("site+soon", plan)).toThrow(/after "\+"/);
  });

  test("as a frame to draw, the film's end is its last frame, and past it says so", () => {
    expect(parseFrame("end", plan)).toBe(299);
    expect(parseFrame("100%", plan)).toBe(299);
    expect(parseFrame("10s", plan)).toBe(299);
    expect(parseFrame("site+30", plan)).toBe(130);
    expect(() => parseFrame("site+500", plan)).toThrow(`"site+500" is frame 600, past the film's last frame (299).`);
    expect(() => parseFrame("400", plan)).toThrow("Frame 400 is past the film's last frame (299).");
  });

  test("anything else says how to write it", () => {
    expect(() => parsePoint("3x", plan)).toThrow(PointError);
    expect(() => parsePoint("-4", plan)).toThrow(/write a frame/);
    expect(() => parsePoint("3x", plan)).toThrow(/a clip \(site, site\+30\)/);
    expect(() => parsePoint("4.5", plan)).toThrow(/write seconds as "4.5s"/);
  });
});

test("spread puts frames evenly from first to last", () => {
  expect(spread(300, 4)).toEqual([0, 100, 199, 299]);
  expect(spread(3, 8)).toEqual([0, 1, 2]);
  expect(spread(300, 1)).toEqual([0]);
});

test("every steps through the film and ends on its last frame", () => {
  expect(every(10, 4)).toEqual([0, 4, 8, 9]);
  expect(every(9, 4)).toEqual([0, 4, 8]);
});
