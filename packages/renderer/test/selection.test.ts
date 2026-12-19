import { expect, test } from "bun:test";
import { Effect } from "effect";
import { TongueServices } from "@tongue-core/sdk";
import { nativeRenderer, requiredBackend } from "../src/native.ts";

test("selection respects explicit raster, quality and encoder requirements", () => {
  expect(requiredBackend({ encoder: "auto", raster: "auto", settings: {} })).toBe("auto");
  expect(requiredBackend({ encoder: "x265" })).toBe("cpu");
  expect(requiredBackend({ settings: { crf: 0 } })).toBe("cpu");
  expect(requiredBackend({ encoder: "vaapi-h264" })).toBe("amd");
  expect(requiredBackend({ settings: { qp: 12 } })).toBe("gpu");
  expect(requiredBackend({ encoder: "nvenc-h264" })).toBe("nvidia");
  expect(requiredBackend({ encoder: "nvenc-hevc", settings: { qp: 12 } })).toBe("nvidia");
  expect(requiredBackend({ raster: "gpu", encoder: "x264" })).toBe("conflict");
  expect(requiredBackend({ raster: "wasm", settings: { qp: 12 } })).toBe("conflict");
});

test("pinning an absent node cannot silently enable software or FFmpeg", () =>
  Effect.runPromise(Effect.gen(function* () {
    const modes: ReadonlyArray<"auto" | "amd" | "cpu"> = ["auto", "amd", "cpu"];
    for (const renderer of modes) {
      const request = nativeRenderer({ renderer, device: "/dev/dri/missing" });
      const result = yield* Effect.result(request);
      expect(result._tag).toBe("Failure");
      if (result._tag === "Failure") expect(result.failure._tag).toBe(renderer === "cpu" ? "InvalidRequest" : "BackendUnavailable");
    }
  }).pipe(Effect.provide(TongueServices.layer))));

test("NVIDIA pins reject incompatible requests before discovery", () =>
  Effect.runPromise(Effect.gen(function* () {
    const requests = [
      nativeRenderer({ renderer: "nvidia", video: { encoder: "vaapi-h264" } }),
      nativeRenderer({ renderer: "amd", video: { encoder: "nvenc-hevc" } }),
      nativeRenderer({ renderer: "nvidia", video: { raster: "wasm" } }),
      nativeRenderer({ renderer: "cpu", device: "0000:01:00.0" }),
    ];
    for (const request of requests) {
      const result = yield* Effect.result(request);
      expect(result._tag === "Failure" && result.failure._tag).toBe("InvalidRequest");
    }
    const missing = yield* Effect.result(nativeRenderer({ renderer: "nvidia", device: "missing" }));
    expect(missing._tag === "Failure" && missing.failure._tag).toBe("BackendUnavailable");
  }).pipe(Effect.provide(TongueServices.layer))));
