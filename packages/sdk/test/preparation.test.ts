import { expect, test } from "bun:test";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { Effect } from "effect";
import { BunServices } from "@effect/platform-bun";
import { video } from "@tongue-core/film";
import { importedPath, videoPosterPath, decodeQoi } from "@tongue-core/engine";
import { importRemoteAsset } from "../src/media/prepare.ts";
import { importLocalAssets } from "../src/import/local.ts";
import { MediaPreparation, type Preparation } from "../src/import/preparation.ts";
import { AssetFailure } from "../src/errors.ts";
import type { Project } from "../src/project.ts";

test("a device retry replaces the whole video and keeps strict and automatic caches separate", async () => {
  const root = mkdtempSync(join(tmpdir(), "tongue-retry-"));
  const assetsDir = join(root, "assets");
  const project: Project = { root, assetsDir, kind: "module", film: "", workDir: root, outDir: root };
  const asset = video("input.mp4");
  const output = join(assetsDir, importedPath(asset));
  const run = (provider: Preparation) => Effect.runPromise(importLocalAssets(project, [asset]).pipe(
    Effect.provideService(MediaPreparation, provider), Effect.provide(BunServices.layer)));
  const read = () => readFileSync(output, "utf8");
  const failure = new AssetFailure({ asset: asset.name, message: "device lost", deviceFailure: true });
  const fixture = (fps: number, revision: string, stage?: string): Preparation => ({
    revision,
    inspect: () => Effect.succeed({ duration: 5, video: { fps, frames: fps * 5, width: 32, height: 32 } }),
    audio: () => Effect.die("unexpected audio"),
    poster: () => stage === "poster" ? Effect.fail(failure) :
      Effect.succeed({ width: 32, height: 32, data: new Uint8Array(32 * 32 * 4).fill(fps) }),
    proxy: (_, __, dir) => stage === "proxy" ? Effect.fail(failure) : Effect.sync(() => {
      for (const i of [0, 1]) {
        const result = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i", "color=s=32x32:r=" + fps,
          "-frames:v", String(i ? (stage === "short" ? 1 : fps) : 4 * fps), "-c:v", "libx264", join(dir, "0000" + i + ".mp4")]);
        expect(result.exitCode).toBe(0);
      }
    }),
  });
  const check = (fps: number) => {
    expect(JSON.parse(read())).toMatchObject({ fps, frames: fps * 5, proxy: { segments: [
      { first: 0, frames: 4 * fps }, { first: 4 * fps, frames: fps },
    ] } });
    expect(decodeQoi(readFileSync(join(assetsDir, videoPosterPath(asset)))).data[0]).toBe(fps);
  };
  try {
    await Bun.write(join(root, asset.source), "fixture");
    for (const fps of [24, 30, 60]) for (const stage of ["poster", "proxy"]) {
      const id = fps + "-" + stage;
      const cpu = fixture(30, "cpu");
      const automatic = { ...fixture(fps, id, stage), fallback: () => Effect.succeed(cpu) };
      expect((await run(automatic)).imported).toHaveLength(1);
      check(30);
      expect((await run(automatic)).skipped).toHaveLength(1);
      expect((await run(fixture(fps, id))).imported).toHaveLength(1);
      check(fps);
      expect((await run(automatic)).skipped).toHaveLength(1);
    }
    const before = read();
    await expect(run({ ...fixture(24, "invalid", "short"), fallback: () => Effect.die("unexpected retry") })).rejects.toThrow("cover");
    expect(read()).toBe(before);
    expect(readdirSync(join(assetsDir, "video"))).toEqual([asset.name]);
    const server = Bun.serve({ port: 0, fetch: () => new Response("fixture") });
    try {
      const remote = { ...asset, source: server.url.href + "input.mp4" };
      const options = { cacheDir: join(root, "remote") };
      const generate = (producer: Preparation) => Effect.runPromise(importRemoteAsset(project, remote, options, false).pipe(
        Effect.provideService(MediaPreparation, producer), Effect.provide(BunServices.layer)));
      const automatic = { ...fixture(60, "gpu", "proxy"), fallback: () => Effect.succeed(fixture(30, "cpu")) };
      expect((await generate(automatic)).cached).toBe(false);
      check(30);
      expect((await generate(automatic)).cached).toBe(true);
      expect((await generate(fixture(60, "gpu"))).cached).toBe(false);
      check(60);
      expect((await generate(automatic)).cached).toBe(true);
    } finally { server.stop(true); }
  } finally { rmSync(root, { recursive: true, force: true }); }
}, 30_000);
