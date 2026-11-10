import { summarizePlan, type Asset, type FilmPlan, type VideoAsset } from "@tongue-core/film";
import { AssetShelf, audioClips, collectSounds, FilmRenderer, importedFiles, mixWindow, parseProxyInfo, SOUND_SECONDS, type VideoFrameRequest, type VideoFrameSource } from "@tongue-core/engine";
import { planFilmDoc } from "@tongue-core/project/doc";
import { openBuild, type ModuleHost } from "@tongue-core/project/load";
import { Effect } from "effect";
import {
  parseRole, parseToVideo, parseToWorker, parseVideoReply, parseVideoRequest,
  CANCELLED_PREVIEW, MediaCancelled,
  type Epoch, type FramePixels, type FrameOutput, type FromWorker, type VideoFrameGot, type VideoFrameWant, type VideoReply, type VideoRequest,
} from "./protocol.ts";
import { ProxyVideos } from "./video.ts";

// The player's worker script, in one of two roles (named in the first message posted to it):
//
//   frames  the engine the CLI renders with. It opens the build from the text files the player
//           sends (each scene bundle checked against its hash), plans the film, and draws the
//           frames it is asked for. Imported files arrive one at a time onto its shelf, and only
//           frames whose files are all there are asked for, so what it draws is exact. Video
//           frames come from the video worker, over a port of its own.
//   video   decodes video proxies (WebCodecs) for every frame worker: one decoder per video, so
//           each frame is decoded once, in order.

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

// ---------------------------------------------------------------- frames

interface Session {
  readonly strictVideo: boolean;
  readonly plan: FilmPlan;
  readonly shelf: AssetShelf;
  readonly renderer: FilmRenderer;
  /** Which asset each imported file belongs to. */
  readonly files: ReadonlyMap<string, Asset>;
}

/** Bundles become modules through blob URLs: a bundle imports nothing, so it runs as is. */
const blobHost: ModuleHost = {
  load: async (bundle) => {
    const url = URL.createObjectURL(new Blob([bundle.code], { type: "text/javascript" }));
    try {
      const module: unknown = await import(/* @vite-ignore */ url);
      return module;
    } finally {
      URL.revokeObjectURL(url);
    }
  },
};

async function open(manifest: string, files: Readonly<Record<string, string>>): Promise<Session> {
  const reader = async (path: string) => {
    const text = files[path];
    if (text === undefined) throw new Error("the player didn't send it");
    return text;
  };
  const opened = await Effect.runPromise(openBuild(reader, blobHost, manifest));
  const plan = await Effect.runPromise(planFilmDoc(opened.doc, opened.scenes));
  const shelf = new AssetShelf();
  const byPath = new Map<string, Asset>();
  for (const asset of plan.assets) for (const path of importedFiles(asset)) byPath.set(path, asset);
  for (const file of opened.manifest.assets.files) {
    const name = /^audio\/([^/]+)\//.exec(file.path)?.[1];
    const asset = name === undefined ? undefined : plan.assets.find((item) => item.kind === "audio" && item.name === name);
    if (asset) byPath.set(file.path, asset);
  }
  return { plan, shelf, renderer: await FilmRenderer.create(plan, shelf), files: byPath, strictVideo: opened.manifest.assets.files.some((file) => file.url !== undefined) };
}

/** The soundtrack between two frames, with the keys and clicks that start a little before them. */
function soundtrack(s: Session, from: number, to: number) {
  const pad = Math.ceil(SOUND_SECONDS * s.plan.fps) + 1;
  const sounds = collectSounds(s.plan, { from: Math.max(0, from - pad), to });
  return mixWindow({ fps: s.plan.fps, clips: audioClips(s.plan, s.shelf, { from, to }), sounds, from, to });
}

const owned = (data: Float32Array) => {
  const copy = new Float32Array(data.length);
  copy.set(data);
  return copy;
};

