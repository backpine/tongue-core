import { chromePath, studioPort } from "../../scripts/chrome.ts";
// `tongue studio` end to end, the way a person (or their agent) uses it:
//   - a project from the promo template, opened with `tongue studio`: the film loads, its frames
//     are byte-identical to Bun's, clips seek, annotations round trip through the CLI, Space plays and pauses
//   - an edit to film.tsx while it is open: the studio rebuilds, reloads in place (the playhead
//     stays), and draws the edited frame exactly as a fresh build in Bun does
//   - the project's dist served from another origin (CORS, latency), opened with
//     `tongue studio --remote <url>`: the same frames
// Usage: bun tools/ui-bench/studio-check.ts            (exit code 0 when everything holds)
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromium, type Page } from "playwright-core";
import "../../packages/studio/src/automation.ts";
import { bunFrameHashes } from "./bun-frames.ts";
import { serve } from "./serve.ts";

const root = join(import.meta.dir, "../..");
const cli = join(root, "packages/cli/src/bin.ts");
const work = join(import.meta.dir, "../.bench/studio-check");
let failures = 0;
const check = (ok: boolean, what: string) => {
  if (!ok) failures++;
  console.log(`  ${ok ? "ok  " : "FAIL"}  ${what}`);
};
const run = (...args: ReadonlyArray<string>) => {
  const r = Bun.spawnSync(["bun", cli, ...args], { cwd: root, stdout: "pipe", stderr: "pipe" });
  if (r.exitCode !== 0) throw new Error(`tongue ${args.join(" ")} failed:\n${new TextDecoder().decode(r.stderr).slice(-1500)}`);
};

rmSync(work, { recursive: true, force: true });
mkdirSync(work, { recursive: true });
const project = join(work, "promo");
run("init", project, "--template", "promo");
run("build", project);

const FRAMES: ReadonlyArray<number> = [30, 100, 200, 330];
const SCALE = 0.5;
const expected = await bunFrameHashes(join(project, "dist"), FRAMES, SCALE);

async function startStudio(args: ReadonlyArray<string>): Promise<{ readonly url: string; readonly stop: () => void; readonly log: () => string }> {
  const port = await studioPort();
  const proc = Bun.spawn(["bun", cli, "studio", ...args, "--port", String(port), "--host", "127.0.0.1"], { cwd: root, stdout: "pipe", stderr: "pipe" });
  let log = "";
  const reader = proc.stderr.getReader();
  void (async () => {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      log += new TextDecoder().decode(value);
    }
  })();
  const url = `http://127.0.0.1:${port}`;
  for (let i = 0; i < 160; i++) {
    if (await fetch(`${url}/`).then((r) => r.ok, () => false)) return { url, stop: () => proc.kill(), log: () => log };
    await Bun.sleep(250);
  }
  proc.kill();
  throw new Error(`tongue studio didn't start:\n${log}`);
}

async function settle(page: Page, timeout = 30_000): Promise<boolean> {
  return page.waitForFunction(() => window.tongueStudio?.settled() === true, undefined, { timeout }).then(() => true, () => false);
}

const browser = await chromium.launch({ executablePath: chromePath, args: ["--autoplay-policy=no-user-gesture-required"] });
const errors: Array<string> = [];
const newPage = async () => {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("response", (r) => { if (r.status() >= 400 && !r.url().endsWith("/favicon.ico")) errors.push(`HTTP ${r.status()} for ${r.url()}`); });
  page.on("console", (m) => { if (m.type() === "error" && !m.text().startsWith("Failed to load resource")) errors.push(m.text()); });
  return page;
};
const hashes = (page: Page) => page.evaluate(async ({ frames, scale }) => {
  const studio = window.tongueStudio;
  if (!studio) return [];
  const out: Array<string> = [];
  for (const f of frames) out.push(await studio.hash(f, scale));
  return out;
}, { frames: FRAMES, scale: SCALE });

