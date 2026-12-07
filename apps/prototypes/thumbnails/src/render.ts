import { existsSync } from "node:fs";
import { mkdir, rename, rm } from "node:fs/promises";
import { dirname, extname, join, resolve } from "node:path";
import type { Canvas, FontKey, Image } from "@napi-rs/canvas";
import { chromium } from "playwright-core";
import type { Browser } from "playwright-core";
import { drawCanvas } from "./canvas.ts";
import type { Scene } from "./scene.ts";

export type Engine = "native-canvas" | "browser-canvas" | "html";
export type Format = "png" | "jpeg" | "webp";

export function formatFor(path: string): Format {
  switch (extname(path).toLowerCase()) {
    case ".png": return "png";
    case ".jpg":
    case ".jpeg": return "jpeg";
    case ".webp": return "webp";
    default: throw new Error("Output extension must be .png, .jpg, .jpeg, or .webp");
  }
}


function imageSources(scene: Scene) {
  return new Set(scene.layers.flatMap((layer) => layer.type === "image" ? [layer.src] : []));
}

export async function checkAssets(scene: Scene, base: string) {
  for (const path of [...imageSources(scene), ...Object.values(scene.fonts ?? {})]) {
    if (!await Bun.file(resolve(base, path)).exists()) throw new Error(`Asset missing: ${path}`);
  }
}

export async function writeImage(path: string, bytes: Uint8Array) {
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${crypto.randomUUID()}.tmp`;
  try {
    await Bun.write(temporary, bytes);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

export function launchBrowser() {
  const systemChrome = "/usr/bin/google-chrome";
  const executablePath = process.env["THUMB_CHROMIUM"] ?? (existsSync(systemChrome) ? systemChrome : undefined);
  return chromium.launch({ executablePath });
}

async function nativeRender(scene: Scene, base: string, format: Format): Promise<Uint8Array> {
  const { createCanvas, GlobalFonts, loadImage } = await import("@napi-rs/canvas");
  const surface = (width: number, height: number) => {
    const image = createCanvas(width, height);
    return { image, context: image.getContext("2d") };
  };
  const images = new Map(await Promise.all([...imageSources(scene)].map(async (src) =>
    [src, await loadImage(await Bun.file(resolve(base, src)).bytes())] satisfies [string, Image],
  )));
  const canvas = createCanvas(scene.width, scene.height);
  const fonts: FontKey[] = [];
  try {
    for (const [family, path] of Object.entries(scene.fonts ?? {})) {
      const font = GlobalFonts.registerFromPath(resolve(base, path), family);
      if (!font) throw new Error(`Cannot register font: ${family} (${path})`);
      fonts.push(font);
    }
    drawCanvas<Image | Canvas>(canvas.getContext("2d"), scene, images, surface, format === "jpeg");
  } finally {
    GlobalFonts.removeBatch(fonts);
  }
  return format === "png" ? canvas.encode("png") : canvas.encode(format, 92);
}

async function dataUrl(path: string) {
  const file = Bun.file(path);
  return `data:${file.type || "application/octet-stream"};base64,${Buffer.from(await file.bytes()).toString("base64")}`;
}

export async function browserBundle() {
  const build = await Bun.build({ entrypoints: [join(import.meta.dir, "browser.ts")], target: "browser", format: "iife" });
  const script = build.outputs[0];
  if (!script) throw new Error("Could not bundle browser renderer");
  return script.text();
}

export function createRenderer() {
  let browser: Promise<Browser> | undefined;
  let script: Promise<string> | undefined;
  return {
    async render(scene: Scene, base: string, engine: Engine, format: Format): Promise<Uint8Array> {
      if (engine === "native-canvas") return nativeRender(scene, base, format);

      const chrome = await (browser ??= launchBrowser());
      const page = await chrome.newPage({ viewport: { width: scene.width, height: scene.height }, deviceScaleFactor: 1 });
      try {
        const [images, fonts, content] = await Promise.all([
          Promise.all([...imageSources(scene)].map(async (path) => [path, await dataUrl(resolve(base, path))] satisfies [string, string])),
          Promise.all(Object.entries(scene.fonts ?? {}).map(async ([family, path]) => [family, await dataUrl(resolve(base, path))] satisfies [string, string])),
          script ??= browserBundle(),
        ]);
        await page.addScriptTag({ content });
        const url = await page.evaluate((input) => window.renderThumbnail(input), { scene, images, fonts, mode: engine, format });
        if (url) {
          const prefix = `data:image/${format};base64,`;
          if (!url.startsWith(prefix)) throw new Error(`Canvas cannot export ${format}`);
          return Buffer.from(url.slice(prefix.length), "base64");
        }
        if (format === "webp") {
          const session = await page.context().newCDPSession(page);
          try {
            await session.send("Emulation.setDefaultBackgroundColorOverride", { color: { r: 0, g: 0, b: 0, a: 0 } });
            const { data } = await session.send("Page.captureScreenshot", { format: "webp", quality: 92 });
            return Buffer.from(data, "base64");
          } finally {
            await session.detach();
          }
        }
        return await page.screenshot({ type: format, omitBackground: format === "png", quality: format === "jpeg" ? 92 : undefined });
      } finally {
        await page.close();
      }
    },
    async close() {
      if (browser) await (await browser.catch(() => undefined))?.close();
    },
  };
}

export async function resizeRender(bytes: Uint8Array, width: number, height: number, format: Format) {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  const image = await loadImage(bytes);
  const surface = createCanvas(width, height);
  const ctx = surface.getContext("2d");
  if (format === "jpeg") {
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, width, height);
  }
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(image, 0, 0, width, height);
  return format === "png" ? surface.encode("png") : surface.encode(format, 92);
}
