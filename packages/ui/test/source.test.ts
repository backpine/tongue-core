import { afterAll, describe, expect, test } from "bun:test";
import { formatBuildDoc, type BuildDoc, type FilmDoc } from "@tongue-core/project/doc";
import { openFiles, openFilm, openSource, SourceError, type FileSource, type OpenedBuild } from "../src/player/source.ts";
import { film, sceneClip } from "./fixtures.ts";

// Where a film comes from: a build served as files (fetched by URL) and the same build read a file
// at a time (a Git commit, memory) open to the same documents, worker files and asset bytes.

const encode = (text: string) => new TextEncoder().encode(text);
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

const doc = {
  ...film([{ id: "main", kind: "visual", clips: [sceneClip("a", "title", 0, 60), sceneClip("b", "card", 60, 40)], transitions: [] }], 100),
  assets: [{ kind: "font", name: "inter", source: "assets/inter.ttf" }],
} satisfies FilmDoc;
const font = encode("a font's bytes");

function buildOf(dir: string): BuildDoc {
  return {
    format: "tongue.build", version: 1, tongue: "0.1.0", project: "p", source: "0".repeat(64), film: "film.json",
    assets: { dir, files: [{ path: "fonts/inter.ttf", bytes: font.length, hash: sha256(font) }] },
  };
}

/** A build's files by path, with its asset files in `dir` (as build.json gives it) at `stored`. */
function filesOf(dir: string, stored: string): ReadonlyMap<string, Uint8Array<ArrayBuffer>> {
  return new Map([
    ["build.json", encode(formatBuildDoc(buildOf(dir)))],
    ["film.json", encode(JSON.stringify(doc))],
    ["scenes/title.000000000000.js", encode("export const title = 1;\n")],
    ["scenes/card.000000000000.js", encode("export const card = 2;\n")],
    [stored, font],
  ]);
}

const FILES = filesOf("assets", "assets/fonts/inter.ttf");

/** A file source over a map, noting each path read and the signal it was read with. */
function memory(files: ReadonlyMap<string, Uint8Array>, manifest?: string) {
  const reads: Array<{ readonly path: string; readonly signal: AbortSignal | undefined }> = [];
  const source: FileSource = {
    read: async (path, signal) => {
      reads.push({ path, signal });
      const bytes = files.get(path);
      if (bytes === undefined) throw new Error("no such file");
      return bytes;
    },
    ...(manifest === undefined ? {} : { manifest }),
  };
  return { source, reads };
}

const server = Bun.serve({
  port: 0,
  fetch: (request) => {
    const bytes = FILES.get(new URL(request.url).pathname.replace(/^\/films\/promo\//, ""));
    return bytes === undefined ? new Response("not found", { status: 404 }) : new Response(bytes);
  },
});
afterAll(() => server.stop(true));
const PAGE = `${server.url.href}studio/`;

/** What the player takes from an opened build, without the asset reader. */
const contents = (opened: OpenedBuild) => ({ manifest: opened.manifest, build: opened.build, doc: opened.doc, files: opened.files, assets: opened.assets });
const asset = (opened: OpenedBuild, path: string) => opened.fetchAsset(path, new AbortController().signal);

describe("a build read a file at a time", () => {
  test("the manifest, film.json and every scene bundle; asset files from the assets folder", async () => {
    const { source, reads } = memory(FILES);
    const opened = await openFiles(source);
    expect(reads.map((r) => r.path)).toEqual(["build.json", "film.json", "scenes/title.000000000000.js", "scenes/card.000000000000.js"]);
    expect(opened.manifest).toBe("build.json");
    expect(opened.doc.film.length).toBe(100);
    expect(Object.keys(opened.files).sort()).toEqual(["build.json", "film.json", "scenes/card.000000000000.js", "scenes/title.000000000000.js"]);
    expect(opened.files["scenes/card.000000000000.js"]).toBe("export const card = 2;\n");
    expect(opened.assets).toEqual([{ path: "fonts/inter.ttf", bytes: font.length, hash: sha256(font) }]);
    expect(await asset(opened, "fonts/inter.ttf")).toEqual(font);
    expect(reads.at(-1)?.path).toBe("assets/fonts/inter.ttf");
  });

  test("opens the same as the build served as files", async () => {
    const served = await openSource({ build: "/films/promo" }, PAGE);
    const read = await openFiles(memory(FILES).source);
    expect(served.base.href).toBe(`${server.url.href}films/promo/`);
    expect(contents(read)).toEqual(contents(served));
    expect(await asset(read, "fonts/inter.ttf")).toEqual(await asset(served, "fonts/inter.ttf"));
  });

  test("another manifest", async () => {
    const files = new Map([...FILES, ["one-scene.json", FILES.get("build.json") ?? new Uint8Array()]]);
    const opened = await openFiles(memory(files, "one-scene.json").source);
    expect(opened.manifest).toBe("one-scene.json");
    expect(Object.keys(opened.files)).toContain("one-scene.json");
  });

  test("an assets folder given with a slash at the end, or as the build's own", async () => {
    for (const [dir, stored] of [["media/", "media/fonts/inter.ttf"], [".", "fonts/inter.ttf"], ["", "fonts/inter.ttf"]] satisfies ReadonlyArray<readonly [string, string]>) {
      const opened = await openFiles(memory(filesOf(dir, stored)).source);
      expect(await asset(opened, "fonts/inter.ttf")).toEqual(font);
    }
  });

  test("the opening reads carry the caller's signal; an asset read carries the loader's", async () => {
    const { source, reads } = memory(FILES);
    const opening = new AbortController();
    const opened = await openFiles(source, opening.signal);
    expect(reads.every((r) => r.signal === opening.signal)).toBe(true);
    const loading = new AbortController();
    await opened.fetchAsset("fonts/inter.ttf", loading.signal);
    expect(reads.at(-1)?.signal).toBe(loading.signal);
  });

  test("a file that can't be read fails with a SourceError naming it", async () => {
    const files = new Map([...FILES].filter(([path]) => path !== "scenes/card.000000000000.js"));
    const failed = await openFiles(memory(files).source).then(() => null, (e: unknown) => e);
    expect(failed).toBeInstanceOf(SourceError);
    expect(failed instanceof Error ? failed.message : "").toBe("scenes/card.000000000000.js couldn't be read: no such file");
    const opened = await openFiles(memory(FILES).source);
    const missing = await asset(opened, "fonts/missing.ttf").then(() => null, (e: unknown) => e);
    expect(missing).toBeInstanceOf(SourceError);
  });

  test("a manifest that isn't a build fails with a SourceError", async () => {
    const files = new Map([...FILES, ["build.json", encode("{}")]]);
    const failed = await openFiles(memory(files).source).then(() => null, (e: unknown) => e);
    expect(failed).toBeInstanceOf(SourceError);
  });
});

describe("openFilm", () => {
  test("a build served as files is fetched; one read a file at a time is read", async () => {
    const { source, reads } = memory(FILES);
    const served = await openFilm({ build: "/films/promo/" }, PAGE);
    const read = await openFilm(source, PAGE);
    expect(reads.length).toBe(4);
    expect(contents(read)).toEqual(contents(served));
  });
});
