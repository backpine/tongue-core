// Builds what the host Worker hands to every film's Dynamic Worker, from the workspace packages:
//   gen/engine.js.txt    @tongue-core/film (+ JSX runtime) and the renderer, as one ES module (text)
//   gen/runner.js.txt    the Dynamic Worker's main module, importing ./engine.js (text)
//   gen/raster.wasm.bin  the raster's WebAssembly, byte for byte the engine's embedded copy
//   library/             the asset library: the demo's imported fonts, photos and video facts and
//                        posters (apps/demo/.tongue/assets, written by `tongue info`), plus index.json
// Usage: bun scripts/build.ts [--also <project>]...   a project's imported assets join the library
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { rasterWasmBase64 } from "../../../packages/engine/src/raster/wasm-bytes.ts";

const root = join(import.meta.dir, "..");
const gen = join(root, "gen");
const library = join(root, "library");
rmSync(gen, { recursive: true, force: true });
mkdirSync(gen, { recursive: true });

// The Worker passes the raster as a precompiled module, so the engine's embedded base64 copy
// (a third of the bundle) is left out of it.
const noEmbeddedRaster: Bun.BunPlugin = {
  name: "no-embedded-raster",
  setup(build) {
    build.onLoad({ filter: /raster[\\/]wasm-bytes\.ts$/ }, () => ({ contents: `export const rasterWasmBase64 = "";`, loader: "ts" }));
  },
};

async function bundle(entry: string, out: string, plugins: Array<Bun.BunPlugin>): Promise<string> {
  const result = await Bun.build({ entrypoints: [join(root, entry)], target: "browser", format: "esm", minify: { whitespace: true, syntax: true }, plugins });
  if (!result.success) throw new AggregateError(result.logs, `bundling ${entry} failed`);
  const [output] = result.outputs;
  if (!output || result.outputs.length !== 1) throw new Error(`${entry} should bundle to one file`);
  const text = await output.text();
  writeFileSync(join(gen, out), text);
  return text;
}

const engine = await bundle("src/engine.ts", "engine.js.txt", [noEmbeddedRaster]);
if (engine.includes(rasterWasmBase64.slice(0, 64))) throw new Error("the engine bundle still embeds the raster");

