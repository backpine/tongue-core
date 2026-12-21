// Output cases shared by the planner and the hardware suite. Device tests
// exercise actual encoders. These cases also run on hosts without a GPU.
import { expect, test } from "bun:test";
import { Effect } from "effect";
import { supportsAMD } from "../src/gpu/output.ts";
import { proxySize } from "../src/video/prepare.ts";
import { planExport } from "../src/video/profile.ts";
import { selectPackage, type Catalog } from "../src/install.ts";
import { outputCases } from "./output-cases.ts";

const film = { width: 1920, height: 1080, fps: 30, length: 600 };
for (const { width, height, fps } of outputCases) {
  test("native output " + width + "×" + height + " at " + fps, () => {
    for (const hevc of [false, true]) {
      expect(supportsAMD({ width, height }, fps, hevc)).toBe(true);
      const result = Effect.runSync(planExport({ ...film, width, height, fps },
        { encoder: hevc ? "vaapi-hevc" : "vaapi-h264" }, 8192, "amd"));
      expect(result).toMatchObject({ width, height, fps, gop: 2 * fps, raster: "gpu", codec: hevc ? "hevc" : "h264" });
    }
  });
}

test("selection applies codec-specific device ceilings after scaling", () => {
  const limits = { h264: { width: 4096, height: 2160 }, hevc: { width: 1920, height: 1088 } };
  const size = { width: 3840, height: 2160 };
  expect(supportsAMD(size, 30, false, limits)).toBe(true);
  expect(supportsAMD(size, 30, true, limits)).toBe(false);
  expect(supportsAMD({ width: 2160, height: 3840 }, 30, false, limits)).toBe(false);
  expect(Effect.runSync(planExport(film, { scale: 2 }, 8192, "amd"))).toMatchObject(size);
  expect(Effect.runSync(Effect.isFailure(planExport(film, { scale: 2, encoder: "vaapi-hevc" }, 8192, "amd", [], 8, limits)))).toBe(true);
});

test("reject invalid visible sizes, rates and frame budgets before opening an encoder", () => {
  for (const [width = 0, height = 0] of [[126, 512], [128, 126], [999, 500], [512, 511], [4098, 128], [256, 4098], [4096, 4096]]) {
    expect(supportsAMD({ width, height }, 30, false)).toBe(false);
  }
  for (const fps of [0, 23.976, 29.97, 48, 120])
    expect(Effect.runSync(Effect.isFailure(planExport({ ...film, fps }, {}, 8192, "amd")))).toBe(true);
});

test("large inputs and output reserve surfaces and reduce concurrency under memory pressure", () => {
  const uhd = { ...film, width: 3840, height: 2160 };
  const inputs = [3840 * 2160, 2160 * 3840];
  const small = Effect.runSync(planExport(film, {}, 4096, "amd", [], 16));
  const large = Effect.runSync(planExport(uhd, {}, 4096, "amd", inputs, 16));
  expect(small.workers).toBe(2);
  expect(large.workers).toBe(1);
  expect(large.budget.limit).toBe("memory");
  expect(large.budgetMiB).toBeGreaterThan(small.budgetMiB);
  expect(large.perWorker).toBeGreaterThan(large.budgetMiB);
  expect(Effect.runSync(Effect.isFailure(planExport(uhd, { workers: 2 }, 4096, "amd", inputs, 16)))).toBe(true);
});

test("a new host selects only AMD backends with the expanded output entry points", () => {
  const old: typeof Catalog.Type.packages[number] = {
    name: "@tongue-core/renderer-amd", os: [process.platform], cpu: [process.arch], version: "0.1.0-rc.15",
    tongue: { backend: "amd", api: 1, render: 1, media: 1 }, file: "amd.tgz", sha256: "", manifest: "",
  };
  const current = { ...old, version: "0.1.0-rc.16", tongue: { ...old.tongue, output: 2 } };
  expect(selectPackage({ format: 1, packages: [old] }, "amd")).toBeUndefined();
  expect(selectPackage({ format: 1, packages: [current, old] }, "amd")).toEqual(current);
});

test("AMD proxies preserve wide and tall geometry at the minimum encoder size", () => {
  for (const size of [{ width: 128, height: 4096 }, { width: 4096, height: 128 }, { width: 1002, height: 778 }])
    expect(proxySize({ ...size, fps: 30 }, "amd")).toEqual(size);
  expect(proxySize({ width: 1080, height: 1920, fps: 30 }, "amd")).toEqual({ width: 720, height: 1280 });
  expect(proxySize({ width: 128, height: 4096, fps: 30, alpha: "vp9" }, "amd")?.height).toBeLessThanOrEqual(2048);
});

test("NVIDIA applies per-codec limits after scaling and budgets two workers", () => {
  const caps = {
    h264: { width: 4096, height: 4096, minWidth: 145, minHeight: 49 },
    hevc: { width: 8192, height: 8192, minWidth: 144, minHeight: 144 },
  };
  const small = { ...film, width: 288, height: 288 };
  expect(Effect.runSync(Effect.isFailure(planExport(small, { scale: 0.5 }, null, "nvidia", [], 8, caps)))).toBe(true);
  expect(Effect.runSync(planExport(small, { scale: 0.5, encoder: "nvenc-hevc" }, null, "nvidia", [], 8, caps)))
    .toMatchObject({ width: 144, height: 144, codec: "hevc", raster: "gpu", encoder: "nvenc-hevc qp 12" });
  expect(proxySize({ width: 128, height: 720, fps: 30 }, "nvidia", caps.h264)?.width).toBe(146);
  expect(Effect.runSync(planExport(film, { workers: 2, settings: { qp: 8 } }, 8192, "nvidia")))
    .toMatchObject({ workers: 2, codec: "h264", encoder: "nvenc-h264 qp 8" });
  for (const options of [{ workers: 3 }, { settings: { qp: 52 } }, { scale: 3 }])
    expect(Effect.runSync(Effect.isFailure(planExport(film, options, null, "nvidia")))).toBe(true);
  expect(Effect.runSync(Effect.isFailure(planExport(film, { workers: 2 }, 2048, "nvidia")))).toBe(true);
});
