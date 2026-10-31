// Exercises a frames service the way an agent would, end to end:
//   1. a new single-file film written from scratch → four frames, then one more from the warm isolate
//   2. the demo film, all of its files → info, then frames, each compared byte for byte with the
//      same frame drawn by the CLI (`tongue stills`: same engine, same wasm raster)
//   3. broken films → the error an agent would get back
//   4. a built project (tongue init + tongue build: film.json and its scene bundles) → frames, each
//      compared byte for byte with `tongue stills` of the same project; a tampered bundle is refused
//   5. a film using every drawing feature (features-film.tsx) → frames, each compared byte for byte
//      with the same frame drawn in Bun from the same library files
// From the repo root, with `bun run dev` running in apps/frames-worker:
//   bun apps/frames-worker/scripts/try.ts [base url] [token]
import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { FilmRenderer, loadAssets, Raster } from "@tongue-core/engine";
import { collectAssets, planFilm } from "@tongue-core/film";

const [base = "http://127.0.0.1:8787", token = "dev-token"] = process.argv.slice(2);
const repo = join(import.meta.dir, "../../..");
const out = join(import.meta.dir, "../out");
mkdirSync(out, { recursive: true });
const demo = join(repo, "apps/demo");
const auth = { authorization: `Bearer ${token}` };
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex").slice(0, 16);
const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);
let failures = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};

async function post(path: string, body: string, json: boolean): Promise<{ readonly res: Response; readonly ms: number }> {
  const t = performance.now();
  const res = await fetch(`${base}${path}`, { method: "POST", headers: { ...auth, "content-type": json ? "application/json" : "text/plain" }, body });
  return { res, ms: performance.now() - t };
}

interface Frame { readonly at: string; readonly frame: number; readonly png: Uint8Array }

function framesOf(body: unknown): ReadonlyArray<Frame> {
  const list = isRecord(body) ? body["frames"] : undefined;
  if (!Array.isArray(list)) return [];
  return list.flatMap((f): Array<Frame> => {
    if (!isRecord(f) || typeof f["png"] !== "string") return [];
    return [{ at: String(f["at"]), frame: Number(f["frame"]), png: Uint8Array.from(atob(f["png"]), (c) => c.charCodeAt(0)) }];
  });
}

const errorOf = async (res: Response): Promise<string> => {
  const body: unknown = await res.json().catch(() => null);
  const error = isRecord(body) ? body["error"] : undefined;
  return isRecord(error) ? `${String(error["phase"])}: ${String(error["message"])}` : `HTTP ${res.status}`;
};

// ---------------------------------------------------------------- 1. a film written from scratch

const agentFilm = `
import { Center, Clip, Fill, Film, font, image, scene, Show, Stage, t, Track, Transition, Typing } from "@tongue-core/film";

const inter = font("inter");
const fraunces = font("fraunces");
const pizza = image("food-pizza");

const Card = scene({
  name: "card",
  props: { title: t.string(), line: t.string() },
  duration: 90,
  render: ({ title, line }) => (
    <Stage>
      <Fill color="#14161a" />
      <Center>
        <div style={{ display: "flex", alignItems: "center", gap: 64 }}>
          <Show from={0} enter="pop">
            <img src={pizza} style={{ width: 560, height: 560, borderRadius: 40, objectFit: "cover" }} />
          </Show>
          <div style={{ display: "flex", flexDirection: "column", gap: 24, width: 720 }}>
            <Show from={12} enter="rise">
              <div style={{ fontFamily: fraunces, fontSize: 96, fontWeight: 600, color: "#f6efe3" }}>{title}</div>
            </Show>
            <Show from={24} enter="rise">
              <div style={{ fontFamily: inter, fontSize: 40, color: "#b9b2a6" }}>
                <Typing at={30} cps={24}>{line}</Typing>
              </div>
            </Show>
          </div>
        </div>
      </Center>
    </Stage>
  ),
});

export default (
  <Film width={1920} height={1080} fps={30} background="#14161a">
    <Track id="main">
      <Clip scene={Card} props={{ title: "Slice & Co.", line: "Wood-fired, delivered in thirty minutes." }} id="card" />
      <Transition.Fade frames={12} />
      <Clip scene={Card} props={{ title: "Open late", line: "Thursday to Sunday, until midnight." }} id="late" />
    </Track>
  </Film>
);
`;

console.log("1. a film written from scratch");
{
  const { res, ms } = await post("/render?at=0,20,card+60,late+45&scale=0.5", agentFilm, false);
  const body: unknown = res.ok ? await res.json() : null;
  const frames = framesOf(body);
  check(res.ok && frames.length === 4, `4 frames in ${ms.toFixed(0)} ms (${res.ok ? "cold" : await errorOf(res)})`);
  for (const f of frames) writeFileSync(join(out, `agent-${String(f.frame).padStart(3, "0")}.png`), f.png);
  const again = await post("/render?at=60&scale=0.5", agentFilm, false);
  check(again.res.headers.get("content-type") === "image/png", `one more frame from the warm isolate in ${again.ms.toFixed(0)} ms`);
}

