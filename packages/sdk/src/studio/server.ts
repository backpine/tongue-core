import { existsSync, mkdirSync, mkdtempSync, statSync, watch } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, extname, join, normalize, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { studioPage } from "@tongue-core/studio/page";
import { annotationResponse, annotationStore } from "./annotations.ts";
import { type FilmDoc, formatBuildDoc, parseBuildDoc } from "@tongue-core/project/doc";
import { Cause, Effect, FileSystem, Path } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { buildForWork } from "../build/build.ts";
import { FilmFailure, messageOf } from "../errors.ts";
import { openFilm } from "../project.ts";
import { mediaCacheDir, mediaOptions, type MediaOptions } from "../media/cache.ts";

// `tongue studio`: the studio app in the browser, for a project on this machine (built, served as
// a build, rebuilt on every edit and reloaded in place) or for a build served anywhere (--remote).
// A local build is served at /build/ in exactly the shape a static host serves one (build.json,
// film.json, scenes/, assets/), so the studio loads both the same way. The app (@tongue-core/studio)
// and the player's worker are bundled by Bun.build when the server starts.

export interface StudioOptions {
  readonly media?: MediaOptions;
  readonly port?: number;
  /** The interface to listen on (default 127.0.0.1: this machine only). */
  readonly hostname?: string;
  /** A build's URL to open instead of a project. */
  readonly remote?: string;
  /** Rebuild a project when its files change (default true). */
  readonly watch?: boolean;
  /** Told about builds and errors. */
  readonly log?: (line: string) => void;
  /** Called once it is serving, with its URL. */
  readonly ready?: (url: string) => void;
}

const here = dirname(fileURLToPath(import.meta.url));
const resolve = (spec: string) => Bun.resolveSync(spec, here);

const TYPES: Readonly<Record<string, string>> = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8", ".woff2": "font/woff2", ".ttf": "font/ttf", ".qoi": "application/octet-stream",
  ".wav": "audio/wav", ".mp4": "video/mp4", ".svg": "image/svg+xml", ".txt": "text/plain; charset=utf-8",
};

/** A file under `root` for a URL path below a prefix, or null (never outside `root`). */
function within(root: string, rest: string): string | null {
  const file = normalize(join(root, decodeURIComponent(rest)));
  return file === root || file.startsWith(root.endsWith(sep) ? root : root + sep) ? file : null;
}

/** Serves a file with an ETag, so the player's revalidating fetches get 304s for what hasn't changed. */
function fileResponse(file: string | null, request: Request): Response {
  const stat = file && existsSync(file) ? statSync(file) : null;
  if (!file || !stat?.isFile()) return new Response("not found", { status: 404 });
  const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
  const headers = { etag, "cache-control": "no-cache", "content-type": TYPES[extname(file)] ?? "application/octet-stream" };
  if (request.headers.get("if-none-match") === etag) return new Response(null, { status: 304, headers });
  return new Response(Bun.file(file), { headers });
}

/** Bundles the studio app and the player's worker into `outdir`. */
async function bundleStudio(outdir: string): Promise<string | null> {
  try {
    const result = await Bun.build({
      entrypoints: [resolve("@tongue-core/studio/app"), resolve("@tongue-core/ui/player/worker")],
      outdir, target: "browser", format: "esm", minify: true,
      naming: { entry: "[name].[ext]", chunk: "chunks/[name]-[hash].[ext]" },
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
    });
    return result.success ? null : result.logs.map((l) => String(l)).join("\n");
  } catch (e) {
    return e instanceof AggregateError ? e.errors.map((m) => String(m)).join("\n") : messageOf(e);
  }
}

