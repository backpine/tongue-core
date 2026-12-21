import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { buildFilm, openFilm } from "../src/project.ts";
import { renderVideo } from "../src/render/pipeline.ts";
import { renderStills } from "../src/render/stills.ts";
import * as TongueServices from "../src/TongueServices.ts";
import { openFiles } from "../../ui/src/player/source.ts";
import { AssetShelf, audioClips, loadAssets, mixWindow } from "@tongue-core/engine";
import { parseBuildDoc } from "@tongue-core/project/doc";
import { mediaRecipe } from "../src/media/prepare.ts";
import { collectAssetsSync, font, image } from "@tongue-core/film";
import { importAssets } from "../src/import/importer.ts";
import type { Project } from "../src/project.ts";
import { studioServer } from "../src/studio/server.ts";

const run = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(effect.pipe(Effect.provide(TongueServices.layer)));
const root = await mkdtemp(join(tmpdir(), "tongue-remote-project-"));
const requests: Array<string> = [];
const files = new Map<string, string>();
const server = Bun.serve({ port: 0, fetch(request) {
  const path = new URL(request.url).pathname; requests.push(path);
  const file = files.get(path) ?? (path.startsWith("/prepared/") ? join(root, "store", path.slice("/prepared/".length)) : null);
  return file ? new Response(Bun.file(file), { headers: { "access-control-allow-origin": "*" } }) : new Response("missing", { status: 404 });
} });
const options = { cacheDir: join(root, "cache"), store: { directory: join(root, "store"), baseUrl: `${server.url.href}prepared/` }, retryDelayMs: 1 };
const hash = async (file: string) => new Bun.CryptoHasher("sha256").update(await readFile(file)).digest("hex");
let remote = "", local = "";

async function project(name: string, external: boolean): Promise<string> {
  const dir = join(root, name); await mkdir(join(dir, "scenes"), { recursive: true });
  await Bun.write(join(dir, "tongue.json"), JSON.stringify({ name, tongue: "0.1.0" }));
  const source = external ? `${server.url.href}originals/screen.mp4` : "screen.mp4";
  const audio = external ? `${server.url.href}originals/voice.wav` : "voice.wav";
  await Bun.write(join(dir, "assets.ts"), `import { video, audio } from "@tongue-core/film";\nexport const screen = video(${JSON.stringify(source)}, { name: "screen", sha256: ${JSON.stringify(await hash(join(root, "screen.mp4")))} });\nexport const voice = audio(${JSON.stringify(audio)}, { name: "voice", sha256: ${JSON.stringify(await hash(join(root, "voice.wav")))} });\n`);
  await Bun.write(join(dir, "scenes/card.tsx"), 'import { scene } from "@tongue-core/film"; import { screen } from "../assets.ts"; export default scene({ name: "card", duration: 240, render: () => <video src={screen} style={{ width: 160, height: 90 }} /> });');
  await Bun.write(join(dir, "film.tsx"), 'import { Film, Track, Clip } from "@tongue-core/film"; import card from "./scenes/card.tsx"; import { voice } from "./assets.ts"; export default <Film width={160} height={90} fps={30}><Track id="main"><Clip scene={card} id="card" /></Track><Track id="audio"><Clip audio={voice} id="voice" in={0} out={8} /></Track></Film>;');
  if (!external) { await cp(join(root, "screen.mp4"), join(dir, "screen.mp4")); await cp(join(root, "voice.wav"), join(dir, "voice.wav")); }
  return dir;
}

