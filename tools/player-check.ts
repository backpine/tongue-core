// The browser player, checked end to end in headless Chrome:
//   1. bundles the player page, its worker and a test film (packages/player/test/fixtures/film.tsx)
//      in one build with code splitting, and writes the film's imported assets;
//   2. serves them, opens the page, and checks that frames rendered in the browser are byte-identical
//      to the same frames rendered here in Bun, that the film plays, that seeking works, and that
//      the page logs no errors.
// Usage: bun tools/player-check.ts            (exit code 0 when everything holds)
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { brotliDecompressSync } from "node:zlib";
import { chromium } from "playwright-core";
import { declaredAssets, planFilm } from "@tongue/film";
import { encodeQoi, FilmRenderer, loadAssets, woff2ToSfnt, writeWav } from "@tongue/engine";

const root = join(import.meta.dir, "..");
const player = join(root, "packages/player");
const filmEntry = join(player, "test/fixtures/film.tsx");
const work = mkdtempSync(join(tmpdir(), "tongue-player-check-"));
const dist = join(work, "dist");
const assetsDir = join(work, "assets");
let failures = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};

// ---------------------------------------------------------------- the film's imported assets

function pattern(width: number, height: number, tint: readonly [number, number, number]) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const check = ((x >> 3) + (y >> 3)) % 2 === 0;
      data[i] = check ? tint[0] : Math.round(tint[0] * 0.4);
      data[i + 1] = check ? tint[1] : Math.round(tint[1] * 0.4);
      data[i + 2] = Math.round((x / width) * tint[2]);
      data[i + 3] = 255;
    }
  }
  return encodeQoi({ width, height, data });
}

function writeAssets(): void {
  const put = (path: string, bytes: Uint8Array | string) => {
    mkdirSync(join(assetsDir, path, ".."), { recursive: true });
    writeFileSync(join(assetsDir, path), bytes);
  };
  const woff2 = new Uint8Array(readFileSync(join(root, "packages/engine/test/fixtures/fonts/Inter.woff2")));
  put("fonts/player-inter.ttf", woff2ToSfnt(woff2, (b) => new Uint8Array(brotliDecompressSync(b))));
  put("images/player-swatch.qoi", pattern(64, 64, [240, 170, 80]));
  const seconds = 1.5, rate = 48000;
  const tone = new Float32Array(rate * seconds);
  for (let i = 0; i < tone.length; i++) tone[i] = 0.3 * Math.sin((2 * Math.PI * 330 * i) / rate);
  put("audio/player-tone.wav", writeWav({ sampleRate: rate, channels: [tone] }));
  put("video/player-footage/info.json", JSON.stringify({ width: 320, height: 180, fps: 30, frames: 60, duration: 2 }));
  put("video/player-footage/poster.qoi", pattern(32, 18, [90, 200, 160]));
}

// ---------------------------------------------------------------- bundle and serve

async function bundle(): Promise<void> {
  const result = await Bun.build({
    entrypoints: [join(player, "src/page.ts"), join(player, "src/worker.ts"), filmEntry],
    outdir: dist,
    target: "browser",
    format: "esm",
    // One build with splitting: the film and the worker share the @tongue/film and @tongue/engine chunks.
    splitting: true,
    naming: { entry: "[name].[ext]", chunk: "chunks/[name]-[hash].[ext]" },
    jsx: { runtime: "automatic", importSource: "@tongue/film" },
  });
  if (!result.success) throw new AggregateError(result.logs, "bundling the player failed");
  const html = `<!doctype html><html><head><meta charset="utf-8"><title>player check</title>
<script>window.TONGUE_PLAYER = { film: "/film.js", assets: "/assets/", worker: "/worker.js", title: "player check", workers: 3 };</script>
</head><body style="margin:0;background:#0d0e10"><div id="tongue"></div><script type="module" src="/page.js"></script></body></html>`;
  writeFileSync(join(dist, "index.html"), html);
}

function serve() {
  return Bun.serve({
    port: 0,
    fetch(req) {
      const path = decodeURIComponent(new URL(req.url).pathname);
      if (path.includes("..")) return new Response("no", { status: 400 });
      const file = path === "/" ? Bun.file(join(dist, "index.html")) : path.startsWith("/assets/") ? Bun.file(join(assetsDir, path.slice(8))) : Bun.file(join(dist, path.slice(1)));
      return file.exists().then((ok) => (ok ? new Response(file, { headers: { "cache-control": "no-store" } }) : new Response("not found", { status: 404 })));
    },
  });
}

// ---------------------------------------------------------------- the same frames, rendered in Bun

const FRAMES: ReadonlyArray<number> = [0, 10, 30, 50, 52, 70, 90, 100];
const SCALES: ReadonlyArray<number> = [1, 0.5];

async function bunHashes(): Promise<ReadonlyMap<string, string>> {
  const mod: unknown = await import(filmEntry);
  const film: unknown = typeof mod === "object" && mod !== null ? Reflect.get(mod, "default") : undefined;
  const plan = planFilm(film, { media: { duration: () => null } });
  const assets = await loadAssets(declaredAssets(), async (path) => new Uint8Array(readFileSync(join(assetsDir, path))), { audio: false });
  const renderer = await FilmRenderer.create(plan, assets);
  const out = new Map<string, string>();
  for (const scale of SCALES) {
    for (const frame of FRAMES) {
      renderer.render(frame, { scale });
      out.set(`${frame}@${scale}`, new Bun.CryptoHasher("sha256").update(renderer.rgba8()).digest("hex"));
    }
  }
  return out;
}

