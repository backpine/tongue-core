import { WorkerEntrypoint } from "cloudflare:workers";
import engine from "../gen/engine.js.txt";
import runner from "../gen/runner.js.txt";
import raster from "../gen/raster.wasm.bin";
import { BuildError, buildModules } from "./build-request.ts";
import { CompileError, compileFilm, ENGINE_MODULE, type ModuleSource } from "./compile.ts";
import { USAGE } from "./usage.ts";

// The frames service. An agent POSTs a film's source (or a built project: film.json and its scene
// bundles); the host compiles it (or checks the bundles' hashes), loads it into a Dynamic Worker
// together with the Tongue engine and the raster (cached per film by a hash of its code, with no
// network of its own), and asks that Worker for frames. Assets come from the host's library
// through the Library entrypoint below.

/** Dynamic Worker isolates are cached by this plus the film's hash: bump it when the engine changes. */
const ENGINE_VERSION = "tongue-0.1.0+8";
const MAX_FRAMES = 24;
/** Isolates a multi-frame request spreads over (each is single-threaded). */
const SHARDS = 4;
/** Fresh isolates a frame gets when its own dies. An isolate's memory only grows to its high-water
 *  mark, so a long-lived one can run out on a frame that fits easily in a new one. */
const RETRIES = 2;
/** How long one try may take. An isolate killed mid-request can leave it waiting forever. */
const TRY_MS = 45_000;

/** Paths a film's Worker may read: the index, fonts, images and video facts and posters. */
const LIBRARY_PATH = /^(index\.json|fonts\/[a-z0-9-]+\.ttf|images\/[a-z0-9-]+\.qoi|video\/[a-z0-9-]+\/(info\.json|poster\.qoi))$/;

/** The film's view of the asset library: `get("fonts/inter.ttf")`. */
export class Library extends WorkerEntrypoint<Env> {
  async get(path: string): Promise<ArrayBuffer> {
    if (!LIBRARY_PATH.test(path)) throw new Error(`"${path}" is not a library path`);
    const res = await this.env.ASSETS.fetch(new Request(`https://library/${path}`));
    if (!res.ok) throw new Error(`"${path}" is not in the library`);
    return res.arrayBuffer();
  }
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json" } });
const fail = (status: number, phase: string, message: string, extra: Record<string, unknown> = {}) => json({ error: { phase, message, ...extra } }, status);

class RequestError extends Error {}

/** One try at a frame: its answer, and whether a fresh isolate might do better. */
interface Try {
  readonly res: Response;
  readonly again: boolean;
}

/** What to draw: a film's source files and its entry, or a built project's files. */
type FilmSource =
  | { readonly kind: "files"; readonly files: ReadonlyMap<string, string>; readonly entry: string }
  | { readonly kind: "build"; readonly build: ReadonlyMap<string, string> };

interface RenderRequest {
  readonly film: FilmSource;
  readonly at: ReadonlyArray<string>;
  readonly scale: number;
}

/** A JSON object of file path → text. */
function fileMap(value: unknown, field: string): ReadonlyMap<string, string> {
  if (!isRecord(value)) throw new RequestError(`"${field}" must map file paths to their text, like {"film.tsx": "…"}.`);
  const files = new Map<string, string>();
  for (const [path, text] of Object.entries(value)) {
    if (typeof text !== "string") throw new RequestError(`${field}["${path}"] must be the file's text as a string.`);
    files.set(path, text);
  }
  return files;
}

/** A query parameter decoded without form rules, which read "+" as a space: `at=site+30` is clip
 *  "site" plus 30 frames. */
function rawParam(url: URL, name: string): string | null {
  for (const part of url.search.slice(1).split("&")) {
    const [key, value = ""] = part.split("=");
    if (key !== name) continue;
    try {
      return decodeURIComponent(value);
    } catch {
      throw new RequestError(`The query's "${name}" is not valid URL encoding.`);
    }
  }
  return null;
}

/** A film is one TSX file as the body, JSON {files: {path: source}, entry, at, scale}, or a built
 *  project as JSON {build: {path: text}, at, scale}. */
async function parseRequest(request: Request, url: URL): Promise<RenderRequest> {
  const query = rawParam(url, "at");
  const atFromQuery = query ? query.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const scaleFromQuery = url.searchParams.get("scale");
  if (!(request.headers.get("content-type") ?? "").includes("application/json")) {
    const text = await request.text();
    return { film: { kind: "files", files: new Map([["film.tsx", text]]), entry: "film.tsx" }, at: atFromQuery.length ? atFromQuery : ["0"], scale: Number(scaleFromQuery ?? "0.5") };
  }
  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) throw new RequestError("The JSON body must be an object: {files, entry, at, scale} or {build, at, scale}.");
  let film: FilmSource;
  if (body["build"] !== undefined) {
    film = { kind: "build", build: fileMap(body["build"], "build") };
  } else {
    const files = fileMap(body["files"], "files");
    const entryValue = body["entry"];
    film = { kind: "files", files, entry: typeof entryValue === "string" ? entryValue : files.has("film.tsx") ? "film.tsx" : (files.keys().next().value ?? "") };
  }
  const atValue = body["at"];
  const at = Array.isArray(atValue) ? atValue.map(String) : typeof atValue === "string" || typeof atValue === "number" ? [String(atValue)] : atFromQuery;
  const scaleValue = body["scale"];
  return { film, at: at.length ? at : ["0"], scale: typeof scaleValue === "number" ? scaleValue : Number(scaleFromQuery ?? "0.5") };
}

