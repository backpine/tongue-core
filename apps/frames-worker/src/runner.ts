import {
  allClips, collectAssets, FilmRenderer, loadAssets, parseVideoInfo, PLACEHOLDER_SIZE, planFilm, qoiSize, Raster, summarizePlan, videoInfoPath, videoPosterPath,
  type Asset, type FilmPlan, type LoadedAssets, type LoadedVideo, type VideoAsset,
} from "./engine.ts";
import rasterModule from "./raster.wasm";

// The main module of every film's Dynamic Worker. The film's modules sit next to it (under
// film/), the engine is ./engine.js (what `@tongue-core/film` resolves to) and the raster is a
// precompiled WebAssembly module, since a Worker may not compile one from bytes. The film runs once
// per isolate; frames are pure functions of time, so every request after that only draws.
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
  readonly videos: ReadonlyMap<string, VideoShown>;
}

/** What went wrong, and where: agents fix their film from this. */
class FilmFailure extends Error {
  constructor(readonly phase: "load" | "film" | "assets" | "request" | "render", message: string, readonly detail: string | null = null) {
    super(message);
  }
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null;
const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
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

/** Media lengths from the library's index (seconds, by `kind:name`), so clips that play a file to
 *  its end can be planned without the file. */
async function mediaLengths(library: Library): Promise<ReadonlyMap<string, number>> {
  const out = new Map<string, number>();
  const index: unknown = JSON.parse(new TextDecoder().decode(await library.get("index.json")));
  for (const kind of ["video", "audio"]) {
    const list = isRecord(index) ? index[kind] : undefined;
    if (!Array.isArray(list)) continue;
    for (const entry of list) {
      const name = isRecord(entry) ? entry["name"] : undefined;
      const duration = isRecord(entry) ? entry["duration"] : undefined;
      if (typeof name === "string" && typeof duration === "number") out.set(`${kind}:${name}`, duration);
    }
  }
  return out;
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
  const lengths = await mediaLengths(library).catch((e: unknown) => {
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
  let assets: LoadedAssets;
  try {
    const fetcher = async (path: string) => new Uint8Array(await library.get(path));
    assets = await loadAssets(plan.assets.filter((a) => a.kind !== "video"), fetcher, { audio: false });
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
  const renderer = await FilmRenderer.create(plan, { ...assets, videos }, await Raster.create(rasterModule));
  return { plan, renderer, videos: shown };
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
  if (e instanceof FilmFailure) return json({ error: { phase: e.phase, message: e.message, detail: e.detail } }, e.phase === "render" ? 500 : 400);
  return json({ error: { phase: "render", message: message(e), detail: stack(e) } }, 500);
}

export default {
  async fetch(request: Request, env: unknown): Promise<Response> {
    const url = new URL(request.url);
    try {
      loading ??= load(env);
      const { plan, renderer, videos } = await loading.catch((e: unknown) => {
        loading = null; // a later request starts over
        throw e;
      });
      const placeholders = [...videos].filter(([, how]) => how === "placeholder").map(([name]) => name);
      if (url.pathname === "/info") return json({ ...summarizePlan(plan), videos: Object.fromEntries(videos) });
      if (url.pathname !== "/frame") throw new FilmFailure("request", `Unknown path ${url.pathname}.`);
      const frame = frameAt(plan, url.searchParams.get("at") ?? "0");
      const scale = Number(url.searchParams.get("scale") ?? "0.5");
      if (!(scale >= 0.05 && scale <= 1)) throw new FilmFailure("request", "scale must be from 0.05 to 1.");
      try {
        renderer.render(frame, { scale });
      } catch (e) {
        throw new FilmFailure("render", `Frame ${frame} failed to render: ${message(e)}`, stack(e));
      }
      const { width, height } = renderer.sizeAt(scale);
      // (No timings: a Worker's clock stands still while it computes.)
      return new Response(renderer.png(), {
        headers: {
          "content-type": "image/png",
          "x-tongue-frame": String(frame),
          "x-tongue-size": `${width}x${height}`,
          ...(placeholders.length ? { "x-tongue-video-placeholders": placeholders.join(",") } : {}),
        },
      });
    } catch (e) {
      return failure(e);
    }
  },
};