// ---------------------------------------------------------------- the browser

async function main(): Promise<void> {
  writeAssets();
  await bundle();
  const server = serve();
  const expected = await bunHashes();
  const browser = await chromium.launch({ executablePath: "/usr/bin/google-chrome", args: ["--autoplay-policy=no-user-gesture-required"] });
  const errors: Array<string> = [];
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
    page.on("console", (m) => {
      if (m.type() !== "error") return;
      const where = m.location().url;
      // The browser asks for /favicon.ico on its own; nothing of ours.
      if (m.text().startsWith("Failed to load resource") && where.endsWith("/favicon.ico")) return;
      errors.push(`console: ${m.text()}${where ? ` (${where})` : ""}`);
    });
    page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} for ${new URL(r.url()).pathname}`); });
    await page.goto(`http://localhost:${server.port}/`);
    await page.waitForFunction(() => Reflect.get(window, "tongueReady") !== undefined);
    await page.evaluate(() => Reflect.get(window, "tongueReady"));

    const info = await page.evaluate(() => {
      const p: unknown = Reflect.get(window, "tonguePlayer");
      const value: unknown = typeof p === "object" && p !== null ? Reflect.get(p, "info") : null;
      return JSON.stringify(value);
    });
    check(info.includes("\"length\":115") && info.includes("\"fps\":30"), `the film loaded in the browser (${info.length} bytes of plan summary)`);

    // Same pixels as Bun, frame by frame.
    let same = 0;
    for (const scale of SCALES) {
      for (const frame of FRAMES) {
        const hex = await page.evaluate(async ({ frame, scale }) => {
          const p: unknown = Reflect.get(window, "tonguePlayer");
          const pixels = typeof p === "object" && p !== null ? Reflect.get(p, "pixels") : undefined;
          if (typeof pixels !== "function") return "no player";
          const result: unknown = await Reflect.apply(pixels, p, [frame, scale]);
          const rgba: unknown = typeof result === "object" && result !== null ? Reflect.get(result, "rgba") : null;
          if (!(rgba instanceof Uint8Array)) return "no pixels";
          const digest = await crypto.subtle.digest("SHA-256", new Uint8Array(rgba));
          return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
        }, { frame, scale });
        const want = expected.get(`${frame}@${scale}`);
        if (hex === want) same++;
        else console.log(`        frame ${frame} at ${scale}×: browser ${hex.slice(0, 16)} vs bun ${(want ?? "").slice(0, 16)}`);
      }
    }
    check(same === FRAMES.length * SCALES.length, `${same}/${FRAMES.length * SCALES.length} frames byte-identical to Bun (1× and 0.5×)`);

    // Seeking moves the playhead and draws the frame.
    const seeked = await page.evaluate(async () => {
      const p: unknown = Reflect.get(window, "tonguePlayer");
      const seek = typeof p === "object" && p !== null ? Reflect.get(p, "seek") : undefined;
      if (typeof seek !== "function") return { frame: -1, lit: false };
      Reflect.apply(seek, p, [60]);
      await new Promise((r) => setTimeout(r, 800));
      const frame: unknown = typeof p === "object" && p !== null ? Reflect.get(p, "frame") : -1;
      const canvas = document.querySelector("canvas");
      const pixel = canvas?.getContext("2d")?.getImageData(canvas.width / 2, canvas.height / 2, 1, 1).data;
      return { frame: typeof frame === "number" ? frame : -1, lit: pixel !== undefined && (pixel[0] ?? 0) + (pixel[1] ?? 0) + (pixel[2] ?? 0) > 30 };
    });
    check(seeked.frame === 60 && seeked.lit, `seek(60) moved the playhead to ${seeked.frame} and drew it`);

    // Playing advances the playhead (audio is mixed first, then it is the clock).
    const played = await page.evaluate(async () => {
      const p: unknown = Reflect.get(window, "tonguePlayer");
      const call = (name: string, args: ReadonlyArray<unknown> = []) => {
        const f = typeof p === "object" && p !== null ? Reflect.get(p, name) : undefined;
        if (typeof f === "function") Reflect.apply(f, p, args);
      };
      const frameNow = () => {
        const f: unknown = typeof p === "object" && p !== null ? Reflect.get(p, "frame") : -1;
        return typeof f === "number" ? f : -1;
      };
      call("seek", [0]);
      call("play");
      const from = frameNow();
      for (let i = 0; i < 60 && frameNow() < from + 20; i++) await new Promise((r) => setTimeout(r, 100));
      const to = frameNow();
      call("pause");
      return { from, to };
    });
    check(played.to >= played.from + 20, `play() advanced the playhead from ${played.from} to ${played.to}`);
    check(errors.length === 0, errors.length === 0 ? "no page errors" : `page errors:\n        ${errors.join("\n        ")}`);
  } finally {
    await browser.close();
    server.stop(true);
    rmSync(work, { recursive: true, force: true });
  }
}

await main();
console.log(failures === 0 ? "\nplayer check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