/** A film's Dynamic Worker modules (film-entry.js among them) and what identifies them. */
async function filmModules(film: FilmSource): Promise<{ readonly modules: ReadonlyMap<string, ModuleSource>; readonly key: string }> {
  if (film.kind === "build") return buildModules(film.build);
  const compiled = compileFilm(film.files, film.entry);
  const modules = new Map<string, ModuleSource>([...compiled.modules, ["film-entry.js", { js: `export { default } from "./${compiled.entry}";\n` }]]);
  return { modules, key: await sha256(JSON.stringify([compiled.entry, ...compiled.modules])) };
}

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** The Worker code for a film: the runner, the engine, the raster and the film's modules. */
function workerCode(film: ReadonlyMap<string, ModuleSource>, library: Service<Library>): WorkerLoaderWorkerCode {
  const modules: Record<string, WorkerLoaderModule | string> = {
    "runner.js": { js: runner },
    [ENGINE_MODULE]: { js: engine },
    "raster.wasm": { wasm: raster },
  };
  for (const [name, source] of film) modules[name] = "js" in source ? { js: source.js } : { json: source.json };
  return {
    compatibilityDate: "2026-07-01",
    mainModule: "runner.js",
    modules,
    env: { LIBRARY: library },
    // Film code gets no network (its only way out is the asset library) and a CPU budget, so a
    // film that loops forever is stopped.
    globalOutbound: null,
    limits: { cpuMs: 30_000 },
  };
}

