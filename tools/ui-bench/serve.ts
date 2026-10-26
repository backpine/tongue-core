// A static file server for the UI's checks and benchmarks, and for trying a build from somewhere
// else: folders mounted at URL prefixes, ETags (so a player's revalidating fetches get 304s), and
// optionally what a remote host is like: another origin (CORS), latency on every response, and a
// bandwidth limit. Nothing here knows what a build is.
import { statSync } from "node:fs";
import { extname, join, normalize, sep } from "node:path";

export interface Mount {
  /** URL prefix, starting and ending with "/": "/film/". */
  readonly prefix: string;
  readonly dir: string;
}

export interface ServeOptions {
  readonly mounts: ReadonlyArray<Mount>;
  /** Single files by exact URL path ("/" → an HTML page), served before the mounts. */
  readonly files?: Readonly<Record<string, string>>;
  readonly port?: number;
  readonly hostname?: string;
  /** Allow pages on other origins to fetch (Access-Control-Allow-Origin: *). */
  readonly cors?: boolean;
  /** Milliseconds added before every response. */
  readonly latencyMs?: number;
  /** Bytes per second each response's body is limited to (0: unlimited). */
  readonly bytesPerSecond?: number;
}

export interface Served {
  readonly url: string;
  /** Requests served, by path (for checking what a player asked for). */
  readonly requests: ReadonlyArray<{ readonly path: string; readonly status: number; readonly bytes: number }>;
  stop(): void;
}

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".wasm": "application/wasm",
  ".ttf": "font/ttf",
  ".woff2": "font/woff2",
  ".qoi": "application/octet-stream",
  ".wav": "audio/wav",
  ".mp4": "video/mp4",
  ".png": "image/png",
  ".svg": "image/svg+xml",
};

/** A body that arrives no faster than `rate` bytes a second, in 16 KB pieces. */
function throttled(bytes: Uint8Array, rate: number): ReadableStream<Uint8Array> {
  const piece = 16 * 1024;
  let at = 0;
  return new ReadableStream({
    async pull(controller) {
      if (at >= bytes.length) return controller.close();
      const next = bytes.subarray(at, Math.min(bytes.length, at + piece));
      at += next.length;
      await Bun.sleep((next.length / rate) * 1000);
      controller.enqueue(next);
    },
  });
}

/** The file a mount gives for a URL path, or null (never outside the mount's folder). */
function resolve(mounts: ReadonlyArray<Mount>, path: string): string | null {
  for (const m of mounts) {
    if (!path.startsWith(m.prefix)) continue;
    // A folder's page is its index.html.
    const rest = decodeURIComponent(path.slice(m.prefix.length)) || "index.html";
    const file = normalize(join(m.dir, rest));
    if (file !== m.dir && !file.startsWith(m.dir.endsWith(sep) ? m.dir : m.dir + sep)) return null;
    return file;
  }
  return null;
}

export function serve(options: ServeOptions): Served {
  const requests: Array<{ readonly path: string; readonly status: number; readonly bytes: number }> = [];
  const cors: Record<string, string> = options.cors ? { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-expose-headers": "etag, content-length" } : {};
  const server = Bun.serve({
    port: options.port ?? 0,
    hostname: options.hostname ?? "127.0.0.1",
    async fetch(request) {
      const path = new URL(request.url).pathname;
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: cors });
      if (options.latencyMs) await Bun.sleep(options.latencyMs);
      const file = options.files?.[path] ?? resolve(options.mounts, path);
      const stat = file ? (() => { try { return statSync(file); } catch { return null; } })() : null;
      if (!file || !stat || !stat.isFile()) {
        requests.push({ path, status: 404, bytes: 0 });
        return new Response("not found", { status: 404, headers: cors });
      }
      const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
      const headers = { ...cors, etag, "cache-control": "no-cache", "content-type": TYPES[extname(file)] ?? "application/octet-stream" };
      if (request.headers.get("if-none-match") === etag) {
        requests.push({ path, status: 304, bytes: 0 });
        return new Response(null, { status: 304, headers });
      }
      requests.push({ path, status: 200, bytes: stat.size });
      if (options.bytesPerSecond) {
        const bytes = new Uint8Array(await Bun.file(file).arrayBuffer());
        return new Response(throttled(bytes, options.bytesPerSecond), { headers: { ...headers, "content-length": String(bytes.length) } });
      }
      return new Response(Bun.file(file), { headers });
    },
  });
  return { url: `http://${server.hostname}:${server.port}`, requests, stop: () => server.stop(true) };
}

// As a command: a build folder served like a remote host would, to try the studio against.
//   bun tools/ui-bench/serve.ts <dir> [--port 4700] [--latency 80] [--rate 4194304]
//   tongue studio --remote http://127.0.0.1:4700/
if (import.meta.main) {
  const args = process.argv.slice(2);
  const option = (name: string, fallback: number) => {
    const at = args.indexOf(`--${name}`);
    const value = at >= 0 ? Number(args[at + 1]) : fallback;
    return Number.isFinite(value) ? value : fallback;
  };
  const dir = args.find((a, i) => !a.startsWith("--") && !args[i - 1]?.startsWith("--"));
  if (!dir) {
    console.error("usage: bun tools/ui-bench/serve.ts <build folder> [--port 4700] [--latency ms] [--rate bytes/s]");
    process.exit(64);
  }
  const served = serve({ mounts: [{ prefix: "/", dir: join(process.cwd(), dir) }], port: option("port", 4700), hostname: "0.0.0.0", cors: true, latencyMs: option("latency", 0), bytesPerSecond: option("rate", 0) });
  console.error(`serving ${dir} at ${served.url}/ (CORS on${option("latency", 0) ? `, ${option("latency", 0)} ms latency` : ""}${option("rate", 0) ? `, ${option("rate", 0)} bytes/s` : ""})`);
}
