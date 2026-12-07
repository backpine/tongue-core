import { createHash } from "node:crypto";
import { mkdir, rename, unlink } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import type { BottleJob } from "./browser.ts";
import { inspectVideo, joinSegments } from "./mux.ts";
import type { Segment } from "./mux.ts";
import { turntable } from "./turntable.tsx";

const { positionals, values } = parseArgs({
  args: Bun.argv.slice(2), allowPositionals: true, options: {
    width: { type: "string" }, samples: { type: "string" }, gl: { type: "string" }, out: { type: "string" },
    segment: { type: "string" },
  },
});
const [mode, value] = positionals;
if (mode !== "render" && mode !== "frame" && mode !== "proof") {
  console.log("bun run bottle:video frame <0–299> | proof | render [--width 1920] [--samples 4] [--gl vulkan|software] [--out file]");
  process.exit(mode === undefined ? 0 : 1);
}

const width = Number(values.width ?? (mode === "render" ? 1920 : 1120));
const height = Math.round(width * 9 / 32) * 2;
const samples = Number(values.samples ?? (mode === "render" ? 4 : 8));
if (!Number.isInteger(width) || width % 2 !== 0 || width < 320 || width > 2160
    || !Number.isInteger(samples) || samples < 1 || samples > 16) {
  throw new Error("Use an even width from 320 to 2160 and 1–16 samples");
}
if (values.gl && values.gl !== "vulkan" && values.gl !== "software") throw new Error("Use vulkan or software for --gl");

const asset = Bun.file(new URL("../assets/cache/matrix-support-optical.glb", import.meta.url));
if (!(await asset.exists())) throw new Error("Run bun run bottle:prepare first");
const bundle = await Bun.build({
  entrypoints: [resolve(import.meta.dir, "browser.ts")], target: "browser",
  tsconfig: resolve(import.meta.dir, "../tsconfig.json"),
});
const script = bundle.outputs[0];
if (!bundle.success || !script) throw new Error(bundle.logs.map(String).join("\n"));

const output = resolve(import.meta.dir, "../out/bottle-review");
const finished = resolve(values.out ?? resolve(output, turntable.id + ".mp4"));
const digest = createHash("sha256")
  .update(Buffer.from(await script.arrayBuffer())).update(Buffer.from(await asset.arrayBuffer()))
  .update(JSON.stringify([width, height, samples, values.gl ?? "vulkan"])).digest("hex").slice(0, 20);
const segmentDir = resolve(output, "segments", digest);
const segmentLength = 30;
type Request = { readonly frame?: number; readonly range?: Segment; readonly file: string };
const requests: readonly Request[] = mode === "proof"
  ? [4, 76, 136, 207].map((frame, i) => ({ frame, file: resolve(output, "angle-" + (i + 1) + ".png") }))
  : mode === "frame"
    ? [{ frame: Number(value), file: resolve(values.out ?? resolve(output, "frame-" + value + ".png")) }]
    : Array.from({ length: Math.ceil(turntable.frames / segmentLength) }, (_, index) => {
      const start = index * segmentLength;
      return {
        range: { start, frames: Math.min(turntable.frames - start, segmentLength) },
        file: resolve(segmentDir, "frames-" + String(start).padStart(3, "0") + ".mp4"),
      };
    });

const writes = new Map<string, string>();
for (const { frame, file } of requests) {
  if (frame !== undefined && (!Number.isInteger(frame) || frame < 0 || frame >= turntable.frames)) {
    throw new Error("Choose a frame from 0 to " + (turntable.frames - 1));
  }
  await mkdir(dirname(file), { recursive: true });
}
if (mode === "render") await mkdir(dirname(finished), { recursive: true });

const started = performance.now();
const segment = values.segment === undefined ? undefined : Number(values.segment);
if (segment !== undefined && (mode !== "render" || !Number.isInteger(segment) || !requests[segment])) {
  throw new Error("Unknown render segment");
}

async function verifySegment(request: Request): Promise<boolean> {
  if (!request.range || !(await Bun.file(request.file).exists())) return false;
  try {
    await inspectVideo(request.file, request.range.frames, width, height);
    return true;
  } catch {
    return false;
  }
}

