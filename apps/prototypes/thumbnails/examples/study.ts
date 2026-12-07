import { createCanvas, loadImage } from "@napi-rs/canvas";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { createRenderer, writeImage } from "../src/render.ts";
import type { Engine } from "../src/render.ts";
import { parseScene } from "../src/scene.ts";
import type { Scene } from "../src/scene.ts";
import { comparisonIds, engines, samples } from "./scenes.ts";

const base = import.meta.dir;
const output = join(base, "../out");
const renderer = createRenderer();
const primary: Readonly<Record<string, Engine>> = {
  "better-coffee": "browser-canvas",
  "the-last-lap": "html",
  "better-after-dark": "browser-canvas",
  "dinner-in-twenty": "html",
  "the-handheld-era": "browser-canvas",
  "anatomy-of-a-bloom": "html",
  "scale-up": "browser-canvas",
  "coffee-field-notes": "html",
};

async function checkedRender(scene: Scene, engine: Engine) {
  const bytes = await renderer.render(scene, base, engine, "png");
  const image = await loadImage(bytes);
  if (image.width !== scene.width || image.height !== scene.height) throw new Error(`Wrong output size from ${engine}`);
  return bytes;
}

async function rgba(bytes: Uint8Array) {
  const image = await loadImage(bytes);
  const ctx = createCanvas(image.width, image.height).getContext("2d");
  ctx.drawImage(image, 0, 0);
  return ctx.getImageData(0, 0, image.width, image.height).data;
}

function difference(a: Uint8ClampedArray, b: Uint8ClampedArray) {
  if (a.length !== b.length) throw new Error("Comparison dimension mismatch");
  let sum = 0, changed = 0;
  for (let i = 0; i < a.length; i += 4) {
    const r = Math.abs((a[i] ?? 0) - (b[i] ?? 0));
    const g = Math.abs((a[i + 1] ?? 0) - (b[i + 1] ?? 0));
    const bDiff = Math.abs((a[i + 2] ?? 0) - (b[i + 2] ?? 0));
    sum += r + g + bDiff;
    if (Math.max(r, g, bDiff) > 16) changed++;
  }
  return { meanRgbError: sum / (a.length * 0.75), changedPixelPercent: 100 * changed / (a.length / 4) };
}

function localDocument(scene: Scene) {
  return {
    ...scene,
    fonts: Object.fromEntries(Object.entries(scene.fonts ?? {}).map(([family, path]) => [family, `../../examples/${path}`])),
    layers: scene.layers.map((layer) => layer.type === "image" ? { ...layer, src: `../../examples/${layer.src}` } : layer),
  };
}

await mkdir(join(output, "scenes"), { recursive: true });
const results = [];
try {
  for (const sample of samples) {
    const scene = parseScene(sample.scene);
    const engine = primary[sample.id] ?? "native-canvas";
    const baseline = await checkedRender(scene, engine);
    await writeImage(join(output, "renders", `${sample.id}.png`), baseline);
    await Bun.write(join(output, "scenes", `${sample.id}.json`), JSON.stringify(localDocument(scene), null, 2) + "\n");
    console.log(`${sample.id} · ${engine}`);
  }

  for (const id of comparisonIds) {
    const sample = samples.find((entry) => entry.id === id);
    if (!sample) throw new Error(`Unknown comparison: ${id}`);
    const scene = sample.scene;
    const pixels = new Map<Engine, Uint8ClampedArray>();
    const times: Record<Engine, number[]> = { "native-canvas": [], "browser-canvas": [], html: [] };
    for (let repeat = 0; repeat < 3; repeat++) {
      const order = [...engines.slice(repeat), ...engines.slice(0, repeat)];
      for (const engine of order) {
        const start = performance.now();
        const bytes = await renderer.render(scene, base, engine, "png");
        times[engine].push(performance.now() - start);
        if (repeat === 0) {
          await writeImage(join(output, "compare", `${id}--${engine}.png`), bytes);
          pixels.set(engine, await rgba(bytes));
        }
      }
    }
    const reference = pixels.get("browser-canvas");
    if (!reference) throw new Error("Browser Canvas reference missing");
    results.push({
      id,
      engines: engines.map((engine) => {
        const image = pixels.get(engine);
        if (!image) throw new Error(`Comparison output missing: ${engine}`);
        return { engine, medianMs: times[engine].sort((a, b) => a - b)[1], ...difference(reference, image) };
      }),
    });
    console.log(`${id} · rendered all three backends`);
  }
} finally {
  await renderer.close();
}
await Bun.write(join(output, "study.json"), JSON.stringify({
  environment: { bun: Bun.version, platform: process.platform, arch: process.arch },
  samples: samples.map(({ scene, ...sample }) => ({
    ...sample, engine: primary[sample.id] ?? "native-canvas", width: scene.width, height: scene.height,
  })),
  comparisons: results,
}, null, 2) + "\n");
