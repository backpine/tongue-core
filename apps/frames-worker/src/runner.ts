import {
  allClips, collectAssets, FilmRenderer, ImageNotLoaded, importedPath, loadAssets, parseVideoInfo, PLACEHOLDER_SIZE, planFilm, qoiSize, Raster, summarizePlan, videoInfoPath, videoPosterPath,
  type Asset, type DrawnFrame, type FilmPlan, type ImageAsset, type LoadedImage, type LoadedVideo, type VideoAsset,
} from "./engine.ts";
import rasterModule from "./raster.wasm";

// The main module of every film's Dynamic Worker. The film's modules sit next to it (under
// film/), the engine is ./engine.js (what `@tongue-core/film` resolves to) and the raster is a
// precompiled WebAssembly module, since a Worker may not compile one from bytes. The film runs once
// per isolate; frames are pure functions of time, so every request after that only draws.
//
// An isolate has 128 MB, and a film's photos alone can pass that, so an image is fetched when a frame
// asks for it and let go when a frame doesn't draw it. Frames take turns, or one frame could let go
// of what another is about to draw.
//
//   GET /info                         the film's plan: size, length, tracks, clips, assets
//   GET /frame?at=548&scale=0.5       one frame as a PNG; `at` is a frame, "12.5s", "site" or "site+30"

/** Written by the host next to the film's modules; a variable, so the bundler leaves it to the Worker. */
const FILM_ENTRY = "./film-entry.js";

interface Library {
  get(path: string): Promise<ArrayBuffer>;
}

/** How each of the film's videos is shown: no Worker can decode video frames. */
type VideoShown = "poster" | "placeholder";

interface Loaded {
  readonly plan: FilmPlan;
  readonly renderer: FilmRenderer;
  readonly raster: Raster;
  readonly videos: ReadonlyMap<string, VideoShown>;
  /** The images held right now; the renderer reads them, this runner fills and empties them. */
  readonly images: Map<string, LoadedImage>;
  readonly library: Library;
}

/** What went wrong, and where: agents fix their film from this. */
class FilmFailure extends Error {
  constructor(readonly phase: "load" | "film" | "assets" | "request" | "render" | "memory", message: string, readonly detail: string | null = null) {
    super(message);
  }
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const notInLibrary = (kind: string, name: string, path: string) =>
  `Could not load ${kind} "${name}" (${path}): "${path}" is not in the library. Import the film's assets first. (GET /library lists the fonts and images a film can use)`;
const stack = (e: unknown) => (e instanceof Error && e.stack ? e.stack.split("\n").slice(0, 8).join("\n") : null);

function libraryOf(env: unknown): Library {
  const lib = isRecord(env) ? env["LIBRARY"] : undefined;
  if (!isRecord(lib) && typeof lib !== "function") throw new FilmFailure("assets", "The worker has no asset library binding.");
  return {
    get: async (path) => {
      const get = Reflect.get(lib, "get");
      if (typeof get !== "function") throw new FilmFailure("assets", "The asset library cannot be read.");
      const bytes: unknown = await Reflect.apply(get, lib, [path]);
      if (!(bytes instanceof ArrayBuffer)) throw new FilmFailure("assets", `"${path}" is not in the library.`);
      return bytes;
    },
  };
}

interface LibraryIndex {
  /** Media lengths in seconds, by `kind:name`, so clips that play a file to its end can be planned without the file. */
  readonly lengths: ReadonlyMap<string, number>;
  readonly images: ReadonlySet<string>;
}

async function readIndex(library: Library): Promise<LibraryIndex> {
  const out = new Map<string, number>();
  const images = new Set<string>();
  const index: unknown = JSON.parse(new TextDecoder().decode(await library.get("index.json")));
  const listed = isRecord(index) ? index["images"] : undefined;
  if (Array.isArray(listed)) for (const entry of listed) if (isRecord(entry) && typeof entry["name"] === "string") images.add(entry["name"]);
  for (const kind of ["video", "audio"]) {
    const list = isRecord(index) ? index[kind] : undefined;
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const name = isRecord(entry) ? entry["name"] : undefined;
      const duration = isRecord(entry) ? entry["duration"] : undefined;
      if (typeof name === "string" && typeof duration === "number") out.set(`${kind}:${name}`, duration);
    }
  }
  return { lengths: out, images };
}

