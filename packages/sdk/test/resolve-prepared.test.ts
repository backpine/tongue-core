// `media.resolvePrepared`: a host that keeps prepared media answers for the hosted assets a film
// declares without `prepared`. Each test builds a real project against a real HTTP server, so what
// is asserted is what a build did: which URLs it fetched, and what it wrote.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cp, mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { audio, type Asset } from "@tongue-core/film";
import { parseFilmDoc } from "@tongue-core/project/doc";
import { MediaFailure, type PreparedMedia } from "@tongue-core/project/media";
import { Effect } from "effect";
import type { BuiltProject } from "../src/build/build.ts";
import type { MediaOptions } from "../src/media/cache.ts";
import { prepareMedia } from "../src/media/prepare.ts";
import { buildFilm } from "../src/project.ts";
import * as TongueServices from "../src/TongueServices.ts";

const run = <A, E>(effect: Effect.Effect<A, E, TongueServices.TongueServices>) => Effect.runPromise(effect.pipe(Effect.provide(TongueServices.layer)));
const root = await mkdtemp(join(tmpdir(), "tongue-resolve-prepared-"));

/** Every path the server was asked for, in order. */
const requests: Array<string> = [];
/** What the server answers with, by path: a file on disk, or JSON. */
const served = new Map<string, { readonly file: string } | { readonly json: unknown }>();
const server = Bun.serve({ port: 0, fetch(request) {
  const path = new URL(request.url).pathname;
  requests.push(path);
  const answer = served.get(path) ?? (path.startsWith("/store/") ? { file: join(root, "store", path.slice("/store/".length)) } : null);
  if (answer === null) return new Response("missing", { status: 404 });
  return "json" in answer ? Response.json(answer.json) : new Response(Bun.file(answer.file));
} });
const url = (path: string) => `${server.url.href}${path}`;
const sha256 = async (file: string) => new Bun.CryptoHasher("sha256").update(await readFile(file)).digest("hex");

const ORIGINAL = "originals/voice.wav";
const MANIFEST = "manifests/voice.json";
/** The host's own store, where it keeps the previews it prepared. */
const hostStore = { directory: join(root, "store"), baseUrl: url("store/") };
let voiceHash = "";
let prepared: PreparedMedia;
let caches = 0;
/** A cache nothing has used yet: a build on it has neither the original nor its previews. */
const freshCache = () => join(root, `cache-${caches++}`);

/** A resolver that records the assets it was asked about and answers each with `answer`. */
const host = (answer: (asset: Asset) => string | null) => {
  const asked: Array<Asset> = [];
  const resolvePrepared = (asset: Asset) => Effect.sync(() => { asked.push(asset); return answer(asset); });
  return { asked, resolvePrepared };
};

/** A project whose film plays one sound over a card; `declaration` is the module that declares the sound as `voice`. */
async function project(name: string, declaration: string): Promise<string> {
  const dir = join(root, name);
  await mkdir(join(dir, "scenes"), { recursive: true });
  await Bun.write(join(dir, "tongue.json"), JSON.stringify({ name, tongue: "0.1.0" }));
  await Bun.write(join(dir, "assets.ts"), declaration);
  await Bun.write(join(dir, "scenes/card.tsx"), 'import { scene } from "@tongue-core/film"; export default scene({ name: "card", duration: 60, render: () => <div style={{ width: 160, height: 90, background: "#101010" }} /> });');
  await Bun.write(join(dir, "film.tsx"), 'import { Film, Track, Clip } from "@tongue-core/film"; import card from "./scenes/card.tsx"; import { voice } from "./assets.ts"; export default <Film width={160} height={90} fps={30}><Track id="main"><Clip scene={card} id="card" /></Track><Track id="sound"><Clip audio={voice} id="voice" in={0} out={2} /></Track></Film>;');
  return dir;
}
const hosted = (options: string) => `import { audio } from "@tongue-core/film";\nexport const voice = audio(${JSON.stringify(url(ORIGINAL))}, { name: "voice"${options} });\n`;
const pinned = () => hosted(`, sha256: ${JSON.stringify(voiceHash)}`);

/** film.json, as the build wrote it. */
const filmJson = (built: BuiltProject): string => built.build.files.find((file) => file.path === "film.json")?.text ?? "";
/** The sound, as film.json declares it. */
const declaredSound = async (built: BuiltProject) => (await Effect.runPromise(parseFilmDoc(filmJson(built)))).assets.find((asset) => asset.name === "voice");

