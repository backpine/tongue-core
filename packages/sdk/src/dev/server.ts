import { existsSync, watch } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { FilmFailure, messageOf } from "../errors.ts";
import { openFilm } from "../project.ts";
import { runTool } from "../tools.ts";

// `tongue dev`: the film in the browser player, rebuilt and reloaded on every edit. One split
// Bun.build bundles the player page, its worker and the film (so they share one copy of the film
// and engine packages); the imported assets and the latest render are served next to them.

export interface DevOptions {
  readonly port?: number;
  readonly hostname?: string;
  /** Told about builds, reloads and errors. */
  readonly log?: (line: string) => void;
}

const here = dirname(fileURLToPath(import.meta.url));
const importEntry = join(here, here.endsWith("src/dev") ? "import-process.ts" : "import-process.js");
const resolve = (spec: string) => Bun.resolveSync(spec, here);

const page = (title: string, config: Readonly<Record<string, string | null>>) => `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · tongue dev</title><style>html,body{margin:0;height:100%;background:#0d0e10}</style></head>
<body><div id="tongue"></div><script>window.TONGUE_PLAYER = ${JSON.stringify(config)};</script>
<script type="module" src="/page.js"></script></body></html>`;

export const devServer = Effect.fn("devServer")(function* (filmPath: string, options: DevOptions = {}) {
  const log = options.log ?? (() => {});
  const film = yield* openFilm(filmPath);
  const run = Effect.runPromiseExitWith(yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner>());
  const { project } = film;
  const outdir = join(project.workDir, "dev");
  const filmScript = `/${basename(project.film, extname(project.film))}.js`;
  // What `tongue render` writes by default.
  const video = join(project.outDir, `${basename(project.film, extname(project.film))}.mp4`);

  const build = async (): Promise<string | null> => {
    const result = await Bun.build({
      entrypoints: [resolve("@tongue/player/page"), resolve("@tongue/player/worker"), project.film],
      outdir, target: "browser", format: "esm", splitting: true,
      naming: { entry: "[name].[ext]", chunk: "chunks/[name]-[hash].[ext]" },
      jsx: { runtime: "automatic", importSource: "@tongue/film" },
    });
    return result.success ? null : result.logs.map((l) => String(l)).join("\n");
  };
  const first = yield* Effect.promise(build);
  if (first) return yield* new FilmFailure({ film: project.film, phase: "load", message: `The film doesn't build:\n${first}` });

  const listeners = new Set<ReadableStreamDefaultController<string>>();
  const title = basename(project.root);
  const server = yield* Effect.acquireRelease(
    Effect.sync(() => Bun.serve({
      port: options.port ?? 4410,
      hostname: options.hostname ?? "0.0.0.0",
      idleTimeout: 0,
      fetch(request) {
        const path = decodeURIComponent(new URL(request.url).pathname);
        const noStore = { "cache-control": "no-store" };
        if (path === "/") {
          return new Response(page(title, { film: filmScript, assets: "/assets/", worker: "/worker.js", title, events: "/events", video: existsSync(video) ? "/video" : null }), { headers: { ...noStore, "content-type": "text/html; charset=utf-8" } });
        }
        if (path === "/favicon.ico") return new Response(null, { status: 204 });
        if (path === "/events") {
          const stream = new ReadableStream<string>({
            start: (controller) => { listeners.add(controller); controller.enqueue(": connected\n\n"); },
            cancel: () => { for (const c of listeners) if (c.desiredSize === null) listeners.delete(c); },
          });
          return new Response(stream, { headers: { ...noStore, "content-type": "text/event-stream" } });
        }
        if (path === "/video" && existsSync(video)) {
          const download = new URL(request.url).searchParams.has("download");
          return new Response(Bun.file(video), { headers: { ...noStore, "content-type": "video/mp4", ...(download ? { "content-disposition": `attachment; filename="${title}.mp4"` } : {}) } });
        }
        const file = path.startsWith("/assets/") ? join(project.assetsDir, relative("/assets", path)) : join(outdir, path);
        if (!file.startsWith(project.assetsDir) && !file.startsWith(outdir)) return new Response("not found", { status: 404 });
        return existsSync(file) ? new Response(Bun.file(file), { headers: noStore }) : new Response("not found", { status: 404 });
      },
    })),
    (s) => Effect.sync(() => s.stop(true)),
  );
  log(`player at http://localhost:${server.port}`);

  // Every edit: import any new assets (in a fresh process), rebuild, and tell the page to reload.
  let pending: ReturnType<typeof setTimeout> | null = null;
  const rebuild = async () => {
    const imported = await run(runTool(process.execPath, [importEntry, project.film], { cwd: project.root }).pipe(Effect.scoped));
    const error = imported._tag === "Failure" ? "assets failed to import (see the terminal)" : await build();
    if (error) log(`build failed: ${error}`);
    else log("rebuilt; reloading");
    for (const c of listeners) {
      try { c.enqueue(`data: ${error ? "error" : "reload"}\n\n`); } catch { listeners.delete(c); }
    }
  };
  const watcher = yield* Effect.acquireRelease(
    Effect.sync(() => watch(project.root, { recursive: true }, (_event, name) => {
      const changed = String(name ?? "");
      if (/^(\.tongue|out|node_modules|\.git)(\/|$)/.test(changed)) return;
      if (pending) clearTimeout(pending);
      pending = setTimeout(() => { rebuild().catch((e: unknown) => log(`rebuild failed: ${messageOf(e)}`)); }, 120);
    })),
    (w) => Effect.sync(() => w.close()),
  );
  void watcher;
  return yield* Effect.never;
}, Effect.scoped);