/** A video's facts and poster from the library, or, when the library doesn't have it, made-up
 *  facts (16:9, the placeholder's shape: its real size is unknown) so the engine draws its
 *  play-mark placeholder. */
async function videoFor(asset: VideoAsset, plan: FilmPlan, library: Library, lengths: ReadonlyMap<string, number>): Promise<{ readonly video: LoadedVideo; readonly shown: VideoShown }> {
  const info = await library.get(videoInfoPath(asset)).then((b) => parseVideoInfo(new Uint8Array(b), asset.name), () => null);
  if (info) {
    const poster = await library.get(videoPosterPath(asset)).then((b) => {
      const qoi = new Uint8Array(b);
      return { qoi, ...qoiSize(qoi) };
    }, () => null);
    return { video: { info, poster }, shown: poster ? "poster" : "placeholder" };
  }
  const duration = lengths.get(`video:${asset.name}`) ?? plan.length / plan.fps;
  const { width, height } = PLACEHOLDER_SIZE;
  return {
    video: { info: { width, height, fps: plan.fps, frames: Math.max(1, Math.ceil(duration * plan.fps)), duration }, poster: null },
    shown: "placeholder",
  };
}

// The film's modules run once per isolate (a failed import fails the same way again), so the
// import and what it declared are kept for the loads that follow a failed one.
let imported: Promise<{ readonly value: unknown; readonly assets: ReadonlyArray<Asset> }> | null = null;

async function load(env: unknown): Promise<Loaded> {
  let loaded: { readonly value: unknown; readonly assets: ReadonlyArray<Asset> };
  try {
    imported ??= collectAssets((): Promise<unknown> => import(FILM_ENTRY));
    loaded = await imported;
  } catch (e) {
    throw new FilmFailure("load", `The film threw while loading: ${message(e)}`, stack(e));
  }
  const library = libraryOf(env);
  const { lengths, images: listed } = await readIndex(library).catch((e: unknown) => {
    throw new FilmFailure("assets", `The asset library's index can't be read: ${message(e)}`);
  });
  const mod = loaded.value;
  let plan: FilmPlan;
  try {
    plan = planFilm(isRecord(mod) ? mod["default"] : undefined, {
      assets: loaded.assets,
      media: { duration: (asset) => lengths.get(`${asset.kind}:${asset.name}`) ?? null },
    });
  } catch (e) {
    throw new FilmFailure("film", message(e), stack(e));
  }
  for (const asset of plan.assets) {
    if (asset.kind === "image" && !listed.has(asset.name)) throw new FilmFailure("assets", notInLibrary("image", asset.name, importedPath(asset)));
  }
  let fonts: Awaited<ReturnType<typeof loadAssets>>;
  try {
    const fetcher = async (path: string) => new Uint8Array(await library.get(path));
    fonts = await loadAssets(plan.assets.filter((a) => a.kind === "font"), fetcher, { audio: false });
  } catch (e) {
    throw new FilmFailure("assets", `${message(e)} (GET /library lists the fonts and images a film can use)`);
  }
  const videos = new Map<string, LoadedVideo>();
  const shown = new Map<string, VideoShown>();
  for (const asset of plan.assets) {
    if (asset.kind !== "video") continue;
    const { video, shown: how } = await videoFor(asset, plan, library, lengths);
    videos.set(asset.name, video);
    shown.set(asset.name, how);
  }
  const images = new Map<string, LoadedImage>();
  const raster = await Raster.create(rasterModule);
  const renderer = await FilmRenderer.create(plan, { ...fonts, images, videos }, raster);
  return { plan, renderer, raster, videos: shown, images, library };
}

async function fetchImage({ images, library }: Loaded, asset: ImageAsset): Promise<void> {
  const path = importedPath(asset);
  const bytes = await library.get(path).catch(() => {
    throw new FilmFailure("assets", notInLibrary("image", asset.name, path));
  });
  const qoi = new Uint8Array(bytes);
  images.set(asset.name, { qoi, ...qoiSize(qoi) });
}

/** A frame's display list, with every image it asks for fetched. */
async function listOf(loaded: Loaded, frame: number, scale: number): Promise<DrawnFrame> {
  for (;;) {
    try {
      return loaded.renderer.displayList(frame, { scale });
    } catch (e) {
      if (!(e instanceof ImageNotLoaded)) throw e;
      await fetchImage(loaded, e.asset);
    }
  }
}

