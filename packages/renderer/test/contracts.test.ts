import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ENCODER_NAMES } from "@tongue-core/sdk";
import { Schema } from "effect";
import { backends, codecs, outputIssue, packageName, type Definition } from "../src/backends/definitions.ts";
import { Backend, BACKEND_API } from "../src/video/protocol.ts";
import { BackendManifest } from "../src/install.ts";
import { gpu, capabilities, deviceMetrics, uploads } from "../src/gpu/layout.ts";
import { requiredBackend } from "../src/native.ts";

const root = join(import.meta.dir, "../../..");
test("NVIDIA ships a separate package for Windows x64", () => {
  expect(packageName("nvidia", "linux")).toBe("@tongue-core/renderer-nvidia");
  expect(packageName("nvidia", "win32")).toBe("@tongue-core/renderer-nvidia-win32-x64");
  expect(packageName("amd", "win32")).toBe("@tongue-core/renderer-amd");
});

test("every device package matches the planner, selector and SDK choices", () => {
  for (const backend of Backend.literals) {
    const definition = backends[backend];
    const source = readFileSync(join(root, "packages", packageName(backend).replace("@tongue-core/", ""), "package.json"), "utf8");
    const manifest = Schema.decodeUnknownSync(Schema.fromJsonString(BackendManifest))(source);
    expect(manifest.name).toBe(packageName(backend));
    expect(manifest.tongue.backend).toBe(backend);
    expect(manifest.tongue.output).toBe(definition.output);
    expect(manifest.tongue.capabilities).toBe(definition.capabilities);
    if (definition.capabilities) expect(definition.capabilities).toBe(gpu.CAPS_VERSION);
    expect(manifest.tongue.api).toBe(BACKEND_API);
    expect(manifest.os[0] + "-" + manifest.cpu[0]).toBe(definition.host);
    for (const file of definition.libraries) expect(source).toContain("target/bin/" + file);
    for (const codec of codecs(definition)) {
      const encoder = definition.encoders[codec];
      if (!encoder) throw new Error("Missing encoder");
      expect(ENCODER_NAMES).toContain(encoder);
      expect(requiredBackend({ encoder })).toBe(backend);
    }
  }
});

test("a single-codec adapter declares its own geometry and concurrency", () => {
  const h264: Definition = { ...backends.amd, maxWorkers: 1, encoders: { h264: "vaapi-h264" },
    supports: ({ width }) => width <= 640 };
  const size = { width: 640, height: 360 };
  expect(codecs(h264)).toEqual(["h264"]);
  expect(outputIssue(h264, size, 30, "h264", 1)).toBeUndefined();
  expect(outputIssue(h264, size, 30, "hevc", 1)?.kind).toBe("codec");
  expect(outputIssue(h264, size, 30, "h264", 2)?.kind).toBe("workers");
  expect(outputIssue(h264, { ...size, width: 642 }, 30, "h264", 1)?.kind).toBe("geometry");
  expect(outputIssue(backends.amd, size, 30, "hevc", 1, { h264: size })?.kind).toBe("codec");
});

test("GPU ABI offsets, buffer sizes and versions match the native header", () => {
  const header = readFileSync(join(root, "native/include/gpu.h"), "utf8");
  const fields = Array.from(header.matchAll(/GPU_(\w+) = (\d+)/g), match => [match[1], Number(match[2])]);
  expect(Object.fromEntries(fields)).toEqual(gpu);
  expect(gpu.API).toEqual(BACKEND_API);
  expect(() => deviceMetrics(new Uint32Array(10))).toThrow();
  expect(() => capabilities(new Uint32Array(4))).toThrow();
  expect(() => capabilities(new Uint32Array(8))).toThrow();
  expect(capabilities(Uint32Array.from([4096, 2160, 0, 0, 0, 0, 0, 0])).encodeLimit.minWidth).toBe(128);
  expect(capabilities(Uint32Array.from([4096, 2160, 145, 63, 128, 128, 8192, 8192])).vp9Limit)
    .toEqual({ width: 8192, height: 8192, minWidth: 128, minHeight: 128 });
  expect(uploads(true, 2, 9)).toEqual({ cpuVp9Frames: 2, softwareVideoFrames: 9,
    videoUploads: [{ reason: "vp9-below-decoder-minimum", frames: 2 }] });
  expect(uploads(false, 0)).toEqual({ softwareVideoFrames: 0, videoUploads: [] });
});

test("the Metal generator consumes each shared shader section", () => {
  const generated = Bun.spawnSync([process.execPath, join(root, "packages/renderer-apple/native/shader.ts")]);
  expect(generated.exitCode).toBe(0);
  const source = generated.stdout.toString();
  for (const marker of ["float2 applyInv(", "float expD(", "float4 evaluate() {"])
    expect(source.split(marker)).toHaveLength(2);
  expect(source).not.toMatch(/texelFetch|textureSize|outColor|DRAW_FUNCTIONS/);
});

test("hardware decode is independent of a hardware encoder pin", () => {
  expect(requiredBackend({ hardwareDecode: true })).toBe("gpu");
  expect(requiredBackend({ hardwareDecode: true, encoder: "x264" })).toBe("conflict");
  expect(requiredBackend({ hardwareDecode: true, raster: "native" })).toBe("conflict");
  expect(requiredBackend({ hardwareDecode: true, encoder: "nvenc-h264" })).toBe("nvidia");
});
