import { createPlayer, type FilmSource, type PlayState, type Shown } from "@tongue-core/ui/player";
import type { Lab, Loaded, PlayStats } from "./lab-api.ts";

// The player alone on a page, for the checks and benchmarks: ?workers=4&scale=0.5.

const params = new URLSearchParams(location.search);
const canvas = document.createElement("canvas");
canvas.style.width = "960px";
document.body.append(canvas);
const scale = Number(params.get("scale") ?? "0.5");
const player = createPlayer({ canvas, workerUrl: new URL("./worker.js", location.href), workers: Number(params.get("workers") ?? "4"), mediaAhead: Number(params.get("mediaAhead") ?? "15"), mediaCacheBytes: Number(params.get("mediaCacheBytes") ?? String(64 * 1024 * 1024)), scales: { still: scale, play: scale, draft: scale / 4 } });

const errors: Array<string> = [];
player.on("error", (e) => errors.push(e.message));
window.addEventListener("error", (e) => errors.push(e.message));

let lastShown: Shown | null = null;
const waiting = new Set<{ readonly test: (s: Shown) => boolean; readonly resolve: () => void }>();
player.on("shown", (s) => {
  lastShown = s;
  for (const w of [...waiting]) if (w.test(s)) { waiting.delete(w); w.resolve(); }
});

/** Resolves when what is shown passes `test` (now, or later); rejects after `timeout` ms. */
function until(test: (s: Shown) => boolean, timeout = 30_000): Promise<void> {
  if (lastShown && test(lastShown)) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const entry = { test, resolve: () => { clearTimeout(timer); resolve(); } };
    const timer = setTimeout(() => { waiting.delete(entry); reject(new Error(`timed out waiting for a frame (last shown: ${JSON.stringify(lastShown)}, playhead ${player.frame})`)); }, timeout);
    waiting.add(entry);
  });
}

const exactAt = (frame: number) => (s: Shown) => s.exact && s.frame === frame;
const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
let loadStarted = 0;

const hex = async (bytes: Uint8Array) => {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
};

/** Loads a source; resolves when the first frame is on screen, exact. */
async function measuredLoad(source: FilmSource): Promise<Loaded> {
  loadStarted = performance.now();
  const film = await player.load(source);
  await until(exactAt(player.frame));
  return { ms: performance.now() - loadStarted, frames: film.doc.film.length, width: film.doc.film.width, height: film.doc.film.height };
}

const reads: Array<string> = [];

const lab: Lab = {
  load: (build) => measuredLoad({ build }),
  loadFiles(build) {
    reads.length = 0;
    const folder = new URL(build, location.href);
    return measuredLoad({
      read: async (path, signal) => {
        reads.push(path);
        const response = await fetch(new URL(path, folder), { signal });
        if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
        return new Uint8Array(await response.arrayBuffer());
      },
    });
  },
  reads: () => [...reads],
  ready() {
    return new Promise((resolve) => {
      const check = () => {
        const r = player.readiness;
        if (!r || r.progress.ready + r.progress.failed < r.progress.files) return false;
        resolve({ ms: performance.now() - loadStarted, files: r.progress.files, bytes: r.progress.bytes, failed: r.progress.failed });
        return true;
      };
      if (check()) return;
      const stop = player.on("readiness", () => { if (check()) stop(); });
    });
  },
  ranges: () => player.readiness?.ranges ?? [],
  async hashes(frames, at) {
    const out: Array<string> = [];
    for (const f of frames) out.push(await hex((await player.pixels(f, at)).rgba));
    return out;
  },
  async seeks(frames) {
    const out: Array<number> = [];
    for (const f of frames) {
      // A person jumps a few times a second at most; jumps any closer together are a drag.
      await new Promise((r) => setTimeout(r, 200));
      await nextFrame();
      const started = performance.now();
      player.seek(f);
      await until(exactAt(f));
      out.push(performance.now() - started);
    }
    return out;
  },
  async scrub(from, to, ms) {
    let shown = 0, sharp = 0;
    const stop = player.on("shown", (s) => { shown++; if (s.exact) sharp++; });
    const started = performance.now();
    for (;;) {
      const t = (await nextFrame()) - started;
      if (t >= ms) break;
      player.seek(Math.round(from + ((to - from) * t) / ms));
    }
    stop();
    const seconds = (performance.now() - started) / 1000;
    return { shownPerSecond: shown / seconds, sharpPerSecond: sharp / seconds };
  },
  async play(from, seconds) {
    player.seek(from);
    await until(exactAt(from));
    const frames: Array<number> = [];
    let state: PlayState = player.state, stalls = 0, stallMs = 0, stalledAt = 0, playing = false;
    const offShown = player.on("shown", (s) => { if (playing && frames[frames.length - 1] !== s.frame) frames.push(s.frame); });
    const offState = player.on("state", (e) => {
      if (e.state === "playing") {
        if (!playing) playing = true;
        else if (stalledAt) stallMs += performance.now() - stalledAt;
        stalledAt = 0;
      }
      if (e.state === "buffering" && playing && state === "playing") { stalls++; stalledAt = performance.now(); }
      state = e.state;
    });
    player.play();
    const started = performance.now();
    while (performance.now() - started < seconds * 1000) await nextFrame();
    player.pause();
    offShown();
    offState();
    let skipped = 0;
    for (let i = 1; i < frames.length; i++) skipped += Math.max(0, (frames[i] ?? 0) - (frames[i - 1] ?? 0) - 1);
    const stats: PlayStats = { shown: frames.length, skipped, stalls, stallMs, seconds: (performance.now() - started) / 1000 };
    return stats;
  },
  async mix(from, to) {
    const { left, right } = await player.mix(from, to);
    const both = new Uint8Array(left.byteLength + right.byteLength);
    both.set(new Uint8Array(left.buffer, left.byteOffset, left.byteLength), 0);
    both.set(new Uint8Array(right.buffer, right.byteOffset, right.byteLength), left.byteLength);
    let peak = 0;
    for (const v of left) peak = Math.max(peak, Math.abs(v));
    return { hash: await hex(both), samples: left.length, peak };
  },
  async preview(frame, width) {
    const started = performance.now();
    const bitmap = await player.preview(frame, width);
    const out = { ms: performance.now() - started, width: bitmap.width, height: bitmap.height };
    bitmap.close();
    return out;
  },
  errors: () => errors,
  player,
};
window.lab = lab;
