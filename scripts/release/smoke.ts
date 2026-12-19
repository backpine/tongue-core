import { chromePath, studioPort } from "../chrome.ts";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, normalize, sep } from "node:path";
import { chromium, type Browser, type Page } from "playwright-core";
import type { Packed } from "./pack.ts";
import { run } from "./shell.ts";
import { forHost, isJsonObject, ReleaseError, ROOT, SCOPE, toJson, writeJson, type Json } from "./workspace.ts";

// The packages as someone gets them: the tarballs installed in a clean folder outside the repo (so
// nothing resolves to the workspace), then used. The CLI makes a project from every template,
// checks and builds each, draws stills and renders one, and serves the studio, which Chrome opens
// for a project and for a build served from another origin. Node imports the libraries, and a
// TypeScript app with strict settings compiles against them, in bundler and nodenext resolution.

const CHROME = chromePath;

export interface SmokeOptions {
  readonly browser: boolean;
  /** Leave the folders it made (their paths are printed). */
  readonly keep: boolean;
  readonly log: (line: string) => void;
}

/** Runs every check; resolves to how many failed. */
export async function smoke(packed: ReadonlyArray<Packed>, options: SmokeOptions): Promise<number> {
  const { log } = options;
  const apple = process.platform === "darwin" && process.arch === "arm64";
  const nvidia = !apple && process.env["TONGUE_TEST_NVIDIA"] === "1";
  const localPackages = new Set(forHost(packed.map(p => p.staged.workspace)).map(w => w.name));
  const version = packed.find(p => p.staged.workspace.short === "cli")?.staged.workspace.version;
  if (!version) throw new ReleaseError("No CLI to smoke test");
  let failures = 0;
  const check = (ok: boolean, what: string) => {
    if (!ok) failures++;
    log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
  };
  if (options.browser && !existsSync(CHROME)) throw new ReleaseError(`the studio check needs Google Chrome at ${CHROME} (or pass --no-browser).`);

  const install = mkdtempSync(join(tmpdir(), "tongue-release-install-"));
  // Projects live where no node_modules is above them, as they do for someone with the CLI installed globally.
  const projects = mkdtempSync(join(tmpdir(), "tongue-release-projects-"));
  try {
    // ---------------------------------------------------------------- install
    mkdirSync(join(install, "tarballs"));
    const local = new Map<string, string>();
    for (const p of packed) {
      const copy = join(install, "tarballs", basename(p.tarball));
      cpSync(p.tarball, copy);
      local.set(p.name, `file:${copy}`);
    }
    const from = (name: string): string => {
      const spec = local.get(name);
      if (!spec) throw new ReleaseError(`${name} wasn't packed`);
      return spec;
    };
    const overrides: Record<string, Json> = {};
    for (const [name, spec] of local) overrides[name] = spec;
    const consumer = {
      name: "tongue-release-install", private: true, type: "module",
      dependencies: {
        [`${SCOPE}/cli`]: from(`${SCOPE}/cli`), [`${SCOPE}/ui`]: from(`${SCOPE}/ui`), [`${SCOPE}/film`]: from(`${SCOPE}/film`), [`${SCOPE}/project`]: from(`${SCOPE}/project`),
        react: "19.3.0", "react-dom": "19.3.0", "@types/react": "19.3.0",
      },
      overrides,
    };
    writeJson(join(install, "package.json"), consumer);
    const started = performance.now();
    const installed = run(["bun", "install"], { cwd: install });
    check(installed.code === 0, `bun install from the tarballs (${Math.round(performance.now() - started)} ms)${installed.code === 0 ? "" : `\n${installed.out.slice(-1500)}`}`);
    if (installed.code !== 0) return failures;
    const bin = join(install, "node_modules/.bin/tongue");

    // ---------------------------------------------------------------- the CLI
    const cli = (executable: string, cwd: string, ...args: ReadonlyArray<string>) => {
      const r = run([executable, "--json", ...args], { cwd });
      let out: Json = null;
      try {
        out = toJson(JSON.parse(r.out.split("\n").at(-1) ?? ""));
      } catch {
        out = r.out;
      }
      return { code: r.code, out, text: r.out };
    };
    const tongue = (...args: ReadonlyArray<string>) => cli(bin, projects, ...args);
    const field = (v: Json | undefined, key: string): Json | undefined => (isJsonObject(v) ? v[key] : undefined);

    const shown = run([bin, "--version"], { cwd: projects });
    check(shown.code === 0 && shown.out.includes(version), `tongue --version: ${shown.out}`);
    const listed = field(tongue("templates").out, "templates");
    const templates = Array.isArray(listed) ? listed.flatMap((t) => { const name = field(t, "name"); return typeof name === "string" ? [name] : []; }) : [];
    check(templates.length > 0, `tongue templates: ${templates.join(", ")}`);
    for (const name of templates) {
      const dir = join(projects, name);
      const made = tongue("init", dir, "--template", name);
      const checked = tongue("check", dir);
      const built = tongue("build", dir);
      check(made.code === 0 && checked.code === 0 && built.code === 0 && existsSync(join(dir, "dist/build.json")),
        `${name}: init, check, build${made.code === 0 && checked.code === 0 && built.code === 0 ? "" : `\n${[made, checked, built].map((r) => r.text).join("\n").slice(-1500)}`}`);
      // What an editor sees: the tsconfig init wrote, against the CLI's own @tongue-core/film.
      const typed = run([join(ROOT, "node_modules/.bin/tsc"), "-p", dir], { cwd: dir });
      check(typed.code === 0, `${name}: its tsconfig type-checks the project against the installed film types${typed.code === 0 ? "" : `\n${typed.out.slice(-1200)}`}`);
    }
    const sample = templates.includes("promo") ? "promo" : templates[0];
    if (sample) {
      const stills = tongue("stills", join(projects, sample), "--scale", "0.25", "--sheet");
      const sheet = field(stills.out, "sheet");
      check(stills.code === 0 && typeof sheet === "string" && existsSync(sheet), `${sample}: stills and a contact sheet${stills.code === 0 ? "" : `\n${stills.text.slice(-800)}`}`);
      const out = join(projects, `${sample}.mp4`);
      // FFmpeg can choose NVENC too. A large host CPU count can start more
      // sessions than the driver allows, even in this small raster check.
      const flags = apple ? [] : ["--renderer", "ffmpeg"];
      if (nvidia) flags.push("--workers", "2");
      const rendered = tongue("render", join(projects, sample), ...flags, "--scale", "0.25", "--out", out);
      const raster = field(rendered.out, "raster");
      // On Linux x64 the installed raster-linux-x64 has to be what renders, or its libraries are broken.
      const native = process.platform === "linux" && process.arch === "x64";
      check(rendered.code === 0 && existsSync(out) && (!native || raster === "native") && (!apple || raster === "gpu"),
        `${sample}: rendered ${String(field(rendered.out, "frames") ?? "?")} frames with the ${String(raster ?? "?")} raster${native ? " (native expected: raster-linux-x64 installed)" : ""}${rendered.code === 0 ? "" : `\n${rendered.text.slice(-800)}`}`);
    }

    // ---------------------------------------------------------------- the studio, in Chrome
    if (options.browser && sample) {
      const browser = await chromium.launch({ executablePath: CHROME, args: ["--enable-unsafe-swiftshader"] });
      try {
        const project = join(projects, sample);
        const local = await studio(browser, bin, projects, [project], 120);
        check(local === null, `the studio opens ${sample} and draws frame 120 (asked for before the film loaded)${local ? `: ${local}` : ""}`);
        const host = serveBuild(join(project, "dist"));
        try {
          const remote = await studio(browser, bin, projects, ["--remote", `${host.url}/`], 200);
          check(remote === null, `the studio opens the build from another origin and draws frame 200${remote ? `: ${remote}` : ""}`);
        } finally {
          host.stop();
        }
      } finally {
        await browser.close();
      }
    }

    // ---------------------------------------------------------------- Node
    const node = run(["node", "--version"], { cwd: install });
    if (node.code !== 0) log("  skip  Node isn't installed here");
    else {
      const modules = [`${SCOPE}/film`, `${SCOPE}/film/model`, `${SCOPE}/engine`, `${SCOPE}/project`, `${SCOPE}/project/doc`, `${SCOPE}/ui/timeline`];
      writeFileSync(join(install, "node-check.mjs"), `for (const m of ${JSON.stringify(modules)}) {\n  const x = await import(m);\n  if (Object.keys(x).length === 0) throw new Error(m + " exports nothing");\n}\nconsole.log("imported");\n`);
      const imported = run(["node", "node-check.mjs"], { cwd: install });
      check(imported.code === 0, `Node ${node.out} imports ${modules.map((m) => m.slice(SCOPE.length + 1)).join(", ")}${imported.code === 0 ? "" : `\n${imported.out.slice(-1200)}`}`);
      // What a Cloudflare Worker does (it may not compile WebAssembly from bytes): the raster as a
      // module from the package's raster.wasm. That it draws what the embedded copy draws is the
      // engine's own test.
      writeFileSync(join(install, "wasm-check.mjs"), [
        `import { readFileSync } from "node:fs";`,
        `import { fileURLToPath } from "node:url";`,
        `import { Raster } from "${SCOPE}/engine";`,
        `const bytes = readFileSync(fileURLToPath(import.meta.resolve("${SCOPE}/engine/raster.wasm")));`,
        `const raster = await Raster.create(new WebAssembly.Module(bytes));`,
        `raster.init(16, 16);`,
        `console.log(bytes.length);`,
      ].join("\n"));
      const wasm = run(["node", "wasm-check.mjs"], { cwd: install });
      check(wasm.code === 0, `${SCOPE}/engine/raster.wasm resolves and instantiates as a module (what a Worker imports)${wasm.code === 0 ? `: ${wasm.out} bytes` : `\n${wasm.out.slice(-1200)}`}`);
    }

    // ---------------------------------------------------------------- a TypeScript app
    mkdirSync(join(install, "src"));
    writeFileSync(join(install, "src/app.tsx"), APP);
    for (const [label, compilerOptions] of TS_CONFIGS) {
      writeJson(join(install, "tsconfig.json"), { compilerOptions, include: ["src"] });
      const r = run([join(ROOT, "node_modules/.bin/tsc"), "-p", "."], { cwd: install });
      // Errors in other libraries' declarations (with skipLibCheck off) aren't ours to fix.
      const ours = r.out.split("\n").filter((l) => /error TS/.test(l) && (l.startsWith("src/") || l.includes(`node_modules/${SCOPE}/`)));
      check(ours.length === 0, `a TypeScript app compiles against them (${label})${ours.length === 0 ? "" : `\n        ${ours.slice(0, 12).join("\n        ")}`}`);
    }
    // Also test a consumer with a direct dependency on the host.
    // This folder has no offline renderers.json or workspace packages.
    if (apple || (process.platform === "linux" && process.arch === "x64")) {
      const host = SCOPE + "/renderer";
      writeJson(join(install, "package.json"), {
        ...consumer, dependencies: { ...consumer.dependencies, [host]: from(host) },
      });
      const added = run(["bun", "install", "--ignore-scripts"], { cwd: install });
      check(added.code === 0, "install the public renderer host from tarballs");
      if (added.code !== 0) throw new ReleaseError(added.out);
      const devices = apple ? ["apple"] : process.env["TONGUE_TEST_AMD"] === "1" ? ["cpu", "amd"] : ["cpu"];
      if (nvidia) devices.push("nvidia");
      for (const device of devices) {
        const result = tongue("doctor", "--renderer", device);
        const backend = field(result.out, "backendPackage");
        const name = host + "-" + device;
        const expected = packed.find(p => p.name === name)?.staged.workspace.version;
        const ok = result.code === 0 && field(backend, "source") === "package" &&
          field(backend, "name") === name && field(backend, "version") === expected;
        check(ok, "qualified " + name + "@" + expected + (ok ? "" : "\n" + result.text.slice(-1200)));
      }

      // npm hoists peers differently from Bun. Exercise that dependency tree
      // without the workspace lockfile or the consumer's Bun overrides.
      const npmDir = join(projects, "npm-install");
      mkdirSync(npmDir);
      writeJson(join(npmDir, "package.json"), { name: "tongue-npm-check", private: true, type: "module" });
      const npm = run(["npm", "install", "--ignore-scripts", "--prefer-online", "--no-audit", "--no-fund",
        ...packed.filter(p => localPackages.has(p.name)).map(p => p.tarball)], { cwd: npmDir });
      if (npm.code !== 0) throw new ReleaseError(npm.out.slice(-1500));
      for (const device of devices) {
        const doctor = cli(join(npmDir, "node_modules/.bin/tongue"), npmDir, "doctor", "--renderer", apple ? "auto" : device);
        const healthy = doctor.code === 0 && field(doctor.out, "provider") === (apple ? "apple-macos-sdr" : device + "-linux-sdr");
        check(healthy, "npm consumer loads the CLI and " + device + " backend" + (healthy ? "" : "\n" + doctor.text.slice(-1200)));
      }
    }
  } finally {
    if (options.keep) log(`  kept ${install} and ${projects}`);
    else {
      rmSync(install, { recursive: true, force: true });
      rmSync(projects, { recursive: true, force: true });
    }
  }
  return failures;
}