async function authorized(request: Request, token: string): Promise<boolean> {
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "");
  const [a, b] = await Promise.all([sha256(given), sha256(token)]);
  return a === b;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname === "/") return new Response(USAGE, { headers: { "content-type": "text/plain; charset=utf-8" } });
    if (!env.TOKEN || !(await authorized(request, env.TOKEN))) return fail(401, "auth", "Send Authorization: Bearer <token>.");
    if (request.method === "GET" && url.pathname === "/library") return env.ASSETS.fetch(new Request("https://library/index.json"));
    const route = url.pathname === "/render" ? "render" : url.pathname === "/info" ? "info" : null;
    if (request.method !== "POST" || !route) return fail(404, "request", "POST /render or /info, GET /library, or GET / for how to use this.");

    const started = Date.now();
    let req: RenderRequest;
    let film: { readonly modules: ReadonlyMap<string, ModuleSource>; readonly key: string };
    try {
      req = await parseRequest(request, url);
      film = await filmModules(req.film);
    } catch (e) {
      if (e instanceof CompileError) return fail(400, "compile", e.message, { file: e.file });
      if (e instanceof BuildError) return fail(400, "build", e.message, { file: e.file });
      if (e instanceof RequestError) return fail(400, "request", e.message);
      throw e;
    }
    if (req.at.length > MAX_FRAMES) return fail(400, "request", `At most ${MAX_FRAMES} frames per request.`);
    const id = `${ENGINE_VERSION}:${req.film.kind}:${film.key}`;
    const code = workerCode(film.modules, ctx.exports.Library({}));
    const worker = (isolate: string) => env.LOADER.get(`${id}#${isolate}`, async () => code).getEntrypoint();
    /** One try on one isolate. `again` says a fresh isolate might do better. */
    const once = async (isolate: string, path: string): Promise<Try> => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const gaveUp = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`no answer in ${TRY_MS / 1000} s`)), TRY_MS);
      });
      try {
        const res = await Promise.race([worker(isolate).fetch(new Request(`https://film${path}`)), gaveUp]);
        // The whole answer, here: an isolate killed while streaming it could no longer be retried.
        const body = await Promise.race([res.arrayBuffer(), gaveUp]);
        return { res: new Response(body, res), again: res.status === 503 };
      } catch (e) {
        return { res: fail(500, "worker", e instanceof Error ? e.message : String(e)), again: true };
      } finally {
        if (timer !== undefined) clearTimeout(timer);
      }
    };
    /** Fresh isolates, one at a time: a request may only run a few Dynamic Workers at once. */
    const retried = async (first: Try, path: string): Promise<Response> => {
      let last = first, tries = 1;
      while (last.again && tries <= RETRIES) {
        last = await once(crypto.randomUUID(), path);
        tries++;
      }
      const headers = new Headers(last.res.headers);
      headers.set("x-tongue-tries", String(tries));
      return new Response(last.res.body, { status: last.res.status, headers });
    };
    const headers = { "x-tongue-film": id };

    if (route === "info") {
      const res = await retried(await once("0", "/info"), "/info");
      return new Response(res.body, { status: res.status, headers: { ...Object.fromEntries(res.headers), ...headers, "x-tongue-ms": String(Date.now() - started) } });
    }
    const frameUrl = (at: string) => `/frame?at=${encodeURIComponent(at)}&scale=${req.scale}`;
    if (req.at.length === 1) {
      const path = frameUrl(req.at[0] ?? "0");
      const res = await retried(await once("0", path), path);
      return new Response(res.body, { status: res.status, headers: { ...Object.fromEntries(res.headers), ...headers, "x-tongue-ms": String(Date.now() - started) } });
    }
    // Several frames: spread over a few isolates, returned together as JSON with base64 PNGs.
    const firsts = await Promise.all(req.at.map((at, i) => once(String(i % SHARDS), frameUrl(at))));
    const answers: Array<Response> = [];
    for (const [i, first] of firsts.entries()) answers.push(await retried(first, frameUrl(req.at[i] ?? "0")));
    const results = await Promise.all(req.at.map(async (at, i) => {
      const res = answers[i];
      if (!res) return { at, error: "no answer" };
      if (!res.ok || res.headers.get("content-type") !== "image/png") return { at, error: await res.json().catch(() => res.statusText) };
      const bytes = new Uint8Array(await res.arrayBuffer());
      let binary = "";
      for (let k = 0; k < bytes.length; k += 0x8000) binary += String.fromCharCode(...bytes.subarray(k, k + 0x8000));
      return { at, frame: Number(res.headers.get("x-tongue-frame")), size: res.headers.get("x-tongue-size"), rasterMb: Number(res.headers.get("x-tongue-raster-mb")), tries: Number(res.headers.get("x-tongue-tries")), png: btoa(binary) };
    }));
    return json({ film: id, ms: Date.now() - started, frames: results }, results.every((r) => "png" in r) ? 200 : 207);
  },
} satisfies ExportedHandler<Env>;
