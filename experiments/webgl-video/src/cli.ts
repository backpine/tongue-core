import { mkdir, rename, unlink } from "node:fs/promises";
import { basename, dirname, resolve } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import type { Browser, Page } from "playwright-core";
import { catalogue, films, studies } from "../examples/catalogue.tsx";
import type { RenderJob, RenderMetrics } from "./contracts.ts";
import type { Plan } from "./plan.ts";

const root = new URL("../", import.meta.url);
const cache = new URL("assets/cache/", root);
const out = resolve(import.meta.dir, "../out");
const fonts = new URL("assets/fonts/", root);
const bundled = new Map([
  ["serif.ttf", new URL("DMSerifDisplay-Regular.ttf", fonts)],
  ["mono.ttf", new URL("SpaceMono-Regular.ttf", fonts)],
  ["sans.ttf", new URL("BarlowCondensed-ExtraBold.ttf", fonts)],
]);

function requireInteger(value: string | undefined, fallback: number, label: string, minimum: number, maximum: number): number {
  if (value === undefined) return fallback;
  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < minimum || number > maximum) {
    throw new Error(label + " must be an integer between " + minimum + " and " + maximum);
  }
  return number;
}

function dimensions(plan: Plan, maxEdge: number) {
  const scale = Math.min(1, maxEdge / Math.max(plan.width, plan.height));
  return {
    width: Math.max(2, Math.round(plan.width * scale / 2) * 2),
    height: Math.max(2, Math.round(plan.height * scale / 2) * 2),
  };
}

function planNamed(id: string | undefined): Plan {
  const plan = catalogue.find(item => item.id === id);
  if (!plan) throw new Error("Unknown film " + (id ?? "(missing)") + ". Run bun run video list.");
  return plan;
}

function flags(gl: string | undefined): readonly string[] {
  if (gl === "software") return ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"];
  if (gl === "vulkan") return ["--use-angle=vulkan", "--enable-features=Vulkan", "--enable-gpu", "--disable-vulkan-surface"];
  if (gl !== undefined && gl !== "auto") throw new Error("--gl must be auto, vulkan or software");
  return ["--enable-unsafe-swiftshader"];
}

