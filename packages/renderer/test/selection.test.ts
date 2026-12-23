import { expect, test } from "bun:test";
import { join } from "node:path";
import { Effect, FileSystem } from "effect";
import { BackendUnavailable, legacyRenderer, openFilm, RenderFailure, TongueServices, type RendererProvider } from "@tongue-core/sdk";
import type { Preparation } from "@tongue-core/sdk/renderer";
import { nativeRenderer, requiredBackend, type Machine, type NativeOptions } from "../src/native.ts";
import type { Backend } from "../src/video/protocol.ts";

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

/** A machine where only these backends qualify. `probed` lists the ones selection tried, in order.
 *  Rendering fails with the backend's name, to show which provider got the export. */
function machine(platform: NodeJS.Platform, qualified: ReadonlyArray<Backend>) {
  const probed: Backend[] = [];
  const unused = () => Effect.die("Not part of selection");
  const backend = (name: Backend) => Effect.suspend(() => {
    probed.push(name);
    if (!qualified.includes(name)) return Effect.fail(new BackendUnavailable({ backend: name, message: name + " failed" }));
    const preparation: Preparation = { revision: name, inspect: unused, audio: unused, poster: unused, proxy: unused };
    const provider: RendererProvider = { ...legacyRenderer, id: name, native: true, gpuVideo: name !== "cpu", preparation,
      render: () => Effect.fail(new RenderFailure({ message: name })) };
    return Effect.succeed({ ...provider, outputs: undefined });
  });
  const host: Machine = {
    platform, arch: platform === "darwin" ? "arm64" : "x64",
    apple: () => backend("apple"), amd: () => backend("amd"), nvidia: () => backend("nvidia"), cpu: () => backend("cpu"),
  };
  return { host, probed };
}

async function select(platform: NodeJS.Platform, qualified: ReadonlyArray<Backend>, options: NativeOptions = {}) {
  const { host, probed } = machine(platform, qualified);
  const result = await Effect.runPromise(Effect.result(nativeRenderer(options, host)).pipe(Effect.provide(TongueServices.layer)));
  return result._tag === "Success"
    ? { id: result.success.id, probed, reason: result.success.fallbackReason }
    : { error: result.failure._tag, message: result.failure.message, probed };
}

test("automatic selection on Linux takes AMD, then NVIDIA, then software", async () => {
  expect(await select("linux", ["nvidia", "cpu"])).toEqual({ id: "nvidia", probed: ["amd", "nvidia"], reason: undefined });
  expect(await select("linux", ["amd", "cpu"])).toEqual({ id: "amd", probed: ["amd"], reason: undefined });
  // With both, AMD keeps its place and NVIDIA is never probed.
  expect(await select("linux", ["amd", "nvidia", "cpu"])).toEqual({ id: "amd", probed: ["amd"], reason: undefined });
  // Neither present, or present and failing qualification: software, with both reasons.
  expect(await select("linux", ["cpu"])).toEqual({ id: "cpu", probed: ["amd", "nvidia", "cpu"], reason: "amd failed\nnvidia failed" });
});

test("a request for any GPU on Linux takes the first that qualifies and never software", async () => {
  const requests: ReadonlyArray<NativeOptions> = [{ hardwareDecode: true }, { video: { raster: "gpu" } }, { video: { settings: { qp: 12 } } }];
  for (const options of requests) {
    expect(await select("linux", ["nvidia", "cpu"], options)).toEqual({ id: "nvidia", probed: ["amd", "nvidia"], reason: undefined });
    expect(await select("linux", ["amd", "nvidia", "cpu"], options)).toEqual({ id: "amd", probed: ["amd"], reason: undefined });
    expect(await select("linux", ["cpu"], options))
      .toEqual({ error: "BackendUnavailable", message: "amd failed\nnvidia failed", probed: ["amd", "nvidia"] });
  }
});

test("renderer, device and encoder pins on Linux try only the backend they name", async () => {
  const pins: ReadonlyArray<readonly [Backend, NativeOptions]> = [
    ["amd", { renderer: "amd" }],
    ["amd", { device: "/dev/dri/renderD128" }],
    ["amd", { device: "/dev/dri/renderD128", video: { settings: { qp: 12 } } }],
    ["amd", { video: { encoder: "vaapi-h264" } }],
    ["nvidia", { renderer: "nvidia" }],
    ["nvidia", { device: "0000:01:00.0" }],
    ["nvidia", { video: { encoder: "nvenc-hevc" } }],
    ["cpu", { renderer: "cpu" }],
    ["cpu", { video: { encoder: "x264" } }],
  ];
  for (const [name, options] of pins) {
    expect(await select("linux", ["amd", "nvidia", "cpu"], options)).toEqual({ id: name, probed: [name], reason: undefined });
    expect(await select("linux", [], options)).toEqual({ error: "BackendUnavailable", message: name + " failed", probed: [name] });
  }
});

test("Windows and Apple silicon try only their own backend", async () => {
  const hosts: ReadonlyArray<readonly [NodeJS.Platform, Backend]> = [["win32", "nvidia"], ["darwin", "apple"]];
  for (const [platform, name] of hosts) for (const options of [{}, { hardwareDecode: true }]) {
    expect(await select(platform, ["amd", "nvidia", "apple", "cpu"], options)).toEqual({ id: name, probed: [name], reason: undefined });
    expect(await select(platform, ["amd", "cpu"], options)).toEqual({ error: "BackendUnavailable", message: name + " failed", probed: [name] });
  }
});

test("exports outside the selected GPU's profile use software under that GPU's limits", () =>
  Effect.runPromise(Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const dir = yield* fs.makeTempDirectoryScoped({ directory: join(import.meta.dir, ".."), prefix: ".selection-" });
    const path = join(dir, "film.tsx");
    yield* fs.writeFileString(path, 'import { Clip, Film, scene, Stage, Track } from "@tongue-core/film";\n' +
      'const s=scene({name:"one",duration:60,render:()=><Stage/>}); export default <Film width={320} height={180} fps={30}><Track id="v"><Clip id="a" scene={s} props={{}}/></Track></Film>');
    const film = yield* openFilm(path);
    const exporter = Effect.fn(function* (gpu: Backend, workers: number) {
      const provider = yield* nativeRenderer({}, machine("linux", [gpu, "cpu"]).host);
      const result = yield* Effect.result(provider.render(film, { workers }, () => Effect.void));
      return result._tag === "Failure" ? result.failure.message : undefined;
    });
    // NVIDIA exports with up to two workers, AMD with up to four.
    expect(yield* exporter("nvidia", 2)).toBe("nvidia");
    expect(yield* exporter("nvidia", 3)).toBe("cpu");
    expect(yield* exporter("amd", 3)).toBe("amd");
    expect(yield* exporter("amd", 5)).toBe("cpu");
  }).pipe(Effect.scoped, Effect.provide(TongueServices.layer))));