const local = await startStudio([project]);
const remoteHost = serve({ mounts: [{ prefix: "/films/promo/", dir: join(project, "dist") }], cors: true, latencyMs: 60 });
let remote: Awaited<ReturnType<typeof startStudio>> | null = null;
try {
  console.log("tongue studio <project>:");
  const page = await newPage();
  const opened = performance.now();
  await page.goto(local.url);
  check(await settle(page), `opens and settles in ${(performance.now() - opened).toFixed(0)} ms (every file loaded, the frame on screen exact)`);
  const film = await page.evaluate(() => window.tongueStudio?.film());
  check(film?.project === "promo" && film.length === 375 && film.clips === 6, `the film: ${JSON.stringify(film)}`);
  check(await page.getByRole("button", { name: "Annotations", exact: true }).isVisible(), "local project offers annotations");
  const got = await hashes(page);
  const same = got.filter((h, i) => h === expected[i]).length;
  check(same === FRAMES.length, `${same}/${FRAMES.length} frames byte-identical to Bun's (scenes, video, image)`);

  // The picture keeps the film's shape and stays inside the stage, whatever the window's shape.
  const shapes: Array<string> = [];
  for (const [width, height] of [[900, 900], [700, 1000], [1600, 560], [1440, 900]]) {
    await page.setViewportSize({ width: width ?? 0, height: height ?? 0 });
    await page.waitForTimeout(150);
    shapes.push(await page.evaluate(() => {
      const canvas = document.querySelector(".stage-canvas")?.getBoundingClientRect(), stage = document.querySelector(".stage")?.getBoundingClientRect();
      if (!canvas || !stage) return "no stage";
      const inside = canvas.left >= stage.left - 0.5 && canvas.right <= stage.right + 0.5 && canvas.top >= stage.top - 0.5 && canvas.bottom <= stage.bottom + 0.5;
      return `${(canvas.width / canvas.height).toFixed(2)}${inside ? "" : " (overflows)"}`;
    }));
  }
  check(shapes.every((s) => s === "1.78"), `the picture stays 16:9 inside the stage at every window size (${shapes.join(", ")})`);

  // Seek on the clips, zoom around the playhead, step while a button has just been clicked.
  const clip = page.locator("[data-tl-clip]").nth(2);
  const clipId = await clip.getAttribute("data-id");
  await clip.click();
  await settle(page);
  const at = await page.evaluate(() => window.tongueStudio?.frame() ?? 0);
  check(at > 0 && clipId !== null && JSON.stringify(await page.evaluate(() => window.tongueStudio?.selection())) === JSON.stringify([clipId]), "clicking a clip seeks and selects");
  await page.getByRole("button", { name: "Zoom in" }).click();
  check(await page.locator(".scroller").evaluate(el => el.scrollWidth > el.clientWidth), "zoom enlarges the timeline");
  await page.keyboard.press("0");
  check(await page.locator(".scroller").evaluate(el => el.scrollWidth === el.clientWidth), "0 fits the timeline");
  await page.keyboard.press("ArrowRight");
  await settle(page);
  check(await page.evaluate(() => window.tongueStudio?.frame()) === at + 1, "step a frame");

  const button = (name: string) => page.getByRole("button", { name, exact: true });
  const editor = page.getByRole("textbox", { name: "Annotation" });
  await page.keyboard.press("n");
  await editor.waitFor();
  check(await editor.inputValue() === "", "shortcut doesn't type into the annotation");
  const layers = page.getByRole("radiogroup", { name: "Annotation layer" });
  const entire = layers.getByRole("radio", { name: /^Entire timeline/ });
  const titles = layers.getByRole("radio", { name: /^titles/ });
  const base = layers.getByRole("radio", { name: /^base/ });
  check(await entire.isChecked() && await layers.locator("canvas").count() === 3, "timeline and both tracks have visual maps");
  await entire.focus();
  await page.keyboard.press("ArrowDown");
  check(await titles.isChecked() && await page.evaluate(() => window.tongueStudio?.frame()) === at + 1, "layer keys keep the playhead still");
  await entire.click();
  await editor.pressSequentially("Extend this shot");
  await editor.press("Control+Enter");
  await page.locator(".ruler .pin").click();
  check(await page.locator("article").innerText().then(t => t.includes("Extend this shot")), "film annotation saved and selectable");
  await button("Edit annotation #1").click();
  await editor.fill("Extend by 1s");
  await button("Save changes").click();
  await page.getByText("Extend by 1s", { exact: true }).waitFor();
  const agent = (...args: string[]) => run("--json", "annotations", ...args, "--project", project);
  agent("list");
  agent("read", "1");
  agent("address", "1", "Added one second");
  await page.getByText("Added one second").waitFor();
  agent("close", "1");
  await page.locator(".ruler .pin").waitFor({ state: "detached" });
  await button("Closed").click();
  check((await page.locator("article").innerText()).includes("Added one second"), "CLI responses and closure appear live");
  await button("Annotate track titles").click();
  check(await titles.isChecked(), "track comment preselects the right layer");
  const frame = page.getByRole("spinbutton", { name: "Frame" });
  await frame.fill("235");
  check((await titles.innerText()).includes("The sky moved") && (await base.innerText()).includes("dusk"), "each layer identifies the clip at the chosen frame");
  await frame.fill("0");
  check((await titles.innerText()).includes("No clip"), "a gap in a track is labeled");
  await base.click();
  await editor.fill("Track note");
  await page.getByRole("dialog").getByRole("button", {name: "Add annotation"}).click();
  await page.locator(".track .pin").waitFor();
  await page.reload();
  await settle(page);
  await page.locator(".track .pin").click();
  check(await page.getByText("Track note").isVisible(), "track annotation persists after reload");
  await button("Edit annotation #2").click();
  check(await base.isChecked() && await frame.inputValue() === "0", "the edited layer and frame persist");
  await titles.click();
  await button("Save changes").click();
  await page.locator(".track").first().locator(".pin").waitFor();
  check(await page.locator(".track").last().locator(".pin").count() === 0, "editing the layer moves the pin to its new track");
  await button("Delete annotation #2").click();
  await button("Delete").click();
  await page.locator(".track .pin").waitFor({ state: "detached" });
  check(await page.locator(".pin").count() === 0, "deleting the annotation removes the pin");
  await button("Hide annotations").click();

  // Space plays; the playhead moves; Space pauses.
  await page.evaluate(() => window.tongueStudio?.seek(0));
  await settle(page);
  await page.keyboard.press("Space");
  await page.waitForTimeout(1200);
  const playing = await page.evaluate(() => ({ state: window.tongueStudio?.state(), frame: window.tongueStudio?.frame() }));
  await page.keyboard.press("Space");
  await page.waitForTimeout(200);
  const paused = await page.evaluate(() => window.tongueStudio?.state());
  check(playing.state === "playing" && (playing.frame ?? 0) > 15 && paused === "paused", `Space plays (frame ${playing.frame ?? "?"} after 1.2 s) and pauses`);

  // An edit while it is open: rebuilt, reloaded in place, drawn exactly.
  await page.evaluate(() => window.tongueStudio?.seek(30));
  await settle(page);
  const filmFile = join(project, "film.tsx");
  writeFileSync(filmFile, readFileSync(filmFile, "utf8").replace("Northern Light Tours", "Southern Light Tours"));
  const reloaded = await page.waitForFunction(() => [...document.querySelectorAll("[data-tl-clip] .clip-name")].some((el) => el.textContent === "Southern Light Tours"), undefined, { timeout: 30_000 }).then(() => true, () => false);
  check(reloaded, "editing film.tsx: the studio rebuilt and shows the new title in the timeline");
  await settle(page);
  check(await page.evaluate(() => window.tongueStudio?.frame()) === 30, "the playhead stayed where it was (frame 30)");
  run("build", project);
  const [edited] = await bunFrameHashes(join(project, "dist"), [30], SCALE);
  const editedHere = await page.evaluate(async (scale) => window.tongueStudio?.hash(30, scale), SCALE);
  check(edited !== undefined && editedHere === edited, "the edited frame is byte-identical to a fresh build's in Bun");

  // An edit that breaks the build: the studio says so and keeps the last film; fixing it recovers.
  const good = readFileSync(filmFile, "utf8");
  writeFileSync(filmFile, good.replace("export default (", "export default ((("));
  const failed = await page.waitForFunction(() => document.querySelector(".stage-error strong")?.textContent === "Build failed", undefined, { timeout: 30_000 }).then(() => true, () => false);
  const kept = await page.evaluate(() => window.tongueStudio?.film()?.length);
  check(failed && kept === 375, "a broken edit: the stage says Build failed, and the last film stays loaded");
  const shown = (await page.locator(".stage-error pre").textContent().catch(() => null)) ?? "";
  check(shown.includes("film.tsx"), `the stage shows the compiler's message (${shown.slice(0, 80).replace(/\s+/g, " ")}…)`);
  writeFileSync(filmFile, good);
  const recovered = await page.waitForFunction(() => !document.querySelector(".stage-error") && !document.querySelector(".status") && window.tongueStudio?.settled(), undefined, { timeout: 30_000 }).then(() => true, () => false);
  check(recovered, "fixing it: rebuilt, Ready again");
  await page.close();

  console.log("the drawing features in the studio:");
  {
    const featured = join(work, "features");
    run("init", featured, "--template", "promo");
    rmSync(join(featured, "scenes"), { recursive: true, force: true }); // the template's, and the kit they ask for
    mkdirSync(join(featured, "scenes"), { recursive: true });
    writeFileSync(join(featured, "scenes/look.tsx"), `import { Fill, Mask, MotionBlur, now, scene, Stage } from "@tongue-core/film";
import { dusk, fraunces } from "../assets.ts";
export default scene({
  name: "look",
  duration: 60,
  render: () => (
    <Stage>
      <Fill color="#14261f" />
      <div style={{ position: "absolute", inset: 0, perspective: 1500 }}>
        <img src={dusk} style={{ position: "absolute", left: 200, top: 200, width: 800, height: 600, objectFit: "cover", transformOrigin: [0, 0.5], turn: -now().frame, contrast: 1.2, hueRotate: 20 }} />
      </div>
      <img src={dusk} corners={[[1200, 200], [1800, 120], [1760, 880], [1240, 760]]} style={{ objectFit: "cover", blend: "screen" }} />
      <div style={{ position: "absolute", left: 100, top: 60, width: 1600, height: 300 }}>
        <Mask by={<div style={{ fontFamily: fraunces, fontSize: 200, fontWeight: 700, textShadow: "0 8px 30px #000000" }}>Inside</div>}><img src={dusk} style={{ objectFit: "cover" }} /></Mask>
      </div>
      <svg viewBox="0 0 1920 1080" style={{ position: "absolute", left: 0, top: 0, width: 1920, height: 1080 }}>
        <path d="M100 1000C600 700 1300 700 1800 1000" fill="none" stroke="#efe6d4" strokeWidth={10} trim={now().progress(0, 60)} />
      </svg>
      <MotionBlur samples={4} style={{ position: "absolute", inset: 0 }} render={() => <div style={{ position: "absolute", left: now().frame * 20, top: 900, width: 200, height: 100, background: "#d9b25f" }} />} />
    </Stage>
  ),
});
`);
    writeFileSync(join(featured, "film.tsx"), `import { Clip, Film, Track, Transition } from "@tongue-core/film";
import Look from "./scenes/look.tsx";
export default (
  <Film width={1920} height={1080} fps={30} background="#000000">
    <Track id="main">
      <Clip scene={Look} id="a" />
      <Transition.Dissolve frames={20} noise="ridged" size={260} edge="#ffb765" />
      <Clip scene={Look} id="b" />
    </Track>
    <Track id="wash"><Clip scene={Look} duration={100} blend="overlay" opacity={0.25} id="wash" /></Track>
  </Film>
);
`);
    run("build", featured);
    const frames = [5, 30, 50, 70, 95];
    const want = await bunFrameHashes(join(featured, "dist"), frames, SCALE);
    const studio = await startStudio([featured]);
    try {
      const view = await newPage();
      await view.goto(studio.url);
      check(await settle(view), "a film using masks, blends, perspective, corners, strokes, motion blur and a dissolve opens and settles");
      const shown = await view.evaluate(async ({ frames, scale }) => {
        const out: Array<string> = [];
        for (const f of frames) out.push((await window.tongueStudio?.hash(f, scale)) ?? "");
        return out;
      }, { frames, scale: SCALE });
      const alike = shown.filter((h, i) => h === want[i]).length;
      check(alike === frames.length, `${alike}/${frames.length} frames byte-identical to Bun's`);
      const washClip = view.locator('[data-tl-clip][data-id="wash"]');
      check((await washClip.textContent() ?? "").includes("overlay"), "the timeline names a clip's blend mode");
      check((await washClip.textContent() ?? "").includes("25%"), "the timeline shows opacity");
      const title = await view.locator('[data-tl-transition][data-style="dissolve"]').getAttribute("title");
      check(title === "Dissolve, ridged noise at 260 px, #ffb765 edge, 20 frames", `the timeline's dissolve says what it is: ${title ?? "no title"}`);
      await view.close();
    } finally {
      studio.stop();
    }
  }

  // A changing matte distinguishes a decoded frame from the static import poster.
  const bands = join(work, "alpha-bands");
  mkdirSync(join(bands, "scenes"), { recursive: true });
  writeFileSync(join(bands, "tongue.json"), JSON.stringify({ name: "Alpha bands", tongue: "0.1.0" }));
  writeFileSync(join(bands, "assets.ts"), 'import { video } from "@tongue-core/film"; export const bands = video("bands.webm");');
  writeFileSync(join(bands, "scenes/blue.tsx"), 'import { scene, Stage, Fill } from "@tongue-core/film"; export default scene({ name: "blue", duration: 20, render: () => <Stage><Fill color="#0000ff" /></Stage> });');
  writeFileSync(join(bands, "film.tsx"), 'import { Film, Track, Clip } from "@tongue-core/film"; import { bands } from "./assets.ts"; import blue from "./scenes/blue.tsx"; export default <Film width={96} height={64} fps={10}><Track id="back"><Clip scene={blue} /></Track><Track id="front"><Clip video={bands} duration={20} /></Track></Film>;');
  const encoded = Bun.spawnSync(["ffmpeg", "-v", "error", "-f", "lavfi", "-i",
    "nullsrc=s=96x64:r=10:d=2,format=yuva420p,geq=lum=235:cb=128:cr=128:a='if(lt(X,32),255*gte(N,10),if(lt(X,64),128,255*lt(N,10)))'",
    "-c:v", "libvpx-vp9", "-lossless", "1", join(bands, "bands.webm")]);
  if (encoded.exitCode !== 0) throw new Error(encoded.stderr.toString());
  run("build", bands);
  const matteFrames = [3, 13, 2];
  const matteHashes = await bunFrameHashes(join(bands, "dist"), matteFrames, 1);
  const layered = await startStudio([bands]);
  try {
    const view = await newPage();
    await view.goto(layered.url);
    check(await settle(view), "transparent WebM project opens in Studio");
    for (const [i, frame] of matteFrames.entries()) {
      await view.evaluate(f => window.tongueStudio?.seek(f), frame);
      check(await settle(view), `seek to matte frame ${frame}`);
      const hash = await view.evaluate(f => window.tongueStudio?.hash(f, 1), frame);
      check(hash === matteHashes[i], `WebCodecs and FFmpeg proxy decodes match at matte frame ${frame}`);
      const pixels = await view.evaluate(() => {
        const canvas = document.querySelector(".stage-canvas");
        if (!(canvas instanceof HTMLCanvasElement)) return [];
        const ctx = canvas.getContext("2d");
        if (!ctx) return [];
        return [1, 3, 5].map(n => [...ctx.getImageData(Math.floor(canvas.width * n / 6), Math.floor(canvas.height / 2), 1, 1).data]);
      });
      const red = frame < 10 ? [0, 128, 255] : [255, 128, 0];
      check(pixels.length === 3 && pixels.every(([r, g, b], i) => Math.abs((r ?? -1000) - (red[i] ?? 0)) <= 4 && Math.abs((g ?? -1000) - (red[i] ?? 0)) <= 4 && (b ?? 0) >= 251), `Studio canvas composites transparent, fractional and opaque bands at frame ${frame}: ${JSON.stringify(pixels)}`);
    }
    await view.close();
  } finally {
    layered.stop();
  }

  console.log("tongue studio --remote <url> (another origin, 60 ms a request):");
  remote = await startStudio(["--remote", `${remoteHost.url}/films/promo/`]);
  const far = await newPage();
  const started = performance.now();
  await far.goto(remote.url);
  check(await settle(far), `opens and settles in ${(performance.now() - started).toFixed(0)} ms`);
  check(await far.locator(".notes-toggle").count() === 0 && (await far.request.get(remote.url + "/api/annotations")).status() === 404, "remote builds offer no project annotation access");
  const remoteHashes = await hashes(far);
  // The remote dist is the edited build now: compare with it.
  const now = await bunFrameHashes(join(project, "dist"), FRAMES, SCALE);
  const sameRemote = remoteHashes.filter((h, i) => h === now[i]).length;
  check(sameRemote === FRAMES.length, `${sameRemote}/${FRAMES.length} frames byte-identical to Bun's`);
  await far.close();
  check(errors.length === 0, errors.length === 0 ? "no page errors" : `page errors:\n        ${errors.join("\n        ")}`);
} finally {
  await browser.close();
  local.stop();
  remote?.stop();
  remoteHost.stop();
}
console.log(failures === 0 ? "\nstudio check passed" : `\n${failures} check(s) failed`);
process.exit(failures === 0 ? 0 : 1);
