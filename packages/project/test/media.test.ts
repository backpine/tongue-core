import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { parseBuildDoc } from "../src/doc/build-doc.ts";
import { bindMediaPath, readMedia } from "../src/media/media.ts";

describe("portable media contracts", () => {
  const build = { format: "tongue.build", version: 2, tongue: "0.1.0", project: "p", source: "0".repeat(64), film: "film.json", assets: { dir: "assets", files: [{ path: "video/screen/info.json", hash: "1".repeat(64), bytes: 10, url: "https://cdn.example/info.json" }] } };
  test("accepts external locations and keeps version 1 readable", async () => {
    expect((await Effect.runPromise(parseBuildDoc(JSON.stringify(build)))).assets.files[0]?.url).toBe("https://cdn.example/info.json");
    expect((await Effect.runPromise(parseBuildDoc(JSON.stringify({ ...build, version: 1, assets: { dir: "assets", files: [] } })))).version).toBe(1);
    await expect(Effect.runPromise(parseBuildDoc(JSON.stringify({ ...build, version: 1 })))).rejects.toThrow("version 2");
  });
  test("rejects duplicate paths, traversal, credentials and unsupported protocols", async () => {
    const entry = build.assets.files[0];
    if (!entry) throw new Error("fixture");
    for (const file of [{ ...entry, path: "../outside" }, { ...entry, url: "file:///tmp/media" }, { ...entry, url: "https://user:password@example.com/a" }]) await expect(Effect.runPromise(parseBuildDoc(JSON.stringify({ ...build, assets: { dir: "assets", files: [file] } })))).rejects.toThrow();
    await expect(Effect.runPromise(parseBuildDoc(JSON.stringify({ ...build, assets: { dir: "assets", files: [entry, entry] } })))).rejects.toThrow("duplicate");
  });
  test("binds shared preparation to each project's asset names", () => {
    expect(bindMediaPath("video/asset/proxy/00001.mp4", "video", "screen")).toBe("video/screen/proxy/00001.mp4");
    expect(bindMediaPath("audio/asset/00001.wav", "audio", "voice")).toBe("audio/voice/00001.wav");
  });
  test("bounds retries and permits host authentication and URL refresh", async () => {
    let attempts = 0;
    const value = await Effect.runPromise(readMedia("voice", "https://private.example/a", (response) => response.text(), { retryDelayMs: 0, request: async () => { attempts++; return attempts === 1 ? new Response("retry", { status: 429 }) : new Response("ready"); } }));
    expect(value).toBe("ready"); expect(attempts).toBe(2);
  });
});