export const studioServer = Effect.fn("studioServer")(function* (filmPath: string | null, options: StudioOptions = {}) {
  const configured = mediaOptions(options.media);
  const localStore = configured.store === undefined && configured.publish === undefined;
  let media: MediaOptions = localStore ? { ...configured, store: { directory: join(mediaCacheDir(configured), "studio"), baseUrl: `http://127.0.0.1:${options.port ?? 4420}/media/` } } : configured;
  const log = options.log ?? (() => {});
  const assets = join(dirname(resolve("@tongue-core/studio/package.json")), "assets");
  const run = Effect.runPromiseExitWith(yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>());

  // What it opens: a project (built now, and on every change) or a remote build.
  const film = filmPath !== null && options.remote === undefined ? yield* openFilm(filmPath, { media }) : null;
  if (film && film.project.kind !== "project") {
    return yield* new FilmFailure({ film: film.project.film, phase: "load", message: "tongue studio opens a film project (a folder with tongue.json; `tongue init` makes one), or a build with --remote <url>." });
  }
  const project = film?.project ?? null;
  const outdir = project ? join(project.workDir, "studio") : mkdtempSync(join(tmpdir(), "tongue-studio-"));
  mkdirSync(outdir, { recursive: true });
  const bundled = yield* Effect.promise(() => bundleStudio(outdir));
  if (bundled) return yield* new FilmFailure({ film: "studio", phase: "load", message: `The studio app doesn't bundle:\n${bundled}` });

  let doc: FilmDoc | null = null;
  let current: string | null = null;
  let building: Promise<void> | null = null;
  const listeners = new Set<ReadableStreamDefaultController<string>>();
  const tell = (event: Readonly<Record<string, unknown>>) => {
    for (const c of listeners) {
      try { c.enqueue(`data: ${JSON.stringify(event)}\n\n`); } catch { listeners.delete(c); }
    }
  };
  // What the last build said when it failed, for the studio and the terminal.
  let failure: string | null = null;
  const rebuild = async (): Promise<void> => {
    if (!project) return;
    const started = performance.now();
    tell({ kind: "building" });
    const built = await run(buildForWork(project, media));
    if (built._tag === "Failure") {
      failure = messageOf(Cause.squash(built.cause));
      log(`build failed: ${failure}`);
      tell({ kind: "failed", message: failure });
      return;
    }
    failure = null;
    current = built.value.dir;
    doc = built.value.build.doc;
    const ms = Math.round(performance.now() - started);
    log(`built in ${ms} ms`);
    tell({ kind: "built", ms });
  };
  if (project) {
    yield* Effect.promise(rebuild);
    if (!current) return yield* new FilmFailure({ film: project.root, phase: "load", message: `The project doesn't build: ${failure ?? `tongue check ${relative(process.cwd(), project.root) || "."} says why`}` });
  }

  const annotations = project ? yield* Effect.acquireRelease(
    Effect.try({
      try: () => annotationStore(project.workDir),
      catch: cause => new FilmFailure({ film: project.root, phase: "load", message: messageOf(cause) }),
    }),
    store => Effect.sync(store.dispose),
  ) : null;
  const notify = () => tell({ kind: "annotations" });
  // SQLite's data_version changes only for commits on another connection (e.g. the CLI).
  if (annotations) {
    let last = annotations.version();
    yield* Effect.acquireRelease(
      Effect.sync(() => setInterval(() => {
        if (!listeners.size) return;
        try {
          const next = annotations.version();
          if (last !== next) notify();
          last = next;
        } catch (cause) {
          log(`Could not check for annotation updates: ${messageOf(cause)}`);
        }
      }, 1000)),
      timer => Effect.sync(() => clearInterval(timer)),
    );
  }

  const title = project ? basename(project.root) : options.remote ?? "remote build";
  const page = studioPage({
    title, build: options.remote ?? "/build/", worker: "/worker.js", events: project ? "/events" : null, mode: project ? "local" : "remote",
    script: "/main.js", stylesheet: "/studio.css",
  });
  const hostname = options.hostname ?? "127.0.0.1";
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({
      port: options.port ?? 4420,
      hostname,
      idleTimeout: 0,
      async fetch(request) {
        const path = new URL(request.url).pathname;
        if (path === "/" || path === "/index.html") return new Response(page, { headers: { "cache-control": "no-store", "content-type": "text/html; charset=utf-8" } });
        if (path === "/mark.svg") return fileResponse(join(assets, "mark.svg"), request);
        if (path === "/api/annotations") return annotations
          ? annotationResponse(request, annotations, () => doc, notify)
          : new Response("Local projects only.", { status: 404 });
        if (path === "/favicon.ico") return new Response(null, { status: 204 });
        if (path === "/events" && project) {
          const stream = new ReadableStream<string>({
            start: (controller) => { listeners.add(controller); controller.enqueue(": connected\n\n"); },
            cancel: () => { for (const c of listeners) if (c.desiredSize === null) listeners.delete(c); },
          });
          return new Response(stream, { headers: { "cache-control": "no-store", "content-type": "text/event-stream" } });
        }
        if (path.startsWith("/build/")) {
          const file = current ? within(current, path.slice("/build/".length)) : null;
          if (localStore && media.store && file && path === "/build/build.json") {
            const manifest = await Effect.runPromise(parseBuildDoc(await Bun.file(file).text()));
            const from = media.store.baseUrl, to = new URL("/media/", request.url).href;
            const served = { ...manifest, assets: { ...manifest.assets, files: manifest.assets.files.map((entry) => entry.url?.startsWith(from) ? { ...entry, url: `${to}${entry.url.slice(from.length)}` } : entry) } };
            return new Response(formatBuildDoc(served), { headers: { "cache-control": "no-cache", "content-type": "application/json" } });
          }
          return fileResponse(file, request);
        }
        if (path.startsWith("/media/") && media.store) return fileResponse(within(media.store.directory, path.slice("/media/".length)), request);
        if (path === "/studio.css") return fileResponse(join(assets, "studio.css"), request);
        if (path.startsWith("/fonts/")) return fileResponse(within(join(assets, "fonts"), path.slice("/fonts/".length)), request);
        return fileResponse(within(outdir, path.slice(1)), request);
      },
    })),
    (s) => Effect.sync(() => s.stop(true)),
  );
  const url = `http://${hostname === "0.0.0.0" || hostname === "::" ? "localhost" : hostname}:${server.port}`;
  if (localStore && media.store && media.store.baseUrl !== `${url}/media/`) {
    media = { ...media, store: { directory: media.store.directory, baseUrl: `${url}/media/` } };
    if (project) yield* Effect.promise(rebuild);
  }
  log(project ? `studio for ${title} at ${url}` : `studio for ${options.remote ?? ""} at ${url}`);
  options.ready?.(url);

  if (project && options.watch !== false) {
    let pending: ReturnType<typeof setTimeout> | null = null;
    const watcher = yield* Effect.acquireRelease(
      Effect.sync(() => watch(project.root, { recursive: true }, (_event, name) => {
        const changed = String(name ?? "");
        if (/^(\.tongue|out|dist|node_modules|\.git)(\/|$)/.test(changed)) return;
        if (pending) clearTimeout(pending);
        pending = setTimeout(() => {
          // One build at a time; a change during a build builds again after it.
          building = (building ?? Promise.resolve()).then(rebuild).catch((e: unknown) => log(`rebuild failed: ${messageOf(e)}`));
        }, 120);
      })),
      (w) => Effect.sync(() => w.close()),
    );
    void watcher;
  }
  return yield* Effect.never;
}, Effect.scoped);