beforeAll(async () => {
  const ffmpeg = (...args: ReadonlyArray<string>) => { const result = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", ...args], { stderr: "pipe" }); if (result.exitCode !== 0) throw new Error(result.stderr.toString()); };
  ffmpeg("-f", "lavfi", "-i", "testsrc2=size=160x90:rate=30:duration=8", "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p", join(root, "screen.mp4"));
  ffmpeg("-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=8", "-ac", "2", "-c:a", "pcm_s16le", join(root, "voice.wav"));
  files.set("/originals/screen.mp4", join(root, "screen.mp4")); files.set("/originals/voice.wav", join(root, "voice.wav"));
  remote = await project("remote", true); local = await project("local", false);
}, 60_000);
afterAll(async () => { server.stop(true); await rm(root, { recursive: true, force: true }); });

describe("remote-media workflow", () => {
  test("extensionless image and font URLs prepare the same bytes as local assets", async () => {
    const photo = join(import.meta.dir, "../../templates/templates/social-post/assets/images/dusk.jpg");
    const face = join(import.meta.dir, "fixtures/tiny/fonts/Figtree.woff2");
    files.set("/originals/photo", photo); files.set("/originals/font", face);
    const assets = collectAssetsSync(() => [image(`${server.url.href}originals/photo`, { name: "extensionless-photo", maxSize: 64 }), font(`${server.url.href}originals/font`, { name: "extensionless-font" })]).value;
    const project: Project = { kind: "module", root, film: "", workDir: join(root, "extensionless"), assetsDir: join(root, "extensionless/assets"), outDir: join(root, "extensionless/out") };
    await run(importAssets(project, assets, options));
    const localProject = { ...project, assetsDir: join(root, "extensionless/local-assets") };
    await run(importAssets(localProject, assets.map((asset) => ({ ...asset, source: asset.kind === "image" ? photo : face })), options));
    for (const path of ["images/extensionless-photo.qoi", "fonts/extensionless-font.ttf"]) expect(await readFile(join(project.assetsDir, path))).toEqual(await readFile(join(localProject.assetsDir, path)));
  }, 60_000);
  test("builds a portable registry, with no remote media bytes in the project or dist", async () => {
    const result = await run(buildFilm(remote, { media: options }));
    expect(result.build.manifest.version).toBe(2);
    expect(result.build.manifest.originals?.length).toBe(2);
    expect(result.build.manifest.assets.files.every((file) => file.url?.startsWith(`${server.url.href}prepared/`))).toBe(true);
    expect(await readdir(join(remote, "dist"))).not.toContain("assets");
    expect(await readdir(remote)).not.toContain("screen.mp4");
    const serialized = JSON.stringify(result.build.manifest);
    expect(serialized).not.toContain(root);
  }, 60_000);

  test("a Git-style reader supplies only manifests and scenes; media is fetched directly", async () => {
    const reads: Array<string> = [];
    const opened = await openFiles({ read: async (path) => { reads.push(path); return Bun.file(join(remote, "dist", path)).bytes(); } });
    const file = opened.assets.find((file) => file.path === "video/screen/info.json");
    if (!file) throw new Error("missing video facts");
    await opened.fetchAsset(file.path, new AbortController().signal);
    expect(reads.every((path) => path.endsWith(".json") || path.endsWith(".js"))).toBe(true);
    expect(reads.some((path) => path.startsWith("assets/"))).toBe(false);
  });

  test("concurrent projects share prepared media without sharing declarations or project state", async () => {
    const a = await project("parallel-a", true), b = await project("parallel-b", true);
    const [first, second] = await Promise.all([run(buildFilm(a, { media: options })), run(buildFilm(b, { media: options }))]);
    expect(first.build.manifest.project).toBe("parallel-a"); expect(second.build.manifest.project).toBe("parallel-b");
    expect(first.build.manifest.assets.files).toEqual(second.build.manifest.assets.files);
    expect(first.build.manifest.originals).toEqual(second.build.manifest.originals);
  }, 60_000);

  test("a portable build without a media store reports a storage failure", async () => {
    const dir = await project("missing-store", true);
    const failure = await run(Effect.flip(buildFilm(dir, { media: { cacheDir: options.cacheDir } })));
    expect(failure).toMatchObject({ _tag: "MediaFailure", asset: "media store", reason: "storage", retryable: false });
    expect(await Bun.file(join(dir, "dist/build.json")).exists()).toBe(false);
  }, 60_000);

  test("an invalid storage adapter cannot produce a broken portable build", async () => {
    const dir = await project("invalid-publisher", true);
    const failure = await run(Effect.flip(buildFilm(dir, { media: { cacheDir: options.cacheDir, publish: () => Effect.succeed("file:///not-portable") } })));
    expect(failure).toMatchObject({ _tag: "MediaFailure", reason: "invalid", retryable: false });
    expect(await Bun.file(join(dir, "dist/build.json")).exists()).toBe(false);
  }, 60_000);

  test("a transferred build renders and draws stills identically to local originals", async () => {
    const detached = join(root, "detached"); await cp(join(remote, "dist"), detached, { recursive: true });
    const localFilm = await run(openFilm(local));
    const simultaneous = await Promise.all(Array.from({ length: 8 }, async () => {
      const opened = await run(openFilm(detached, { media: { ...options, cacheDir: join(root, "simultaneous-cache") } }));
      return readFile(join(opened.project.assetsDir, "video/screen/info.json"));
    }));
    expect(simultaneous.every((bytes) => bytes.equals(simultaneous[0] ?? Buffer.alloc(0)))).toBe(true);
    const remoteFilm = await run(openFilm(detached, { media: { ...options, cacheDir: join(root, "render-cache") } }));
    const settings = { raster: "wasm", encoder: "x264", workers: 1, settings: { crf: 0, preset: "ultrafast" }, from: 110, to: 130 } satisfies Parameters<typeof renderVideo>[1];
    const a = await run(renderVideo(localFilm, { ...settings, out: join(root, "local.mp4") }));
    const b = await run(renderVideo(remoteFilm, { ...settings, out: join(root, "remote.mp4") }));
    const decoded = (file: string) => { const result = Bun.spawnSync(["ffmpeg", "-v", "error", "-i", file, "-map", "0:v", "-f", "framemd5", "-"]); if (result.exitCode !== 0) throw new Error(result.stderr.toString()); return result.stdout.toString(); };
    expect(decoded(a.out)).toBe(decoded(b.out));
    const [stillA] = await run(renderStills(localFilm, { frames: [121], scale: 1, outDir: join(root, "stills-a") }));
    const [stillB] = await run(renderStills(remoteFilm, { frames: [121], scale: 1, outDir: join(root, "stills-b") }));
    expect(await readFile(stillA?.path ?? "")).toEqual(await readFile(stillB?.path ?? ""));
    const before = requests.length;
    const offline = await run(openFilm(detached, { media: { ...options, cacheDir: join(root, "render-cache"), request: async () => { throw new Error("offline"); } } }));
    await run(renderStills(offline, { frames: [122], scale: 0.5, outDir: join(root, "offline") }));
    expect(requests.length).toBe(before);
  }, 120_000);

  test("segmented audio is sample-identical across a segment boundary", async () => {
    const film = await run(openFilm(remote, { media: options }));
    const shelf = new AssetShelf();
    const asset = film.assets.find((item) => item.kind === "audio");
    if (!asset) throw new Error("missing voice");
    const build = await Effect.runPromise(parseBuildDoc(await Bun.file(join(remote, "dist/build.json")).text()));
    for (const file of build.assets.files.filter((file) => file.path.startsWith("audio/voice/") && file.url)) shelf.add(asset, file.path, await (await fetch(file.url ?? "")).bytes(), true);
    const full = await loadAssets([asset], (path) => Bun.file(join(film.project.assetsDir, path)).bytes());
    const range = { from: 115, to: 125 };
    const a = mixWindow({ ...range, fps: 30, clips: audioClips(film.plan, full, range), sounds: [] });
    const b = mixWindow({ ...range, fps: 30, clips: audioClips(film.plan, shelf, range), sounds: [] });
    expect(a.channels).toEqual(b.channels);
  }, 60_000);

  test("accepts host-prepared media without downloading the original during a build", async () => {
    const built = await run(buildFilm(remote, { media: options }));
    const original = built.build.manifest.originals?.find((item) => item.kind === "video");
    if (!original) throw new Error("missing identity");
    const media = { format: "tongue.media", version: 1, kind: "video", recipe: mediaRecipe({ kind: "video", name: "asset", source: original.source, maxSize: 1920 }), source: { url: original.source, hash: original.hash, bytes: original.bytes }, duration: 8, files: built.build.manifest.assets.files.filter((file) => file.path.startsWith("video/screen/")).map((file) => ({ ...file, path: file.path.replace("video/screen/", "video/asset/") })) };
    const manifest = join(root, "prepared-video.json"); await Bun.write(manifest, JSON.stringify(media)); files.set("/prepared-video.json", manifest);
    const dir = await project("host-prepared", true);
    await Bun.write(join(dir, "assets.ts"), `import { video } from "@tongue-core/film"; export const screen = video(${JSON.stringify(original.source)}, { name: "screen", sha256: ${JSON.stringify(original.hash)}, prepared: ${JSON.stringify(`${server.url.href}prepared-video.json`)} });`);
    await Bun.write(join(dir, "film.tsx"), 'import { Film, Track, Clip } from "@tongue-core/film"; import card from "./scenes/card.tsx"; export default <Film width={160} height={90} fps={30}><Track id="main"><Clip scene={card} id="card" /></Track></Film>;');
    const before = requests.length;
    await run(buildFilm(dir, { media: { cacheDir: join(root, "fresh-prepared-cache") } }));
    expect(requests.slice(before)).toEqual(["/prepared-video.json"]);
    await Bun.write(manifest, JSON.stringify({ ...media, recipe: "tongue-media/1/video/1920/proxy2/audio4" }));
    expect((await run(buildFilm(dir, { media: options }))).build.manifest.assets.files).toHaveLength(media.files.length);
    await Bun.write(manifest, JSON.stringify({ ...media, recipe: "tongue-media/1/video/64/proxy2/audio4" }));
    const invalid = await run(Effect.flip(buildFilm(dir, { media: options })));
    expect(invalid).toMatchObject({ _tag: "MediaFailure", reason: "integrity" });
  }, 60_000);

  test("a failed original download stops before any render worker starts", async () => {
    const film = await run(openFilm(join(remote, "dist"), { media: { ...options, cacheDir: join(root, "missing-original-cache"), request: (url, signal) => url.includes("/originals/") ? Promise.resolve(new Response("gone", { status: 404 })) : fetch(url, { signal }) } }));
    let started = false;
    const failure = await run(Effect.flip(renderVideo(film, { from: 0, to: 2, out: join(root, "must-not-render.mp4"), onStart: () => { started = true; } })));
    expect(failure).toMatchObject({ _tag: "MediaFailure", reason: "http", status: 404 });
    expect(started).toBe(false);
    expect(await Bun.file(join(root, "must-not-render.mp4")).exists()).toBe(false);
  }, 60_000);

  test("a later media revision cannot change an already opened build", async () => {
    const old = await run(openFilm(remote, { media: options }));
    const declaration = join(remote, "assets.ts");
    const previousText = await Bun.file(declaration).text();
    const replacement = join(root, "replacement.mp4");
    const encoded = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "color=c=red:size=160x90:rate=30:duration=8", "-c:v", "libx264", "-pix_fmt", "yuv420p", replacement]);
    if (encoded.exitCode !== 0) throw new Error(encoded.stderr.toString());
    try {
      files.set("/originals/screen.mp4", replacement);
      await Bun.write(declaration, previousText.replace(await hash(join(root, "screen.mp4")), await hash(replacement)));
      const next = await run(openFilm(remote, { media: options }));
      expect(next.project.assetsDir).not.toBe(old.project.assetsDir);
      const [a] = await run(renderStills(old, { frames: [121], scale: 1, outDir: join(root, "old-revision") }));
      const [b] = await run(renderStills(next, { frames: [121], scale: 1, outDir: join(root, "new-revision") }));
      expect(await readFile(a?.path ?? "")).toEqual(await readFile(join(root, "stills-a/f00121.png")));
      expect(await readFile(a?.path ?? "")).not.toEqual(await readFile(b?.path ?? ""));
    } finally { files.set("/originals/screen.mp4", join(root, "screen.mp4")); await Bun.write(declaration, previousText); }
  }, 60_000);

  test("Studio automatically serves cached previews on the origin used by the client", async () => {
    const ready = Promise.withResolvers<string>();
    const abort = new AbortController();
    const serving = Effect.runPromiseExit(studioServer(remote, { port: 0, hostname: "0.0.0.0", watch: false, media: { cacheDir: options.cacheDir }, ready: ready.resolve }).pipe(Effect.provide(TongueServices.layer)), { signal: abort.signal });
    try {
      const url = (await ready.promise).replace("localhost", "127.0.0.1");
      const manifest = await Effect.runPromise(parseBuildDoc(await (await fetch(`${url}/build/build.json`)).text()));
      expect(manifest.assets.files.every((file) => file.url?.startsWith(`${url}/media/`))).toBe(true);
      const info = manifest.assets.files.find((file) => file.path === "video/screen/info.json");
      if (!info?.url) throw new Error("missing video metadata");
      expect((await fetch(info.url)).status).toBe(200);
    } finally { abort.abort(); await serving; }
  }, 60_000);
});
