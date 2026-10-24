import { declaredAssets, planFilm, summarizePlan, type FilmPlan, type MediaInfo } from "@tongue/film";
import { audioClips, collectSounds, FilmRenderer, importedPath, loadAssets, mix, readWav, type Fetcher, type LoadedAssets } from "@tongue/engine";
import { wavSeconds } from "./media.ts";
import { parseToWorker, type FromWorker } from "./protocol.ts";

// A frame worker: the same engine the CLI renders with, in a Web Worker. It imports the film module
// (an ES module whose default export is <Film>), plans it, loads its imported assets, and then
// renders whatever frames the player asks for. The player hands it a MessagePort and talks to it
// only through that port.
//
// The film module must share @tongue/film and @tongue/engine with this worker: bundle the worker
// and the film in one build with code splitting, so both import the same chunks (see README).

interface Session {
  readonly plan: FilmPlan;
  readonly assets: LoadedAssets;
  readonly renderer: FilmRenderer;
  readonly fetcher: Fetcher;
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

function fetcherFor(base: string): Fetcher {
  const root = base.endsWith("/") ? base : `${base}/`;
  return async (path) => {
    const res = await fetch(new URL(root + path, self.location.href));
    if (!res.ok) throw new Error(`${res.status} ${res.statusText} for ${path}`);
    return new Uint8Array(await res.arrayBuffer());
  };
}

async function open(filmUrl: string, assetsUrl: string): Promise<Session> {
  const mod: unknown = await import(/* @vite-ignore */ new URL(filmUrl, self.location.href).href);
  const film: unknown = typeof mod === "object" && mod !== null ? Reflect.get(mod, "default") : undefined;
  const fetcher = fetcherFor(assetsUrl);
  const declared = declaredAssets();
  const assets = await loadAssets(declared, fetcher, { audio: false });
  // Media lengths for clips that play a file to its end: videos from their info, audio from its header.
  const audioSeconds = new Map<string, number>();
  await Promise.all(declared.map(async (asset) => {
    if (asset.kind !== "audio") return;
    const seconds = wavSeconds(await fetcher(importedPath(asset)));
    if (seconds !== null) audioSeconds.set(asset.name, seconds);
  }));
  const media: MediaInfo = {
    duration: (asset) => (asset.kind === "video" ? assets.videos.get(asset.name)?.info.duration ?? null : audioSeconds.get(asset.name) ?? null),
  };
  const plan = planFilm(film, { media });
  return { plan, assets, renderer: await FilmRenderer.create(plan, assets), fetcher };
}

/** The soundtrack: every audio clip plus the scenes' keys and clicks, mixed by the engine. */
async function soundtrack(session: Session) {
  const audio = new Map(session.assets.audio);
  await Promise.all(session.plan.assets.map(async (asset) => {
    if (asset.kind === "audio") audio.set(asset.name, readWav(await session.fetcher(importedPath(asset))));
  }));
  const withAudio: LoadedAssets = { ...session.assets, audio };
  return mix({ frames: session.plan.length, fps: session.plan.fps, clips: audioClips(session.plan, withAudio), sounds: collectSounds(session.plan) });
}

const owned = (data: Float32Array) => {
  const copy = new Float32Array(data.length);
  copy.set(data);
  return copy;
};

self.addEventListener("message", (event: MessageEvent) => {
  const port = event.ports[0];
  if (!port) return;
  const send = (msg: FromWorker, transfer: Array<Transferable> = []) => port.postMessage(msg, transfer);
  let session: Promise<Session> | null = null;

  port.onmessage = async (e: MessageEvent) => {
    const msg = parseToWorker(e.data);
    if (!msg) return;
    if (msg.kind === "init") {
      session = open(msg.film, msg.assets);
      session.then(
        (s) => send({ kind: "ready", info: summarizePlan(s.plan) }),
        (err: unknown) => send({ kind: "error", id: null, message: message(err) }),
      );
      return;
    }
    if (!session) {
      send({ kind: "error", id: msg.kind === "frame" ? msg.id : null, message: "The worker has no film yet (send init first)." });
      return;
    }
    try {
      const s = await session;
      if (msg.kind === "mix") {
        const out = await soundtrack(s);
        const left = owned(out.channels[0] ?? new Float32Array(0));
        const right = owned(out.channels[1] ?? left);
        send({ kind: "mix", sampleRate: out.sampleRate, left, right }, [left.buffer, right.buffer]);
        return;
      }
      const started = performance.now();
      s.renderer.render(msg.frame, { scale: msg.scale });
      const rgba = s.renderer.rgba8();
      const { width, height } = s.renderer.sizeAt(msg.scale);
      const transfer = rgba.buffer instanceof ArrayBuffer ? [rgba.buffer] : [];
      send({ kind: "frame", id: msg.id, frame: msg.frame, scale: msg.scale, width, height, rgba, ms: performance.now() - started }, transfer);
    } catch (err: unknown) {
      send({ kind: "error", id: msg.kind === "frame" ? msg.id : null, message: message(err) });
    }
  };
}, { once: true });
