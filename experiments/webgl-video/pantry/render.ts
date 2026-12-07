import { createHash } from "node:crypto";
import { mkdir, readdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { joinSegments, inspectVideo } from "../bottle/mux.ts";
import type { Segment } from "../bottle/mux.ts";
import type { Job } from "./browser.ts";
import { continuousFilm, pantryFilm as studioFilm } from "./film.tsx";

const { positionals, values } = parseArgs({ args: Bun.argv.slice(2), allowPositionals: true, options: {
  "max-edge": { type: "string" }, samples: { type: "string" },
  appearance: { type: "string" }, out: { type: "string" }, segment: { type: "string" }, gl: { type: "string" },
} });
const [mode, frame] = positionals;
if (mode !== "render" && mode !== "proof" && mode !== "still" && mode !== "shot") {
  console.log("bun run pantry:video proof | still <frame> | shot <id> | render [--max-edge 1920] [--out file]");
  process.exit(mode ? 1 : 0);
}
const appearance = values.appearance ?? "finished";
const pantryFilm = appearance === "traced" ? continuousFilm : studioFilm;
const samples = Number(values.samples ?? 24);
if (!Number.isInteger(samples) || samples < 1 || samples > 2048) throw new Error("Invalid sample count");
const height = Number(values["max-edge"] ?? (mode === "render" ? pantryFilm.height : 1248));
const width = Math.round(height * pantryFilm.width / pantryFilm.height / 2) * 2;
if ((appearance !== "clay" && appearance !== "finished" && appearance !== "maps" && appearance !== "traced")
    || !Number.isInteger(height) || height % 2 || height < 400 || height > 2160) throw new Error("Invalid render profile");
if ((mode === "render" || mode === "shot") && appearance === "maps") throw new Error("Map plates are still images");
if (values.gl && values.gl !== "vulkan" && values.gl !== "software" && values.gl !== "opengl") throw new Error("Choose vulkan, opengl or software");

const folder = resolve(import.meta.dir, "../out/pantry");
const asset = Bun.file(resolve(folder, "white-oak-pantry.glb"));
if (!(await asset.exists())) throw new Error("Run bun run pantry:prepare first");
const bundle = await Bun.build({
  entrypoints: [resolve(import.meta.dir, "browser.ts")], target: "browser",
  tsconfig: resolve(import.meta.dir, "../tsconfig.json"),
});
const script = bundle.outputs[0];
if (!bundle.success || !script) throw new Error(bundle.logs.map(String).join("\n"));
const cache = resolve(import.meta.dir, "../assets/cache/pantry");
const signature = createHash("sha256").update(Buffer.from(await script.arrayBuffer())).update(await asset.bytes())
  .update(JSON.stringify([width, height, appearance, samples, values.gl]));
for (const name of (await readdir(cache)).sort()) {
  if (name.startsWith("source-") || !/\.(?:jpg|hdr)$/.test(name)) continue;
  signature.update(name).update(await Bun.file(resolve(cache, name)).bytes());
}
const digest = signature.digest("hex").slice(0, 20);
const movie = mode === "render" || mode === "shot";
const shot = mode === "shot" ? pantryFilm.shots.find(shot => shot.id === frame) : undefined;
if (mode === "shot" && !shot) throw new Error("Choose a pantry shot ID");
const chunks = resolve(folder, "segments", digest, shot?.id ?? ".");
const finished = resolve(values.out ?? resolve(folder, (shot?.id ?? pantryFilm.id) + ".mp4"));
const frameCount = shot?.frames ?? pantryFilm.frames;
const length = appearance === "traced" ? frameCount : 36;
type Request = { readonly frame?: number; readonly range?: Segment;
  readonly appearance: Job["appearance"]; readonly file: string };
function still(file: string, frame: number, appearance: Job["appearance"]): Request {
  return { file: resolve(folder, file), frame, appearance };
}
const requests: readonly Request[] = movie
  ? Array.from({ length: Math.ceil(frameCount / length) }, (_, index) => {
    const start = index * length;
    return { file: resolve(chunks, "frames-" + String(start).padStart(3, "0") + ".mp4"),
      range: { start, frames: Math.min(frameCount - start, length) }, appearance };
  })
  : mode === "still" ? [{ frame: Number(frame), appearance, file: resolve(values.out ?? resolve(folder, "pantry-frame-" + frame + ".png")) }]
    : [
      still("pantry-03-clay-front.png", 39, "clay"),
      still("pantry-04-clay-articulation.png", 372, "clay"),
      still("pantry-05-clay-dovetail.png", 277, "clay"),
      still("pantry-06-pbr-texture-maps.png", 0, "maps"),
      still("pantry-07-closed-finish.png", 42, "finished"),
      still("pantry-08-open-finish.png", 373, "finished"),
      still("pantry-09-dovetail-finish.png", 277, "finished"),
    ];
const selection = values.segment === undefined ? undefined : Number(values.segment);
if (selection !== undefined && (!movie || !Number.isInteger(selection) || !requests[selection])) throw new Error("Unknown segment");
for (const request of requests) {
  if (request.frame !== undefined && (!Number.isInteger(request.frame) || request.frame < 0 || request.frame >= pantryFilm.frames)) {
    throw new Error("Frame must be between 0 and " + (pantryFilm.frames - 1));
  }
  await mkdir(dirname(request.file), { recursive: true });
}
const started = performance.now();

async function valid(request: Request) {
  if (!request.range || !(await Bun.file(request.file).exists())) return false;
  try {
    await inspectVideo(request.file, request.range.frames, width, height);
    return true;
  } catch {
    return false;
  }
}

if (movie && selection === undefined) {
  for (const [index, request] of requests.entries()) {
    if (await valid(request)) continue;
    for (let attempt = 0; attempt < 3; attempt++) {
      const child = Bun.spawn([Bun.argv[0] ?? "bun", import.meta.path, ...Bun.argv.slice(2), "--segment", String(index)], {
        stdin: "ignore", stdout: "inherit", stderr: "inherit",
      });
      const deadline = setTimeout(() => child.kill("SIGTERM"), appearance === "traced" ? 1_800_000 : 85_000);
      const forced = setTimeout(() => child.kill("SIGKILL"), appearance === "traced" ? 1_805_000 : 90_000);
      try {
        await child.exited;
      } finally {
        clearTimeout(deadline);
        clearTimeout(forced);
      }
      if (await valid(request)) break;
      if (attempt === 2) throw new Error("Segment did not complete: " + (index + 1));
      console.error("Restarting render segment " + (index + 1));
    }
  }
  await mkdir(dirname(finished), { recursive: true });
  const result = await joinSegments(requests, finished, width, height);
  await Bun.write(finished + ".json", JSON.stringify({ ...result, milliseconds: Math.round(performance.now() - started) }, null, 2) + "\n");
  console.log(finished + " · " + result.frames + " frames · " + result.duration + " seconds");
  process.exit(0);
}

const writes = new Map<string, string>();
const token = crypto.randomUUID();
const server = Bun.serve({ hostname: "127.0.0.1", port: 0, maxRequestBodySize: 160 * 1024 * 1024,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") return new Response('<!doctype html><title>Pantry render</title><style>body{margin:0;background:#171614}canvas{display:block;max-height:100vh;margin:auto}</style><script type="module" src="/browser.js"></script>',
      { headers: { "Content-Type": "text/html; charset=utf-8" } });
    if (pathname === "/favicon.ico") return new Response(null, { status: 204 });
    if (pathname === "/browser.js") return new Response(script);
    if (pathname === "/model/white-oak-pantry.glb") return new Response(asset, { headers: { "Content-Type": "model/gltf-binary" } });
    if (/^\/maps\/[a-z-]+\.(?:jpg|hdr)$/.test(pathname)) {
      const file = Bun.file(resolve(cache, basename(pathname)));
      if (await file.exists()) return new Response(file);
    }
    if (request.method === "POST") {
      const file = writes.get(pathname);
      if (file) {
        const temporary = file + "." + token + ".tmp";
        try {
          await Bun.write(temporary, await request.blob());
          await rename(temporary, file);
          return new Response("Saved");
        } finally {
          await unlink(temporary).catch(() => undefined);
        }
      }
    }
    return new Response("Not found", { status: 404 });
  },
});