/** Opens `tongue studio <args>` in Chrome, seeks to `frame` as soon as the page can, and waits
 *  for that frame to be on screen, exact. Null when it was; else what went wrong. */
async function studio(browser: Browser, bin: string, cwd: string, args: ReadonlyArray<string>, frame: number): Promise<string | null> {
  const port = await studioPort();
  const server = Bun.spawn([bin, "studio", ...args, "--port", String(port)], { cwd, stdout: "pipe", stderr: "pipe" });
  const errors: Array<string> = [];
  let page: Page | null = null;
  try {
    let up = false;
    for (let i = 0; i < 240 && !up; i++) {
      up = await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false);
      if (!up) await Bun.sleep(250);
    }
    if (!up) return `it didn't start serving on :${port}: ${(await new Response(server.stderr).text()).slice(-800)}`;
    page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    page.on("pageerror", (e) => errors.push(`page error: ${e.message}`));
    page.on("console", (m) => { if (m.type() === "error") errors.push(`console: ${m.text()}`); });
    page.on("response", (r) => { if (r.status() >= 400) errors.push(`HTTP ${r.status()} for ${new URL(r.url()).pathname}`); });
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.waitForFunction(() => Reflect.get(window, "tongueStudio") !== undefined, undefined, { timeout: 30_000 });
    await call(page, "seek", [frame]);
    const settled = await page.waitForFunction(() => {
      const s: unknown = Reflect.get(window, "tongueStudio");
      const f = typeof s === "object" && s !== null ? Reflect.get(s, "settled") : undefined;
      return typeof f === "function" && Reflect.apply(f, s, []) === true;
    }, undefined, { timeout: 60_000 }).then(() => true, () => false);
    const at = await call(page, "frame", []);
    if (!settled) return `the frame on screen never became exact (playhead ${String(at)})${errors.length ? `; ${errors.join("; ")}` : ""}`;
    if (at !== frame) return `the playhead is at ${String(at)}, not ${frame}`;
    return errors.length > 0 ? errors.join("; ") : null;
  } finally {
    await page?.close();
    server.kill();
    await server.exited;
  }
}

