// Times the WebAssembly raster on the frames dumped under bench/frames, the way the player and
// the CLI run it (Bun, wasm32 + simd128). Loads the freshly built .wasm directly, so it measures
// the crate as it is now, not the copy embedded in the package.
// Usage: bun crates/raster/bench/bench-wasm.ts [iterations] [path/to/raster.wasm]
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const here = import.meta.dir;
const iterations = Number(process.argv[2] ?? 5);
const wasmPath = process.argv[3] ?? join(here, "../target/wasm32-unknown-unknown/release/raster.wasm");

type Fn = (...args: ReadonlyArray<number>) => number;

function fn(exports: WebAssembly.Exports, name: string): Fn {
  const f = exports[name];
  if (typeof f !== "function") throw new Error(`raster.wasm does not export ${name}`);
  return (...args) => {
    const out: unknown = f(...args);
    return typeof out === "number" ? out : 0;
  };
}

// A build with the `profile` feature imports a clock and exports per-op timings.
const { instance } = await WebAssembly.instantiate(readFileSync(wasmPath), { env: { now: () => performance.now() } });
const x = instance.exports;

function memoryOf(exports: WebAssembly.Exports): WebAssembly.Memory {
  const m = exports["memory"];
  if (!(m instanceof WebAssembly.Memory)) throw new Error("raster.wasm does not export its memory");
  return m;
}

const memory = memoryOf(x);
const alloc = fn(x, "alloc");
const free = fn(x, "free");
const init = fn(x, "init");
const defineGlyph = fn(x, "define_glyph");
const loadImage = fn(x, "load_image");
const render = fn(x, "render");
const yuv420 = fn(x, "yuv420");
const rgba8 = fn(x, "rgba8");
const errorPtr = fn(x, "error_ptr");
const errorLen = fn(x, "error_len");
const profiled = typeof x["profile"] === "function";
const profile = profiled ? fn(x, "profile") : undefined;
const profileText = profiled ? fn(x, "profile_text") : undefined;

function call(bytes: Uint8Array, run: (ptr: number, len: number) => number, what: string): void {
  const ptr = alloc(Math.max(bytes.length, 1));
  new Uint8Array(memory.buffer, ptr, bytes.length).set(bytes);
  const code = run(ptr, bytes.length);
  free(ptr, Math.max(bytes.length, 1));
  if (code !== 0) throw new Error(`${what} failed (${code}): ${new TextDecoder().decode(new Uint8Array(memory.buffer, errorPtr(), errorLen()))}`);
}

const root = join(here, "frames");
const frames = readdirSync(root).filter((name) => statSync(join(root, name)).isDirectory()).sort();
let total = 0;
let worst = 0;
for (const name of frames) {
  const dir = join(root, name);
  const list = readFileSync(join(dir, "list.bin"));
  const view = new DataView(list.buffer, list.byteOffset, list.byteLength);
  const width = view.getUint32(8, true);
  const height = view.getUint32(12, true);
  if (init(width, height) !== 0) throw new Error("init failed");
  for (const file of readdirSync(join(dir, "glyphs"))) {
    const [font, glyph] = file.replace(".bin", "").split("-").map(Number);
    call(readFileSync(join(dir, "glyphs", file)), (p, l) => defineGlyph(font ?? 0, glyph ?? 0, p, l), `glyph ${file}`);
  }
  for (const file of readdirSync(join(dir, "images"))) {
    call(readFileSync(join(dir, "images", file)), (p, l) => loadImage(Number(file.replace(".qoi", "")), p, l), `image ${file}`);
  }
  call(list, render, `render ${name}`);
  const t0 = performance.now();
  for (let i = 0; i < iterations; i++) call(list, render, `render ${name}`);
  const ms = (performance.now() - t0) / iterations;
  let breakdown = "";
  if (profile && profileText) {
    profile(1);
    call(list, render, `render ${name}`);
    const len = profileText();
    breakdown = new TextDecoder().decode(new Uint8Array(memory.buffer, errorPtr(), len));
    profile(0);
  }
  const t1 = performance.now();
  yuv420();
  const yuv = performance.now() - t1;
  const t2 = performance.now();
  rgba8();
  const rgba = performance.now() - t2;
  total += ms;
  worst = Math.max(worst, ms);
  console.log(`${name}: ${ms.toFixed(1).padStart(6)} ms   yuv420 ${yuv.toFixed(1)} ms   rgba8 ${rgba.toFixed(1)} ms${breakdown ? `   [${breakdown.trim()}]` : ""}`);
}
console.log(`mean ${(total / frames.length).toFixed(1)} ms, worst ${worst.toFixed(1)} ms over ${frames.length} frames (wasm, ${iterations} iterations)`);