async function run(plans: readonly Plan[], options: {
  readonly samples: number;
  readonly maxEdge: number;
  readonly frame?: number;
  readonly file?: string;
  readonly gl?: string;
  readonly missing: boolean;
}) {
  const bundle = await Bun.build({
    entrypoints: [new URL("src/browser.ts", root).pathname],
    target: "browser",
    tsconfig: new URL("tsconfig.json", root).pathname,
  });
  const script = bundle.outputs[0];
  if (!bundle.success || !script) throw new Error(bundle.logs.map(String).join("\n"));
  const token = crypto.randomUUID();
  const writes = new Map<string, string>();
  const server = Bun.serve({
    hostname: "127.0.0.1", port: 0,
    maxRequestBodySize: 512 * 1024 * 1024,
    async fetch(request) {
      const { pathname } = new URL(request.url);
      if (pathname === "/") return new Response('<!doctype html><meta charset="utf-8"><title>Tongue WebGL render</title><style>body{margin:0;background:#111}canvas{max-width:100%;max-height:100vh;display:block;margin:auto}</style><script type="module" src="/browser.js"></script>', { headers: { "Content-Type": "text/html; charset=utf-8" } });
      if (pathname === "/browser.js") return new Response(script);
      if (pathname === "/favicon.ico") return new Response(null, { status: 204 });
      if (request.method === "GET" && pathname.startsWith("/fonts/")) {
        const file = bundled.get(basename(pathname));
        if (file) return new Response(Bun.file(file));
      }
      if (request.method === "GET" && /^\/assets\/[a-z0-9-]+\.(?:hdr|glb)$/.test(pathname)) {
        const file = Bun.file(new URL(basename(pathname), cache));
        if (await file.exists()) return new Response(file);
        return new Response("Asset missing. Run bun run assets.", { status: 404 });
      }
      if (request.method === "POST" && pathname.startsWith("/result/" + token + "/")) {
        const path = writes.get(pathname);
        if (path) {
          const temporary = path + "." + crypto.randomUUID() + ".tmp";
          try {
            await Bun.write(temporary, await request.blob());
            await rename(temporary, path);
            return new Response("OK");
          } finally {
            await unlink(temporary).catch(() => undefined);
          }
        }
      }
      return new Response("Not found", { status: 404 });
    },
  });
  let browser: Browser | undefined;
  let page: Page | undefined;
  async function openPage(): Promise<Page> {
    if (!browser?.isConnected()) {
      const installedChrome = "/usr/bin/google-chrome";
      const executablePath = process.env["TONGUE_EXPERIMENT_CHROME"]
        ?? (await Bun.file(installedChrome).exists() ? installedChrome : undefined);
      browser = await chromium.launch({ executablePath, args: ["--disable-accelerated-2d-canvas", "--disable-accelerated-video-encode", ...flags(options.gl)] });
    }
    const next = await browser.newPage();
    next.on("pageerror", error => console.error(error));
    next.on("console", message => {
      if (message.type() === "error" || message.type() === "log") console.error(message.text());
    });
    try {
      await next.goto(server.url.href);
      await next.waitForFunction(() => !!window.videoExperiment);
      return next;
    } catch (error) {
      await next.close().catch(() => undefined);
      throw error;
    }
  }
  async function resetPage() {
    await page?.close().catch(() => undefined);
    page = undefined;
  }
  async function renderJob(job: RenderJob): Promise<RenderMetrics> {
    try {
      page ??= await openPage();
      return await page.evaluate(job => window.videoExperiment.run(job), job);
    } catch (error) {
      const message = String(error);
      if (!/context was lost|Target page, context or browser has been closed|Page crashed/i.test(message)) throw error;
      console.error(job.id + " · browser render interrupted; retrying in a fresh context");
      await resetPage();
      await browser?.close().catch(() => undefined);
      browser = undefined;
      page = await openPage();
      return page.evaluate(job => window.videoExperiment.run(job), job);
    }
  }
  try {
    for (const plan of plans) {
      const size = dimensions(plan, options.maxEdge);
      if (options.frame !== undefined && options.frame >= plan.frames) throw new Error(plan.id + " ends at frame " + (plan.frames - 1));
      const extension = options.frame === undefined ? "mp4" : "png";
      const path = options.file ?? resolve(out, plan.id + (options.frame === undefined ? "" : "-" + options.frame) + "." + extension);
      if (options.missing && await Bun.file(path).exists()) continue;
      await mkdir(dirname(path), { recursive: true });
      const result = "/result/" + token + "/" + plan.id;
      writes.set(result, path);
      const job: RenderJob = { id: plan.id, ...size, samples: options.samples, frame: options.frame, result };
      try {
        const report = await renderJob(job);
        await Bun.write(path + ".json", JSON.stringify(report, null, 2) + "\n");
        console.log(path + " · " + (report.milliseconds / 1000).toFixed(2) + " s · " + report.bytes.toLocaleString() + " B");
      } finally {
        writes.delete(result);
        if (plan.score) await resetPage();
      }
    }
  } finally {
    await resetPage();
    await browser?.close();
    server.stop(true);
  }
}

const { positionals, values } = parseArgs({
  args: Bun.argv.slice(2), allowPositionals: true, options: {
    "max-edge": { type: "string" }, samples: { type: "string" }, gl: { type: "string" },
    out: { type: "string" }, missing: { type: "boolean" }, help: { type: "boolean", short: "h" },
  },
});
const [command, target, frame] = positionals;
const options = {
  samples: requireInteger(values.samples, command === "frame" ? 8 : 1, "--samples", 1, 64),
  maxEdge: requireInteger(values["max-edge"], command === "batch" ? 640 : 1080, "--max-edge", 160, 4096),
  gl: values.gl, missing: values.missing ?? false,
  file: values.out ? resolve(values.out) : undefined,
};
if (values.help || !command) {
  console.log("bun run video list\nbun run video frame <film> <frame>\nbun run video render <film>\nbun run video batch <films|studies|all|family> [--missing]\nOptions: --max-edge <pixels> --samples <1-64> --gl <auto|vulkan|software> --out <file>");
} else if (command === "list") {
  for (const plan of catalogue) console.log(plan.id.padEnd(31) + (plan.frames / plan.fps).toFixed(2) + " s   " + plan.shots.length + " shots");
} else if (command === "frame") {
  await run([planNamed(target)], { ...options, frame: requireInteger(frame, 0, "frame", 0, Number.MAX_SAFE_INTEGER) });
} else if (command === "render") {
  await run([planNamed(target)], options);
} else if (command === "batch") {
  if (options.file) throw new Error("--out only applies to a single render");
  const names = target?.split(",") ?? [];
  const plans = target === "films" ? films : target === "studies" ? studies : target === "all" ? catalogue
    : catalogue.filter(plan => names.some(name => plan.id === name || plan.id.startsWith(name + "-")));
  if (!plans.length) throw new Error("Choose films, studies, all or a family ID");
  await run(plans, options);
} else {
  throw new Error("Unknown command: " + command);
}
