import { expect, test } from "bun:test";
import { frameAtSeconds, parseVideoInfo } from "../src/index.ts";

test("variable-rate video keeps moving after the last coded picture index", () => {
  const facts = { width: 160, height: 90, duration: 2, frames: 40, fps: 30 };
  const proxy = { codec: "avc1", width: 160, height: 90, segments: [{ first: 0, frames: 30 }, { first: 30, frames: 30 }] };
  const parse = (value: unknown) => parseVideoInfo(new TextEncoder().encode(JSON.stringify(value)), "dial");
  const info = parse({ ...facts, proxy });
  expect(frameAtSeconds(info, 1.8)).toBe(54);
  expect(frameAtSeconds(info, 2)).toBe(59);
  expect(frameAtSeconds(parse(facts), 2)).toBe(39);
  expect(frameAtSeconds(parse({ ...facts, duration: 3, proxy }), 3)).toBe(59);
});