/** Draws a frame holding only the images it uses: the rest go before the new ones are decoded. */
async function draw(loaded: Loaded, frame: number, scale: number): Promise<Uint8Array> {
  const out = await listOf(loaded, frame, scale);
  const kept = new Set(loaded.renderer.keepOnly(out));
  for (const name of loaded.images.keys()) if (!kept.has(name)) loaded.images.delete(name);
  loaded.renderer.draw(out);
  return loaded.renderer.png();
}

let turn: Promise<unknown> = Promise.resolve();
/** Runs `work` once everything asked for before it has finished. */
function inTurn<T>(work: () => Promise<T>): Promise<T> {
  const run = turn.then(work);
  turn = run.catch(() => undefined);
  return run;
}

let loading: Promise<Loaded> | null = null;

/** A frame number from "548", "12.5s", "site" (the clip's first frame) or "site+30". */
function frameAt(plan: FilmPlan, at: string): number {
  const seconds = /^(\d+(?:\.\d+)?)s$/.exec(at);
  let frame: number;
  if (seconds?.[1]) frame = Math.round(Number(seconds[1]) * plan.fps);
  else if (/^\d+$/.test(at)) frame = Number(at);
  else {
    const m = /^([A-Za-z0-9_.-]+)(?:\+(\d+))?$/.exec(at);
    const clips = allClips(plan);
    const clip = m?.[1] ? clips.find((c) => c.id === m[1]) : undefined;
    if (!clip || !m) throw new FilmFailure("request", `"${at}" is not a frame, a time like "12.5s", or a clip (${clips.map((c) => c.id).join(", ")}) with an optional "+frames".`);
    frame = Math.round(clip.start) + Number(m[2] ?? 0);
  }
  if (frame < 0 || frame >= plan.length) throw new FilmFailure("request", `Frame ${frame} is outside the film (0–${plan.length - 1}).`);
  return frame;
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body, null, 2), { status, headers: { "content-type": "application/json" } });

function failure(e: unknown): Response {
  if (e instanceof FilmFailure) return json({ error: { phase: e.phase, message: e.message, detail: e.detail } }, e.phase === "memory" ? 503 : e.phase === "render" ? 500 : 400);
  return json({ error: { phase: "render", message: message(e), detail: stack(e) } }, 500);
}

export default {
  async fetch(request: Request, env: unknown): Promise<Response> {
    const url = new URL(request.url);
    try {
      loading ??= load(env);
      const loaded = await loading.catch((e: unknown) => {
        loading = null; // a later request starts over
        throw e;
      });
      const { plan, renderer, raster, videos } = loaded;
      const placeholders = [...videos].filter(([, how]) => how === "placeholder").map(([name]) => name);
      if (url.pathname === "/info") return json({ ...summarizePlan(plan), videos: Object.fromEntries(videos) });
      if (url.pathname !== "/frame") throw new FilmFailure("request", `Unknown path ${url.pathname}.`);
      const frame = frameAt(plan, url.searchParams.get("at") ?? "0");
      const scale = Number(url.searchParams.get("scale") ?? "0.5");
      if (!(scale >= 0.05 && scale <= 1)) throw new FilmFailure("request", "scale must be from 0.05 to 1.");
      const png = await inTurn(() => draw(loaded, frame, scale)).catch((e: unknown) => {
        if (e instanceof FilmFailure) throw e;
        // A raster that ran out of memory has trapped and can't be used again; the host tries a new isolate.
        if (e instanceof WebAssembly.RuntimeError) {
          loading = null;
          throw new FilmFailure("memory", `Frame ${frame} needs more memory than an isolate has at scale ${scale}. Try a lower scale, or smaller images.`, stack(e));
        }
        throw new FilmFailure("render", `Frame ${frame} failed to render: ${message(e)}`, stack(e));
      });
      const { width, height } = renderer.sizeAt(scale);
      // (No timings: a Worker's clock stands still while it computes.)
      return new Response(png, {
        headers: {
          "content-type": "image/png",
          "x-tongue-frame": String(frame),
          "x-tongue-size": `${width}x${height}`,
          "x-tongue-raster-mb": String(Math.round(raster.memoryBytes / 1e6)),
          ...(placeholders.length ? { "x-tongue-video-placeholders": placeholders.join(",") } : {}),
        },
      });
    } catch (e) {
      return failure(e);
    }
  },
};