/** A frame's pixels to send: an ImageBitmap the player draws at once, or the bytes themselves. */
async function framePixels(rgba: Uint8Array, width: number, height: number, output: FrameOutput): Promise<{ readonly pixels: FramePixels; readonly transfer: Array<Transferable> }> {
  const buffer = rgba.buffer instanceof ArrayBuffer ? rgba.buffer : null;
  if (output === "rgba") return { pixels: { kind: "rgba", rgba }, transfer: buffer ? [buffer] : [] };
  // rgba8() copies out of the raster, so the bitmap can be made over those very bytes.
  const clamped = buffer ? new Uint8ClampedArray(buffer, rgba.byteOffset, rgba.length) : Uint8ClampedArray.from(rgba);
  const bitmap = await createImageBitmap(new ImageData(clamped, width, height));
  return { pixels: { kind: "bitmap", bitmap }, transfer: [bitmap] };
}

/** Video frames this worker has drawn lately (images the raster takes), by video and frame. */
const KEPT_VIDEO_FRAMES = 12;

class VideoFrames implements VideoFrameSource {
  private readonly frames = new Map<string, Uint8Array>();
  private readonly waiting = new Map<number, (reply: VideoReply) => void>();
  private nextId = 1;

  constructor(private readonly port: MessagePort | null) {
    if (port) port.onmessage = (e: MessageEvent) => {
      const reply = parseVideoReply(e.data);
      if (!reply) return;
      this.waiting.get(reply.id)?.(reply);
      this.waiting.delete(reply.id);
    };
  }

  frame(asset: VideoAsset, index: number): Uint8Array | null {
    return this.frames.get(`${asset.name}:${index}`) ?? null;
  }

  has(r: VideoFrameRequest): boolean {
    return this.frames.has(`${r.asset.name}:${r.frame}`);
  }

  reset(): void {
    this.frames.clear();
    for (const [id, resolve] of this.waiting) resolve({ kind: "frames", id, frames: [] });
    this.waiting.clear();
  }

  /** Asks the video worker for frames this worker doesn't have, for a request made in `epoch`; those
   *  it can't decode stay missing. */
  async fetch(wants: ReadonlyArray<VideoFrameRequest>, strict: boolean, epoch: Epoch): Promise<void> {
    const port = this.port;
    if (!port || wants.length === 0) return;
    const id = this.nextId++;
    const reply = await new Promise<VideoReply>((resolve) => {
      this.waiting.set(id, resolve);
      const request: VideoRequest = { kind: "want", id, epoch, frames: wants.map((w) => ({ video: w.asset.name, frame: w.frame })) };
      port.postMessage(request);
    });
    for (const got of reply.frames) {
      if (got.error === CANCELLED_PREVIEW) throw new MediaCancelled(CANCELLED_PREVIEW);
      if (got.error && strict) throw new Error(got.error);
      if (!got.image) continue;
      const key = `${got.video}:${got.frame}`;
      this.frames.delete(key);
      this.frames.set(key, got.image);
      while (this.frames.size > KEPT_VIDEO_FRAMES) {
        const oldest = this.frames.keys().next();
        if (oldest.done) break;
        this.frames.delete(oldest.value);
      }
    }
  }
}

/** Images put in each worker's raster as they arrive. */
const PRELOADED_IMAGES = 8;