// The runner shares the films' engine module instead of carrying its own copy (Bun keeps an
// external's specifier, so ./engine.ts is pointed at ./engine.js afterwards), and imports the
// raster as the module the Worker provides.
const runnerImports: Bun.BunPlugin = {
  name: "runner-imports",
  setup(build) {
    build.onResolve({ filter: /^\.\/(engine\.ts|raster\.wasm)$/ }, (args) => ({ path: args.path, external: true }));
  },
};
const runner = (await bundle("src/runner.ts", "runner.js.txt", [runnerImports])).replace(/from\s*(["'])\.\/engine\.ts\1/g, `from "./engine.js"`);
writeFileSync(join(gen, "runner.js.txt"), runner);
if (!runner.includes(`"./engine.js"`) || !runner.includes(`"./raster.wasm"`)) throw new Error("the runner must import ./engine.js and ./raster.wasm");

const wasm = Uint8Array.from(atob(rasterWasmBase64), (c) => c.charCodeAt(0));
writeFileSync(join(gen, "raster.wasm.bin"), wasm);

// The library: what `font("inter")`, `image("food-pizza")` and `video("launch")` find.
const demo = join(root, "../demo");
const imported = join(demo, ".tongue/assets");
if (!existsSync(join(imported, "manifest.json"))) throw new Error(`No imported assets at ${imported}: run \`bun packages/cli/src/bin.ts info apps/demo/src/film.tsx\` from the repo root first.`);
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
const also = process.argv.flatMap((arg, i) => (process.argv[i - 1] === "--also" ? [join(resolve(arg), ".tongue/assets")] : []));
for (const dir of also) if (!existsSync(join(dir, "manifest.json"))) throw new Error(`No imported assets at ${dir}: run \`tongue info\` on that project first.`);
const sources = [imported, ...also];
const entries: Record<string, unknown> = {};
for (const dir of sources) {
  const manifest: unknown = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8"));
  if (isRecord(manifest) && isRecord(manifest["assets"])) Object.assign(entries, manifest["assets"]);
}
const durationOf = (key: string): number | null => {
  const entry = entries[key];
  const duration = isRecord(entry) ? entry["duration"] : undefined;
  return typeof duration === "number" ? duration : null;
};
/** The names a kind's folder holds across the sources, sorted, with the folder each came from. A
 *  film finds an asset by name alone, so one name can't stand for two different files. */
function filesOf(kind: string): ReadonlyArray<readonly [string, string]> {
  const found = new Map<string, string>();
  for (const dir of sources) {
    for (const file of existsSync(join(dir, kind)) ? readdirSync(join(dir, kind)) : []) {
      const first = found.get(file);
      if (first === undefined) found.set(file, dir);
      else if (!statSync(join(dir, kind, file)).isDirectory() && !readFileSync(join(first, kind, file)).equals(readFileSync(join(dir, kind, file)))) {
        throw new Error(`${dir} and ${first} have different files called ${kind}/${file}: name one of them differently (\`font(file, { name })\`, \`image(file, { name })\`).`);
      }
    }
  }
  return [...found].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
}

interface Index {
  readonly fonts: Array<{ readonly name: string; readonly use: string }>;
  readonly images: Array<{ readonly name: string; readonly use: string; readonly width: number; readonly height: number }>;
  readonly video: Array<{ readonly name: string; readonly use: string; readonly width: number; readonly height: number; readonly duration: number | null; readonly note: string }>;
  readonly audio: Array<{ readonly name: string; readonly use: string; readonly duration: number | null; readonly note: string }>;
}
const index: Index = { fonts: [], images: [], video: [], audio: [] };
rmSync(library, { recursive: true, force: true });
for (const kind of ["fonts", "images"]) {
  mkdirSync(join(library, kind), { recursive: true });
  for (const [file, from] of filesOf(kind)) {
    copyFileSync(join(from, kind, file), join(library, kind, file));
    const name = file.replace(/\.[^.]+$/, "");
    if (kind === "fonts") index.fonts.push({ name, use: `font("${name}")` });
    else {
      const bytes = readFileSync(join(from, kind, file));
      index.images.push({ name, use: `image("${name}")`, width: bytes.readUInt32BE(4), height: bytes.readUInt32BE(8) });
    }
  }
}
for (const [name, from] of filesOf("video")) {
  mkdirSync(join(library, "video", name), { recursive: true });
  for (const file of ["info.json", "poster.qoi"]) copyFileSync(join(from, "video", name, file), join(library, "video", name, file));
  const info: unknown = JSON.parse(readFileSync(join(from, "video", name, "info.json"), "utf8"));
  const size = (key: string) => (isRecord(info) && typeof info[key] === "number" ? info[key] : 0);
  index.video.push({ name, use: `video("${name}")`, width: size("width"), height: size("height"), duration: durationOf(`video:${name}`), note: "shows its poster: a Worker can't decode video" });
}
// Audio files stay out (frames have no sound); their lengths let timelines plan.
for (const [file] of filesOf("audio")) {
  const name = file.replace(/\.[^.]+$/, "");
  index.audio.push({ name, use: `audio("${name}")`, duration: durationOf(`audio:${name}`), note: "silent here; plans its clips" });
}
writeFileSync(join(library, "index.json"), JSON.stringify(index, null, 2));
console.log(`engine ${(engine.length / 1024).toFixed(0)} KB, runner ${(runner.length / 1024).toFixed(1)} KB, raster ${(wasm.length / 1024).toFixed(0)} KB, library ${index.fonts.length} fonts + ${index.images.length} images + ${index.video.length} video + ${index.audio.length} audio`);
