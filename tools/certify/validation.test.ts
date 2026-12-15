import { expect, test } from "bun:test";
import { checkPicture, checkSound, checkTimeline, pathProblems } from "./validation.ts";
import type { Studio } from "./bundle.ts";

const testCase: Studio = { id: "fixture", frames: 3, width: 8, height: 8, fps: 30, features: ["time"] };
test("duplicate picture with unchanged frame count and a bad PTS are different failures", () => {
  const good = new Uint8Array(288).fill(50, 96, 192).fill(90, 192);
  expect(checkPicture(testCase, good, good, "native").first).toBeNull();
  const duplicate = good.slice();
  duplicate.copyWithin(192, 96, 192);
  expect(checkPicture(testCase, good, duplicate, "native").first).toBe(2);
  expect(checkTimeline(testCase, [0, 512, 1024], "1/15360")).toBeUndefined();
  expect(checkTimeline(testCase, [0, 512, 512], "1/15360")).toContain("frame 2");
  expect(checkTimeline(testCase, [0, 512], "1/15360")).toBeDefined();
});
test("one altered channel, swapped chroma and a small missing foreground fail", () => {
  const a = new Uint8Array(128);
  a[1] = 96;
  const b = new Uint8Array(128);
  b[5] = 96;
  expect(checkSound(a, b).first).toBe(0);
  expect(checkSound(a, a).first).toBeNull();
  const original = new Uint8Array(288).fill(200, 64, 80);
  const swapped = new Uint8Array(288).fill(200, 80, 96);
  expect(checkPicture(testCase, original, swapped, "gpu").first).toBe(0);
  const bad = original.slice();
  bad[96] = 200;
  expect(checkPicture(testCase, original, bad, "gpu").first).toBe(1);
});
test("strict execution requires measured evidence and refuses hidden fallback", () => {
  const direct = { decoded: 3, encoded: 3, device: "/dev/dri/renderD128", retainedSurfaces: 0, hostFrames: 0, fallback: false };
  const log = 'execve("/bin/worker", ["worker"], 0) = 0\nopenat(AT_FDCWD, "/dev/dri/renderD128", O_RDONLY) = 3';
  expect(pathProblems(log, direct, 3)).toEqual([]);
  expect(pathProblems("", undefined, 3)).toContain("unverified");
  expect(pathProblems(log, { ...direct, retainedSurfaces: 1 }, 3)).toContain("retained surfaces");
  expect(pathProblems(log, { ...direct, device: "/dev/dri/renderD129" }, 3)).toContain("missing device open");
  expect(pathProblems(log, { ...direct, hostFrames: 1 }, 3)).toContain("host transfer");
  expect(pathProblems(log, { ...direct, fallback: true }, 3)).toContain("fallback");
  expect(pathProblems(log + '\nexecve("/bin/ffmpeg", [], 0)', direct, 3)).toContain("FFmpeg dependency");
  expect(pathProblems(log + '\nopenat(AT_FDCWD, "/lib/libavcodec.so.60", 0)', direct, 3)).toContain("FFmpeg dependency");
});

test("frame identity and opacity fail independently of reference equality", () => {
  for (const [id, issue] of [["clock", "binary frame ID"], ["black", "opacity"]]) {
    if (!id || !issue) throw new Error("missing test data");
    const frame = new Uint8Array(320 * 180 * 3 / 2).fill(235);
    const result = checkPicture({ ...testCase, id, width: 320, height: 180, frames: 1 }, frame, frame, "gpu");
    expect(result.errors).toEqual([issue]);
    expect(result.first).toBe(0);
  }
});