const requestsDuring = async <A>(task: () => Promise<A>): Promise<{ readonly value: A; readonly paths: ReadonlyArray<string> }> => {
  const before = requests.length;
  const value = await task();
  return { value, paths: requests.slice(before) };
};

beforeAll(async () => {
  const original = join(root, "voice.wav");
  const made = Bun.spawnSync(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=48000:duration=6", "-ac", "2", "-c:a", "pcm_s16le", original], { stderr: "pipe" });
  if (made.exitCode !== 0) throw new Error(made.stderr.toString());
  voiceHash = await sha256(original);
  served.set(`/${ORIGINAL}`, { file: original });
  // What a host does at ingestion: prepare the original once and keep the manifest at a URL.
  prepared = await run(prepareMedia(audio(url(ORIGINAL), { name: "ingested", sha256: voiceHash }), { cacheDir: freshCache(), store: hostStore }));
  served.set(`/${MANIFEST}`, { json: prepared });
}, 60_000);
afterAll(async () => { server.stop(true); await rm(root, { recursive: true, force: true }); });

describe("media.resolvePrepared", () => {
  test("a hosted asset without `prepared` builds from the manifest the host resolves, and never downloads its original", async () => {
    const dir = await project("resolved", pinned());
    const { asked, resolvePrepared } = host(() => url(MANIFEST));
    const { value: built, paths } = await requestsDuring(() => run(buildFilm(dir, { media: { cacheDir: freshCache(), resolvePrepared } })));

    expect(paths).toEqual([`/${MANIFEST}`]);
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ kind: "audio", name: "voice", source: url(ORIGINAL), sha256: voiceHash });
    // The build lists the host's prepared files, under the name the film gave the asset.
    expect(built.build.manifest.assets.files).toEqual(prepared.files.map((file) => ({ ...file, path: file.path.replace("audio/asset", "audio/voice") })));
    expect(built.build.manifest.originals).toEqual([{ kind: "audio", name: "voice", source: url(ORIGINAL), hash: voiceHash, bytes: prepared.source.bytes }]);
    expect(built.media.duration(audio(url(ORIGINAL), { name: "voice" }))).toBe(prepared.duration ?? null);
  }, 60_000);

  test("the build is the one a declared `prepared` gives, but for the declaration film.json records", async () => {
    const declared = await project("declared", hosted(`, sha256: ${JSON.stringify(voiceHash)}, prepared: ${JSON.stringify(url(MANIFEST))}`));
    const resolved = await project("resolved-twin", pinned());
    const a = await run(buildFilm(declared, { media: { cacheDir: freshCache() } }));
    const b = await run(buildFilm(resolved, { media: { cacheDir: freshCache(), resolvePrepared: host(() => url(MANIFEST)).resolvePrepared } }));

    expect(b.build.manifest.assets).toEqual(a.build.manifest.assets);
    expect(b.build.manifest.originals).toEqual(a.build.manifest.originals);
    expect(await declaredSound(a)).toMatchObject({ sha256: voiceHash, prepared: url(MANIFEST) });
    expect(await declaredSound(b)).toMatchObject({ sha256: voiceHash });
    expect(await declaredSound(b)).not.toHaveProperty("prepared");
  }, 60_000);

  test("an asset that declares `prepared` is never asked about", async () => {
    const dir = await project("declared-first", hosted(`, sha256: ${JSON.stringify(voiceHash)}, prepared: ${JSON.stringify(url(MANIFEST))}`));
    const { asked, resolvePrepared } = host(() => url("manifests/another.json"));
    const { paths } = await requestsDuring(() => run(buildFilm(dir, { media: { cacheDir: freshCache(), resolvePrepared } })));

    expect(asked).toEqual([]);
    expect(paths).toEqual([`/${MANIFEST}`]);
  }, 60_000);

  test("a local file is never asked about", async () => {
    const dir = await project("local", 'import { audio } from "@tongue-core/film";\nexport const voice = audio("voice.wav", { name: "voice" });\n');
    await cp(join(root, "voice.wav"), join(dir, "voice.wav"));
    const { asked, resolvePrepared } = host(() => url(MANIFEST));
    const { paths } = await requestsDuring(() => run(buildFilm(dir, { media: { cacheDir: freshCache(), resolvePrepared } })));

    expect(asked).toEqual([]);
    expect(paths).toEqual([]);
  }, 60_000);

  test("a host that keeps none leaves the build exactly as it is without the hook", async () => {
    const without = await project("no-hook", pinned());
    const withNull = await project("null-hook", pinned());
    const store = { directory: join(root, "builder-store"), baseUrl: url("builder-store/") };
    const { asked, resolvePrepared } = host(() => null);
    const a = await run(buildFilm(without, { media: { cacheDir: freshCache(), store } }));
    const b = await run(buildFilm(withNull, { media: { cacheDir: freshCache(), store, resolvePrepared } }));

    expect(asked).toHaveLength(1);
    expect(b.build.manifest.assets).toEqual(a.build.manifest.assets);
    expect(b.build.manifest.originals).toEqual(a.build.manifest.originals);
    expect(filmJson(b)).toBe(filmJson(a));
  }, 60_000);

  test("a host that keeps none, with nowhere to publish, fails the portable build as it does without the hook", async () => {
    const dir = await project("nowhere", pinned());
    // One cache for both, so the two failures name the same prepared file.
    const cacheDir = freshCache();
    const without = await run(Effect.flip(buildFilm(dir, { media: { cacheDir } })));
    const withNull = await run(Effect.flip(buildFilm(dir, { media: { cacheDir, resolvePrepared: host(() => null).resolvePrepared } })));

    expect(without).toMatchObject({ _tag: "MediaFailure", reason: "storage" });
    expect(withNull).toEqual(without);
  }, 60_000);

  test("a resolved manifest is held to the checks a declared one is", async () => {
    const dir = await project("checked", pinned());
    const build = (manifest: string) => run(Effect.flip(buildFilm(dir, { media: { cacheDir: freshCache(), retryDelayMs: 1, resolvePrepared: host(() => manifest).resolvePrepared } })));
    const serve = (name: string, json: unknown) => { served.set(`/manifests/${name}`, { json }); return url(`manifests/${name}`); };

    expect(await build(serve("another-file.json", { ...prepared, source: { ...prepared.source, hash: "0".repeat(64) } }))).toMatchObject({ _tag: "MediaFailure", reason: "integrity" });
    expect(await build(serve("another-recipe.json", { ...prepared, recipe: "tongue-media/0/audio/original/proxy1/audio1" }))).toMatchObject({ _tag: "MediaFailure", reason: "integrity" });
    expect(await build(serve("another-kind.json", { ...prepared, kind: "video" }))).toMatchObject({ _tag: "MediaFailure", reason: "integrity" });
    expect(await build(serve("no-files.json", { ...prepared, files: [] }))).toMatchObject({ _tag: "MediaFailure", reason: "invalid" });
    expect(await build(serve("not-a-manifest.json", { hello: "world" }))).toMatchObject({ _tag: "MediaFailure", reason: "invalid", source: url("manifests/not-a-manifest.json") });
    expect(await build(url("manifests/missing.json"))).toMatchObject({ _tag: "MediaFailure", reason: "http", status: 404 });
    expect(await build("file:///etc/manifest.json")).toMatchObject({ _tag: "MediaFailure", reason: "invalid" });
    expect(await Bun.file(join(dir, "dist/build.json")).exists()).toBe(false);
  }, 60_000);

  test("a host's failure stops the build with that failure, and nothing is written", async () => {
    const dir = await project("refused", pinned());
    const refusal = new MediaFailure({ asset: "audio:voice", source: url(ORIGINAL), reason: "storage", retryable: false, message: "The host could not reach its storage." });
    const options: MediaOptions = { cacheDir: freshCache(), resolvePrepared: () => Effect.fail(refusal) };
    const { value: failure, paths } = await requestsDuring(() => run(Effect.flip(buildFilm(dir, { media: options }))));

    expect(failure).toBe(refusal);
    expect(paths).toEqual([]);
    expect(await Bun.file(join(dir, "dist/build.json")).exists()).toBe(false);
  }, 60_000);

  test("an unpinned asset takes its identity from the resolved manifest", async () => {
    const dir = await project("unpinned", hosted(""));
    const { value: built, paths } = await requestsDuring(() => run(buildFilm(dir, { media: { cacheDir: freshCache(), resolvePrepared: host(() => url(MANIFEST)).resolvePrepared } })));

    expect(paths).toEqual([`/${MANIFEST}`]);
    expect(built.build.manifest.originals).toEqual([{ kind: "audio", name: "voice", source: url(ORIGINAL), hash: voiceHash, bytes: prepared.source.bytes }]);
  }, 60_000);
});