/** Calls a method of window.tongueStudio; what it returned. */
const call = (page: Page, method: string, args: ReadonlyArray<number>): Promise<unknown> =>
  page.evaluate(({ method, args }) => {
    const s: unknown = Reflect.get(window, "tongueStudio");
    const f = typeof s === "object" && s !== null ? Reflect.get(s, method) : undefined;
    return typeof f === "function" ? Reflect.apply(f, s, args) : undefined;
  }, { method, args });

/** A build's folder served on another origin, with CORS (what a static host does). */
function serveBuild(dir: string): { readonly url: string; readonly stop: () => void } {
  const root = normalize(dir);
  const server = Bun.serve({
    port: 0, hostname: "127.0.0.1",
    fetch(request) {
      const headers = { "access-control-allow-origin": "*" };
      const file = normalize(join(root, decodeURIComponent(new URL(request.url).pathname)));
      if (!file.startsWith(root + sep)) return new Response("not found", { status: 404, headers });
      return existsSync(file) && statSync(file).isFile() ? new Response(Bun.file(file), { headers }) : new Response("not found", { status: 404, headers });
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, stop: () => server.stop(true) };
}

/** An app using each library the way the READMEs show. */
const APP = `import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { Clip, Film, Track } from "${SCOPE}/film";
import { parseFilmDoc } from "${SCOPE}/project/doc";
import { BUDGETS, createPlayer } from "${SCOPE}/ui/player";
import { connectPlayer, makeTimeline } from "${SCOPE}/ui/timeline";
import { Timeline, TimelineProvider } from "${SCOPE}/ui/react";

export const parts: ReadonlyArray<unknown> = [parseFilmDoc, Clip, Film, Track, BUDGETS.seekP95Ms];

export function App(props: { readonly canvas: HTMLCanvasElement }) {
  const registry = AtomRegistry.make();
  const timeline = makeTimeline();
  const player = createPlayer({ canvas: props.canvas, workerUrl: new URL("./worker.js", import.meta.url) });
  connectPlayer(registry, timeline, player);
  return (
    <TimelineProvider timeline={timeline} registry={registry} previews={player}>
      <Timeline.Root>
        <Timeline.Scroller>
          <Timeline.Rows>{(row) => <Timeline.Row key={row.id} row={row} />}</Timeline.Rows>
          <Timeline.Playhead />
        </Timeline.Scroller>
      </Timeline.Root>
    </TimelineProvider>
  );
}
`;

const TS_CONFIGS: ReadonlyArray<readonly [string, Readonly<Record<string, Json>>]> = [
  ["bundler, the strictest settings", {
    target: "ES2022", lib: ["ES2022", "DOM", "DOM.Iterable"], module: "ESNext", moduleResolution: "bundler", jsx: "react-jsx", types: [],
    strict: true, exactOptionalPropertyTypes: true, noUncheckedIndexedAccess: true, noPropertyAccessFromIndexSignature: true,
    noImplicitOverride: true, verbatimModuleSyntax: true, isolatedModules: true, noEmit: true, skipLibCheck: true,
  }],
  ["nodenext, declarations checked", {
    target: "ES2022", lib: ["ES2022", "DOM", "DOM.Iterable"], module: "NodeNext", moduleResolution: "NodeNext", jsx: "react-jsx", types: [],
    strict: true, noEmit: true, skipLibCheck: false,
  }],
];