// ---------------------------------------------------------------- 2. the demo film, compared with the CLI

console.log("2. the demo film (every file), compared with `tongue stills`");
const files: Record<string, string> = {};
const walk = (dir: string) => {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) walk(path);
    else if (/\.(tsx?|json)$/.test(name)) files[relative(demo, path)] = readFileSync(path, "utf8");
  }
};
walk(join(demo, "src"));
files["assets/source/audio/narration.transcript.json"] = readFileSync(join(demo, "assets/source/audio/narration.transcript.json"), "utf8");
// After the cold-open video (the Worker shows its poster, the CLI its decoded frames).
const at: ReadonlyArray<string> = ["300", "560", "site", "640", "700", "message+20", "800", "1000"];
const scale = 0.5;
{
  const info = await post("/info", JSON.stringify({ files, entry: "src/film.tsx" }), true);
  const body: unknown = info.res.ok ? await info.res.json() : null;
  const tracks = isRecord(body) && Array.isArray(body["tracks"]) ? body["tracks"].length : 0;
  const videos = isRecord(body) ? JSON.stringify(body["videos"]) : "";
  check(info.res.ok && isRecord(body) && body["length"] === 1065 && tracks === 4, `info: ${Object.keys(files).length} files, ${isRecord(body) ? String(body["length"]) : "?"} frames, ${tracks} tracks, videos ${videos} (${info.ms.toFixed(0)} ms, cold)`);

  const { res, ms } = await post("/render", JSON.stringify({ files, entry: "src/film.tsx", at, scale }), true);
  const frames = framesOf(res.ok ? await res.json() : null);
  check(frames.length === at.length, `${frames.length}/${at.length} frames in ${ms.toFixed(0)} ms`);

  const stills = join(out, "cli-stills");
  const cli = Bun.spawnSync(["bun", "packages/cli/src/bin.ts", "--json", "stills", "apps/demo/src/film.tsx", ...frames.map((f) => String(f.frame)), "--scale", String(scale), "--out", stills], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  check(cli.exitCode === 0, `tongue stills drew the same ${frames.length} frames${cli.exitCode === 0 ? "" : `: ${new TextDecoder().decode(cli.stderr).slice(0, 300)}`}`);
  for (const f of frames) {
    const name = `f${String(f.frame).padStart(5, "0")}.png`;
    const mine = new Uint8Array(readFileSync(join(stills, name)));
    writeFileSync(join(out, `demo-${String(f.frame).padStart(4, "0")}.png`), f.png);
    check(sha(mine) === sha(f.png), `frame ${f.frame} (${f.at}): worker ${sha(f.png)} vs cli ${sha(mine)}`);
  }
  const poster = await post("/render?at=cold-open%2B30&scale=0.25", JSON.stringify({ files, entry: "src/film.tsx" }), true);
  check(poster.res.headers.get("content-type") === "image/png" && !poster.res.headers.has("x-tongue-video-placeholders"), `the cold-open video draws its poster (${poster.ms.toFixed(0)} ms)`);
}

// ---------------------------------------------------------------- 3. mistakes an agent will make

console.log("3. broken films");
const tiny = (body: string) => `import { Clip, Film, Track } from "@tongue-core/film";\n${body}`;
const cases: ReadonlyArray<readonly [string, string, string]> = [
  ["syntax error", `export default (<Film width={10}`, "compile"],
  ["unknown import", `import x from "lodash"; export default x;`, "compile"],
  ["throws while loading", `throw new Error("boom"); export default 1;`, "load"],
  ["not a film", `export default <div />;`, "film"],
  ["a transition with nothing after it", tiny(`import { Transition } from "@tongue-core/film"; export default <Film width={100} height={100} fps={30}><Track><Clip duration={10}><div /></Clip><Transition.Fade frames={4} /></Track></Film>;`), "film"],
  ["missing asset", tiny(`import { font } from "@tongue-core/film"; const f = font("comic-sans"); export default <Film width={100} height={100} fps={30}><Track><Clip duration={10}><div style={{ fontFamily: f }}>x</div></Clip></Track></Film>;`), "assets"],
  ["missing image", tiny(`import { image } from "@tongue-core/film"; const p = image("not-a-photo"); export default <Film width={100} height={100} fps={30}><Track><Clip image={p} duration={10} /></Track></Film>;`), "assets"],
  ["frame outside the film", tiny(`export default <Film width={100} height={100} fps={30}><Track><Clip duration={10}><div /></Clip></Track></Film>;`), "request"],
];
for (const [what, source, phase] of cases) {
  const path = phase === "request" ? "/render?at=5000" : "/render";
  const { res } = await post(path, source, false);
  const message = await errorOf(res);
  check(!res.ok && message.startsWith(`${phase}:`), `${what} → ${message.slice(0, 150)}`);
}
{
  const film = tiny(`import { video } from "@tongue-core/film"; const v = video("not-in-the-library"); export default <Film width={320} height={180} fps={30}><Track><Clip video={v} in={0} out={2} id="v" /></Track></Film>;`);
  const { res } = await post("/render?at=30&scale=1", film, false);
  check(res.headers.get("content-type") === "image/png" && res.headers.get("x-tongue-video-placeholders") === "not-in-the-library", `a video the library lacks draws a placeholder (${res.status}, ${res.headers.get("x-tongue-video-placeholders") ?? "no header"})`);
  if (res.ok) writeFileSync(join(out, "placeholder.png"), new Uint8Array(await res.arrayBuffer()));
}
{
  const res = await fetch(`${base}/render`, { method: "POST", body: agentFilm });
  check(res.status === 401, `no token → ${res.status}`);
}

// ---------------------------------------------------------------- 4. a built project

console.log("4. a built project: film.json and its scene bundles (tongue init --template blank, tongue build)");
{
  const project = mkdtempSync(join(tmpdir(), "tongue-frames-build-"));
  const cli = (...args: ReadonlyArray<string>) => Bun.spawnSync(["bun", "packages/cli/src/bin.ts", "--json", ...args], { cwd: repo, stdout: "pipe", stderr: "pipe" });
  rmSync(project, { recursive: true, force: true });
  const made = cli("init", project, "--template", "blank");
  const built = cli("build", project);
  check(made.exitCode === 0 && built.exitCode === 0, "tongue init and tongue build");
  const build: Record<string, string> = {};
  const walkBuild = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walkBuild(path);
      else build[relative(join(project, "dist"), path)] = readFileSync(path, "utf8");
    }
  };
  walkBuild(join(project, "dist"));
  const at: ReadonlyArray<string> = ["0", "30", "88", "title+60", "outro+40"];
  const { res, ms } = await post("/render", JSON.stringify({ build, at, scale: 0.5 }), true);
  const frames = framesOf(res.ok ? await res.json() : null);
  check(frames.length === at.length, `${frames.length}/${at.length} frames of the build in ${ms.toFixed(0)} ms (${Object.keys(build).length} files: build.json, film.json, ${Object.keys(build).length - 2} bundles)`);
  const stills = join(out, "build-stills");
  const drawn = cli("stills", project, ...frames.map((f) => String(f.frame)), "--scale", "0.5", "--out", stills);
  check(drawn.exitCode === 0, `tongue stills drew the same ${frames.length} frames from the project`);
  for (const f of frames) {
    const mine = new Uint8Array(readFileSync(join(stills, `f${String(f.frame).padStart(5, "0")}.png`)));
    writeFileSync(join(out, `build-${String(f.frame).padStart(4, "0")}.png`), f.png);
    check(sha(mine) === sha(f.png), `frame ${f.frame} (${f.at}): worker ${sha(f.png)} vs cli ${sha(mine)}`);
  }
  const bundle = Object.keys(build).find((path) => path.startsWith("scenes/"));
  const tampered = bundle ? { ...build, [bundle]: `${build[bundle] ?? ""}\n// edited\n` } : build;
  const refused = await post("/render", JSON.stringify({ build: tampered, at: ["0"] }), true);
  check(refused.res.status === 400 && (await errorOf(refused.res)).startsWith("build:"), `a bundle that isn't the one film.json was built with is refused (${refused.res.status})`);
  rmSync(project, { recursive: true, force: true });
}

