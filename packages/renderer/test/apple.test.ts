// How Apple requests are classified and planned. The Metal export itself runs in
// packages/renderer-apple/test, on Apple silicon.
import { expect, test } from "bun:test";
import { Effect } from "effect";
import type { VideoOptions } from "@tongue-core/sdk";
import { Backend } from "../src/video/protocol.ts";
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

test("Apple H.264 quality selects only the native Apple encoder", () => {
  const modes: Array<"standard" | "maximum"> = ["standard", "maximum"];
  for (const appleH264Quality of modes) {
    expect(requiredBackend({ appleH264Quality })).toBe("apple");
    expect(requiredBackend({ appleH264Quality, encoder: "videotoolbox-h264", raster: "gpu" })).toBe("apple");
    expect(requiredBackend({ appleH264Quality, encoder: "videotoolbox-hevc" })).toBe("conflict");
    expect(requiredBackend({ appleH264Quality, encoder: "nvenc-h264" })).toBe("conflict");
    expect(requiredBackend({ appleH264Quality, raster: "wasm" })).toBe("conflict");
    expect(requiredBackend({ appleH264Quality, settings: { qp: 12 } })).toBe("conflict");
    expect(requiredBackend({ appleH264Quality, settings: { crf: 14 } })).toBe("conflict");
  }
});

test("Standard uses scaled output area and rate, independent of orientation, workers and AAC", () => {
  const plan = (width: number, height: number, fps: number, scale = 1, workers = 1) =>
    Effect.runSync(planExport({ width, height, fps, length: 360 },
      { appleH264Quality: "standard", scale, workers, audioBitrate: "256k" }, null, "apple"));
  const hd = plan(1920, 1080, 30);
  expect(hd.appleH264).toEqual({ quality: "standard", targetBps: 12_000_000 });
  expect(hd.bps).toBe(256000);
  expect(hd.qp).toBe(0);
  expect(plan(1080, 1920, 24, 1, 2).appleH264).toEqual(hd.appleH264);
  expect(plan(3840, 2160, 25, 0.5).appleH264).toEqual(hd.appleH264);
  const cases: Array<[number, number, number, number]> = [[128, 128, 30, 1], [1280, 720, 30, 7], [1920, 1080, 50, 18],
    [1920, 1080, 60, 18], [3840, 2160, 30, 34], [2160, 3840, 60, 51]];
  for (const [w, h, fps, mbps] of cases) {
    expect(plan(w, h, fps).appleH264).toEqual({ quality: "standard", targetBps: mbps * 1_000_000 });
  }
});

test("omitting Apple quality preserves Maximum and leaves other codecs alone", () => {
  const timeline = { width: 1920, height: 1080, fps: 30, length: 180 };
  const plan = (options: VideoOptions, backend: Backend = "apple") => planExport(timeline, options, null, backend);
  const old = Effect.runSync(plan({}));
  expect(old.appleH264).toEqual({ quality: "maximum" });
  expect(Effect.runSync(plan({ appleH264Quality: "maximum" }))).toEqual(old);
  expect(Effect.runSync(plan({ encoder: "videotoolbox-hevc" })).appleH264).toBeUndefined();
  const standard: VideoOptions = { appleH264Quality: "standard" };
  for (const backend of Backend.literals) {
    if (backend === "apple") continue;
    expect(Effect.runSync(plan({}, backend)).appleH264).toBeUndefined();
    expect(Effect.runSync(Effect.flip(plan(standard, backend)))._tag).toBe("InvalidRequest");
  }
  expect(Effect.runSync(Effect.flip(plan({ ...standard, encoder: "videotoolbox-hevc" })))._tag).toBe("InvalidRequest");
  expect(Effect.runSync(Effect.flip(plan({ ...standard, settings: { qp: 1 } })))._tag).toBe("InvalidRequest");
});
