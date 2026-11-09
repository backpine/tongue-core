import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { acquireMedia } from "../src/media/cache.ts";

const root = await mkdtemp(join(tmpdir(), "tongue-media-cache-"));
afterAll(() => rm(root, { recursive: true, force: true }));
const bytes = new TextEncoder().encode("immutable footage");
const hash = new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const options = (name: string) => ({ cacheDir: join(root, name), retryDelayMs: 1 });

describe("remote media cache", () => {
  test("rejects invalid hashes before touching cache paths", async () => {
    const error = await Effect.runPromise(Effect.flip(acquireMedia("a", "https://media.example/a", "../../outside", options("invalid-hash"))));
    expect(error).toMatchObject({ reason: "invalid", retryable: false });
    expect(await Bun.file(join(root, "outside")).exists()).toBe(false);
  });
  test("coalesces pinned concurrent downloads, verifies bytes, and works offline", async () => {
    let requests = 0;
    const config = { ...options("shared"), request: async () => { requests++; return new Response(bytes); } };
    const results = await Effect.runPromise(Effect.all(Array.from({ length: 8 }, () => acquireMedia("screen", "https://media.example/screen.mp4", hash, config)), { concurrency: "unbounded" }));
    expect(requests).toBe(1);
    expect(new Set(results.map((item) => item.file)).size).toBe(1);
    expect(await readFile(results[0]?.file ?? "")).toEqual(Buffer.from(bytes));
    await Effect.runPromise(acquireMedia("screen", "https://offline.example/screen", hash, { ...config, request: async () => { throw new Error("offline"); } }));
  });

  test("retries transient HTTP failures and interrupted bodies, and never caches partial content", async () => {
    let attempts = 0;
    const config = { ...options("retry"), request: async () => {
      attempts++;
      if (attempts === 1) return new Response("busy", { status: 503 });
      if (attempts === 2) return new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(bytes.subarray(0, 4)); controller.error(new Error("connection reset")); } }));
      return new Response(bytes);
    } };
    const result = await Effect.runPromise(acquireMedia("screen", "https://media.example/retry", hash, config));
    expect(result.hash).toBe(hash);
    expect(attempts).toBe(3);
    expect(await readdir(join(config.cacheDir, "originals"))).toEqual([hash]);
  });

  test("fails permanent HTTP errors and hash mismatches without retrying", async () => {
    for (const status of [401, 403, 404]) {
      let attempts = 0;
      const error = await Effect.runPromise(Effect.flip(acquireMedia("camera", "https://media.example/missing", hash, { ...options(`http${status}`), request: async () => { attempts++; return new Response("no", { status }); } })));
      expect(error).toMatchObject({ _tag: "MediaFailure", reason: "http", status, retryable: false });
      expect(attempts).toBe(1);
    }
    const config = options("integrity");
    const error = await Effect.runPromise(Effect.flip(acquireMedia("camera", "https://media.example/corrupt", "0".repeat(64), { ...config, request: async () => new Response(bytes) })));
    expect(error).toMatchObject({ reason: "integrity", retryable: false });
    expect(await readdir(join(config.cacheDir, "originals"))).toEqual([]);
  });

  test("detects and repairs corrupted cache entries", async () => {
    let requests = 0;
    const config = { ...options("corruption"), request: async () => { requests++; return new Response(bytes); } };
    const first = await Effect.runPromise(acquireMedia("screen", "https://media.example/a", hash, config));
    await writeFile(first.file, new Uint8Array(bytes.length));
    const repaired = await Effect.runPromise(acquireMedia("screen", "https://media.example/a", hash, config));
    expect(await readFile(repaired.file)).toEqual(Buffer.from(bytes));
    expect(requests).toBe(2);
  });

  test("revalidates unpinned URLs and discovers replacement content", async () => {
    let body = bytes;
    let etag = '"one"';
    let transferred = 0;
    const config = { ...options("mutable"), request: async (_url: string, _signal: AbortSignal, headers?: Readonly<Record<string, string>>) => {
      if (headers?.["if-none-match"] === etag) return new Response(null, { status: 304 });
      transferred++; return new Response(body, { headers: { etag } });
    } };
    const a = await Effect.runPromise(acquireMedia("a", "https://media.example/mutable", undefined, config));
    const b = await Effect.runPromise(acquireMedia("b", "https://media.example/mutable", undefined, config));
    expect(a.hash).toBe(b.hash); expect(transferred).toBe(1);
    body = new TextEncoder().encode("new version"); etag = '"two"';
    const c = await Effect.runPromise(acquireMedia("c", "https://media.example/mutable", undefined, config));
    expect(c.hash).not.toBe(a.hash); expect(transferred).toBe(2);
  });

  test("timeouts abort streaming bodies and remove partial files", async () => {
    const server = Bun.serve({ port: 0, fetch() { return new Response(new ReadableStream<Uint8Array>({ start(controller) { controller.enqueue(new Uint8Array(1024)); } })); } });
    const config = { ...options("timeout"), timeoutMs: 30, retries: 0 };
    try {
      const failure = await Effect.runPromise(Effect.flip(acquireMedia("screen", server.url.href, hash, config)));
      expect(failure).toMatchObject({ reason: "network" });
      expect(await readdir(join(config.cacheDir, "originals"))).toEqual([]);
    } finally { server.stop(true); }
  });
});