let browser: Browser | undefined;
try {
  const graphics = values.gl === "software"
    ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
    : values.gl === "opengl" ? ["--use-angle=gl", "--enable-gpu", "--ignore-gpu-blocklist"] : ["--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--disable-vulkan-surface"];
  const installed = "/usr/bin/google-chrome";
  const executablePath = process.env["TONGUE_EXPERIMENT_CHROME"] ?? (await Bun.file(installed).exists() ? installed : undefined);
  browser = await chromium.launch({ executablePath, timeout: 20_000, args: [...graphics, "--disable-gpu-watchdog", "--disable-accelerated-2d-canvas", "--disable-accelerated-video-encode"] });
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(error.message));
  page.on("console", message => { if (message.type() === "error" || message.text().startsWith("Rendered frame ")) console.error(message.text()); });
  await page.goto(server.url.href);
  await page.waitForFunction(() => typeof window.pantryExperiment === "function", undefined, { polling: 100, timeout: 20_000 });
  for (const [index, request] of requests.entries()) {
    if (selection !== undefined && selection !== index) continue;
    const result = "/" + token + "/" + index;
    writes.set(result, request.file);
    const range = request.range && { start: request.range.start + (shot?.start ?? 0), frames: request.range.frames };
    const job: Job = { width, height, samples, frame: request.frame, range, appearance: request.appearance, result };
    const metrics = await page.evaluate(job => window.pantryExperiment(job), job);
    writes.delete(result);
    await Bun.write(request.file + ".json", JSON.stringify(metrics, null, 2) + "\n");
    console.log(basename(request.file) + " · " + (metrics.milliseconds / 1000).toFixed(2) + " s · " + metrics.bytes + " bytes");
  }
} finally {
  const signal = Promise.withResolvers<void>();
  const timer = setTimeout(signal.resolve, 5_000);
  try {
    await Promise.race([browser?.close().catch(() => undefined), signal.promise]);
  } finally {
    clearTimeout(timer);
    server.stop(true);
  }
}