function frames(port: MessagePort, videoPort: MessagePort | null): void {
  const send = (msg: FromWorker, transfer: Array<Transferable> = []) => port.postMessage(msg, transfer);
  const video = new VideoFrames(videoPort);
  let session: Promise<Session> | null = null;
  const preloaded = new Set<string>();

  port.onmessage = async (e: MessageEvent) => {
    const msg = parseToWorker(e.data);
    if (!msg) return;
    if (msg.kind === "open") {
      video.reset();
      session = open(msg.manifest, msg.files);
      preloaded.clear();
      session.then(
        (s) => send({ kind: "opened", info: summarizePlan(s.plan) }),
        (err: unknown) => send({ kind: "error", id: null, message: message(err) }),
      );
      return;
    }
    if (!session) {
      send({ kind: "error", id: msg.kind === "file" || msg.kind === "forget" ? null : msg.id, message: "The worker has no build yet (send open first)." });
      return;
    }
    try {
      const s = await session;
      switch (msg.kind) {
        case "forget": {
          const asset = s.files.get(msg.path);
          if (asset?.kind === "image") s.renderer.forgetImage(asset.name);
          s.shelf.remove(msg.path); return;
        }
        case "file": {
          const asset = s.files.get(msg.path);
          if (!asset) return;
          s.shelf.add(asset, msg.path, msg.bytes, msg.audio);
          // The first images (nearest the playhead) go into the raster now, not at the first frame
          // that shows them; a raster keeps what it holds, so not every image of a long film.
          if (asset.kind === "image" && preloaded.size < PRELOADED_IMAGES) {
            preloaded.add(asset.name);
            s.renderer.preloadImage(asset.name);
          }
          return;
        }
        case "mix": {
          const out = soundtrack(s, msg.from, msg.to);
          const left = owned(out.channels[0] ?? new Float32Array(0));
          const right = owned(out.channels[1] ?? left);
          send({ kind: "mix", id: msg.id, sampleRate: out.sampleRate, left, right }, [left.buffer, right.buffer]);
          return;
        }
        case "frame": {
          const started = performance.now();
          // Laid out once to learn which video frames it shows; fetched; laid out again with them.
          let drawn = s.renderer.displayList(msg.frame, { scale: msg.scale, video });
          const missing = drawn.videoFrames.filter((r) => !video.has(r));
          if (missing.length > 0) {
            await video.fetch(missing, s.strictVideo, msg.epoch);
            drawn = s.renderer.displayList(msg.frame, { scale: msg.scale, video });
          }
          const standIn = drawn.videoFrames.some((r) => !video.has(r));
          s.renderer.draw(drawn);
          const { pixels, transfer } = await framePixels(s.renderer.rgba8(), drawn.width, drawn.height, msg.output);
          send({ kind: "frame", id: msg.id, frame: msg.frame, scale: msg.scale, width: drawn.width, height: drawn.height, pixels, ms: performance.now() - started, standIn }, transfer);
          return;
        }
      }
    } catch (err: unknown) {
      send({ kind: "error", id: msg.kind === "file" || msg.kind === "forget" ? null : msg.id, message: message(err), ...(err instanceof MediaCancelled ? { cancelled: true } : {}) });
    }
  };
}

// ---------------------------------------------------------------- video

async function answer(videos: ProxyVideos, request: VideoRequest): Promise<VideoReply> {
  const frames = await Promise.all(request.frames.map(async (want: VideoFrameWant): Promise<VideoFrameGot> => {
    try {
      const decoded = await videos.frame(want.video, want.frame, request.epoch);
      return { ...want, width: decoded.width, height: decoded.height, image: decoded.image, error: null };
    } catch (e) {
      return { ...want, width: 0, height: 0, image: null, error: message(e) };
    }
  }));
  return { kind: "frames", id: request.id, frames };
}

function videoRole(port: MessagePort): void {
  const videos = new ProxyVideos((path) => port.postMessage({ kind: "need", paths: [path] }));
  const proxyOf = (bytes: Uint8Array) => {
    try {
      return parseProxyInfo(bytes);
    } catch {
      return null;
    }
  };
  port.onmessage = (e: MessageEvent) => {
    const msg = parseToVideo(e.data);
    if (!msg) return;
    if (msg.kind === "reset") return videos.reset();
    if (msg.kind === "epoch") return videos.supersede(msg.epoch);
    if (msg.kind === "failure") return videos.fail(msg.path, msg.message);
    if (msg.kind === "forget") return videos.forget(msg.path);
    if (msg.kind === "file") return videos.file(msg.path, msg.bytes, proxyOf);
    const client = e.ports[0];
    if (!client) return;
    // Frames are copied to the frame worker (the ring keeps its own), so nothing is transferred.
    client.onmessage = async (m: MessageEvent) => {
      const request = parseVideoRequest(m.data);
      if (request) client.postMessage(await answer(videos, request));
    };
  };
}

self.addEventListener("message", (event: MessageEvent) => {
  const role = parseRole(event.data);
  const port = event.ports[0];
  if (!role || !port) return;
  if (role === "video") videoRole(port);
  else frames(port, event.ports[1] ?? null);
}, { once: true });