if (mode === "render" && segment === undefined) {
  for (const [index, request] of requests.entries()) {
    if (await verifySegment(request)) {
      console.log("Verified cached segment " + (index + 1) + "/" + requests.length);
      continue;
    }
    for (let attempt = 0; attempt < 3; attempt++) {
      const process = Bun.spawn([Bun.argv[0] ?? "bun", import.meta.path, ...Bun.argv.slice(2), "--segment", String(index)], {
        stdout: "inherit", stderr: "inherit", stdin: "ignore",
      });
      const deadline = setTimeout(() => process.kill("SIGTERM"), 65_000);
      const force = setTimeout(() => process.kill("SIGKILL"), 70_000);
      try {
        await process.exited;
      } finally {
        clearTimeout(deadline);
        clearTimeout(force);
      }
      if (await verifySegment(request)) break;
      if (attempt === 2) throw new Error("Segment did not render: " + (index + 1));
      console.error("Restarting the browser process for segment " + (index + 1));
    }
  }
  const result = await joinSegments(requests, finished, width, height);
  await Bun.write(finished + ".json", JSON.stringify({ ...result, samples, elapsedMs: Math.round(performance.now() - started) }, null, 2) + "\n");
  console.log(finished + " · " + result.frames + " frames · " + result.duration + " seconds · " + result.bytes + " bytes");
  process.exit(0);
}

const token = crypto.randomUUID();
const server = Bun.serve({
  hostname: "127.0.0.1", port: 0, maxRequestBodySize: 32 * 1024 * 1024,
  async fetch(request) {
    const { pathname } = new URL(request.url);
    if (pathname === "/") return new Response('<!doctype html><title>Optical turntable</title><style>body{margin:0;background:#171513}canvas{display:block;max-width:100%;margin:auto}</style><script type="module" src="/render.js"></script>', { headers: { "Content-Type": "text/html" } });
    if (pathname === "/render.js") return new Response(script);
    if (pathname === "/asset/matrix-support-optical.glb") return new Response(asset, { headers: { "Content-Type": "model/gltf-binary" } });
    if (pathname === "/favicon.ico") return new Response(null, { status: 204 });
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

const graphics = values.gl === "software"
  ? ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"]
  : ["--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--disable-vulkan-surface"];
const installed = "/usr/bin/google-chrome";
const executablePath = process.env["TONGUE_EXPERIMENT_CHROME"] ?? (await Bun.file(installed).exists() ? installed : undefined);
let browser: Browser | undefined;

async function closeBrowser() {
  const current = browser;
  browser = undefined;
  if (!current) return;
  const timeout = Promise.withResolvers<void>();
  const timer = setTimeout(timeout.resolve, 5_000);
  try {
    await Promise.race([current.close().catch(() => undefined), timeout.promise]);
  } finally {
    clearTimeout(timer);
  }
}

async function newPage() {
  browser = await chromium.launch({ executablePath, timeout: 20_000, args: [
    ...graphics, "--disable-accelerated-2d-canvas", "--disable-accelerated-video-encode",
  ] });
  const page = await browser.newPage();
  page.on("pageerror", error => console.error(String(error)));
  page.on("console", message => {
    if (message.type() === "error") console.error(message.text());
  });
  await page.goto(server.url.href);
  await page.waitForFunction(() => typeof window.bottleExperiment === "function", undefined, {
    polling: 100, timeout: 20_000,
  });
  return page;
}

try {
  let page;
  for (const [index, request] of requests.entries()) {
    if (segment !== undefined && segment !== index) continue;
    const result = "/" + token + "/" + index;
    writes.set(result, request.file);
    const job: BottleJob = { width, height, samples, frame: request.frame, range: request.range, result };
    page ??= await newPage();
    const report = await page.evaluate(job => window.bottleExperiment(job), job);
    if (request.range) await inspectVideo(request.file, request.range.frames, width, height);
    await Bun.write(request.file + ".json", JSON.stringify(report, null, 2) + "\n");
    const detail = request.range ? "Segment " + (index + 1) + "/" + requests.length : request.file;
    console.log(detail + " · " + (report.elapsedMs / 1000).toFixed(2) + " seconds · " + report.bytes + " bytes");
    writes.delete(result);
  }
} finally {
  await closeBrowser();
  server.stop(true);
}
