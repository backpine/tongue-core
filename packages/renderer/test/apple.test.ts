// How Apple requests are classified and planned. The Metal export itself runs in
// packages/renderer-apple/test, on Apple silicon.
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { requiredBackend } from "../src/native.ts";
import { planExport } from "../src/video/profile.ts";

test("Apple selection separates generic GPU requests from vendor pins", () => {
  expect(requiredBackend({ raster: "gpu" })).toBe("gpu");
  expect(requiredBackend({ encoder: "videotoolbox-hevc" })).toBe("apple");
  expect(requiredBackend({ encoder: "videotoolbox-h264", settings: { qp: 14 } })).toBe("conflict");
  expect(requiredBackend({ raster: "gpu", encoder: "x264" })).toBe("conflict");
  const timeline = { width: 1080, height: 1920, fps: 30, length: 120 };
  const run = (workers: number, available = 8192) => Effect.runSync(Effect.result(planExport(timeline,
    { workers, encoder: "videotoolbox-hevc" }, available, "apple")));
  expect(run(2)._tag).toBe("Success");
  expect(run(3)._tag).toBe("Failure");
  expect(run(2, 512)._tag).toBe("Failure");
});