// ---------------------------------------------------------------- 5. every drawing feature

console.log("5. every drawing feature (masks, blends, filters, strokes, depth, corners, motion blur, dissolves, clip blend)");
{
  const library = join(import.meta.dir, "../library");
  const { value, assets } = await collectAssets(() => import("./features-film.tsx"));
  const plan = planFilm(value.default, { assets });
  const loaded = await loadAssets(plan.assets, async (path) => new Uint8Array(readFileSync(join(library, path))), { audio: false });
  const renderer = await FilmRenderer.create(plan, loaded, await Raster.create());
  const at: ReadonlyArray<string> = ["10", "25", "looks+15", "45", "lines+20", "depth+10", "depth+25", "blur", "blur+15", "blur+28"];
  const text = readFileSync(join(import.meta.dir, "features-film.tsx"), "utf8");
  const { res, ms } = await post("/render", JSON.stringify({ files: { "film.tsx": text }, entry: "film.tsx", at, scale: 0.5 }), true);
  const frames = framesOf(res.ok ? await res.json() : null);
  check(frames.length === at.length, `${frames.length}/${at.length} frames in ${ms.toFixed(0)} ms${frames.length === at.length ? "" : ` (HTTP ${res.status})`}`);
  for (const f of frames) {
    renderer.render(f.frame, { scale: 0.5 });
    const mine = renderer.png();
    writeFileSync(join(out, `features-${String(f.frame).padStart(4, "0")}.png`), f.png);
    check(sha(mine) === sha(f.png), `frame ${f.frame} (${f.at}): worker ${sha(f.png)} vs bun ${sha(mine)}`);
  }
}

console.log(failures === 0 ? "\nall good" : `\n${failures} failed`);
process.exit(failures === 0 ? 0 : 1);
