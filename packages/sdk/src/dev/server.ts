import { existsSync, mkdirSync, watch, writeFileSync } from "node:fs";
import { basename, dirname, extname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Effect, FileSystem, Path } from "effect";
import { ChildProcessSpawner } from "effect/process";
import { buildForWork } from "../build/build.ts";
import { FilmFailure, messageOf } from "../errors.ts";
import { openFilm, type Project } from "../project.ts";
import { runTool } from "../tools.ts";

// `tongue dev`: the film in the browser player, rebuilt and reloaded on every edit. One split
// Bun.build bundles the player page, its worker and the film (so they share one copy of the film
// and engine packages); the imported assets and the latest render are served next to them. A film
// project plays from its build: a small entry module assembles film.json and the scene bundles.

export interface DevOptions {
  readonly port?: number;
  readonly hostname?: string;
  /** Told about builds, reloads and errors. */
  readonly log?: (line: string) => void;
}

const here = dirname(fileURLToPath(import.meta.url));
const importEntry = join(here, here.endsWith("src/dev") ? "import-process.ts" : "import-process.js");
const resolve = (spec: string) => Bun.resolveSync(spec, here);

/** The module the player imports for a film project: its build in `dir`, linked and assembled. */
function projectEntry(project: Project, dir: string, scenes: ReadonlyArray<{ readonly id: string; readonly bundle: string }>): string {
  const lines = [
    "// Written by `tongue dev`: the film from its build (film.json and the scene bundles), for the player.",
    'import { filmFromModules } from "@tongue/project/load";',
    'import { Effect } from "effect";',
    `import doc from ${JSON.stringify(join(dir, "film.json"))};`,
    ...scenes.map((s, i) => `import * as scene${i} from ${JSON.stringify(join(dir, s.bundle))};`),
    `export default Effect.runSync(filmFromModules(doc, { ${scenes.map((s, i) => `${JSON.stringify(s.id)}: scene${i}`).join(", ")} }));`,
    "",
  ];
  const file = join(project.workDir, "dev-entry", "film.ts");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, lines.join("\n"));
  return file;
}

/** The modules a project's dev entry imports come from the SDK: a project has nothing installed.
 *  Every match is resolved here, from the SDK for the entry and from the importer for the rest:
 *  an onResolve that returns nothing (to let Bun resolve it) drops the module from the bundle. */
const fromSdk = (project: Project): Bun.BunPlugin => ({
  name: "tongue-dev-modules",
  setup(build) {
    build.onResolve({ filter: /^(@tongue\/|effect(\/|$))/ }, (args) => ({
      path: args.importer.startsWith(project.workDir) ? resolve(args.path) : Bun.resolveSync(args.path, dirname(args.importer)),
    }));
  },
});

const page = (title: string, config: Readonly<Record<string, string | null>>) => `<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} · tongue dev</title><style>html,body{margin:0;height:100%;background:#0d0e10}</style></head>
<body><div id="tongue"></div><script>window.TONGUE_PLAYER = ${JSON.stringify(config)};</script>
<script type="module" src="/page.js"></script></body></html>`;

export const devServer = Effect.fn("devServer")(function* (filmPath: string, options: DevOptions = {}) {
  const log = options.log ?? (() => {});
  const film = yield* openFilm(filmPath);
  const run = Effect.runPromiseExitWith(yield* Effect.context<ChildProcessSpawner.ChildProcessSpawner | FileSystem.FileSystem | Path.Path>());
  const { project } = film;
  const outdir = join(project.workDir, "dev");
  const name = project.kind === "project" ? basename(project.root) : basename(project.film, extname(project.film));
  const filmScript = project.kind === "project" ? "/film.js" : `/${name}.js`;
  // What `tongue render` writes by default.
  const video = join(project.outDir, `${name}.mp4`);

  /** The film module the player imports: the film itself, or a project's assembled build. */
  const filmModule = async (): Promise<string> => {
    if (project.kind === "module") return project.film;
    const built = await run(buildForWork(project));
    if (built._tag === "Failure") throw new Error(`the project doesn't build (tongue check ${relative(process.cwd(), project.root) || "."} says why)`);
    return projectEntry(project, built.value.dir, built.value.build.doc.scenes.map((s) => ({ id: s.id, bundle: s.bundle })));
  };
  const build = async (): Promise<string | null> => {
    const entry = await filmModule().catch((e: unknown) => messageOf(e));
    if (!entry.startsWith("/")) return entry;
    try {
      const result = await Bun.build({
        entrypoints: [resolve("@tongue/player/page"), resolve("@tongue/player/worker"), entry],
        outdir, target: "browser", format: "esm", splitting: true,
        naming: { entry: "[name].[ext]", chunk: "chunks/[name]-[hash].[ext]" },
        jsx: { runtime: "automatic", importSource: "@tongue/film" },
        plugins: project.kind === "project" ? [fromSdk(project)] : [],
      });
      return result.success ? null : result.logs.map((l) => String(l)).join("\n");
    } catch (e) {
      // Bun.build rejects with every message when the bundle fails.
      return e instanceof AggregateError ? e.errors.map((m) => String(m)).join("\n") : messageOf(e);
    }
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
    // A film module is imported in a fresh process (this one keeps the first version of it); a
    // project's build imports its own assets, and its bundles are new modules on every change.
    const imported = project.kind === "project" ? null : await run(runTool(process.execPath, [importEntry, project.film], { cwd: project.root }).pipe(Effect.scoped));
    const error = imported?._tag === "Failure" ? "assets failed to import (see the terminal)" : await build();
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
