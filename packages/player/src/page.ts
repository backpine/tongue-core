import { createPlayer, type Player } from "./index.ts";

// The ready-made player page: a full-window player with play/pause, a scrub bar, the time, frame
// stepping and a resolution toggle. It is what `tongue dev` serves; any host can serve it too.
//
// Configuration comes from `window.TONGUE_PLAYER = { film, assets, worker, … }` set before this
// script runs, overridden by the page's query string (`?film=/film.js&assets=/assets/`).
//   film     URL of the film module (default "./film.js")
//   assets   base URL of the imported assets (default "./assets/")
//   worker   URL of the worker script (default "./worker.js")
//   title    shown above the player (default: none)
//   video    URL of a rendered MP4; a Download button appears when it exists
//   events   URL of a server-sent events stream; every message reloads the film (live edits)
//   workers  number of frame workers
//   scale    render scale while playing (default 1; the toggle switches to 0.5)
// For automation the page sets `window.tonguePlayer` (the Player) and `window.tongueReady`
// (a promise that settles when the film has loaded).

export interface PageConfig {
  readonly film: string;
  readonly assets: string;
  readonly worker: string;
  readonly title: string | null;
  readonly video: string | null;
  readonly events: string | null;
  readonly workers: number | null;
  readonly scale: number;
}

const isRecord = (v: unknown): v is Readonly<Record<string, unknown>> => typeof v === "object" && v !== null && !Array.isArray(v);

/** The page's configuration: the global object, then the query string. */
export function readConfig(global: unknown, query: string): PageConfig {
  const g = isRecord(global) ? global : {};
  const params = new URLSearchParams(query);
  const text = (key: string): string | null => {
    const fromQuery = params.get(key);
    if (fromQuery !== null && fromQuery !== "") return fromQuery;
    const fromGlobal = g[key];
    return typeof fromGlobal === "string" && fromGlobal !== "" ? fromGlobal : null;
  };
  const number = (key: string): number | null => {
    const raw = params.get(key) ?? g[key];
    const n = typeof raw === "number" ? raw : typeof raw === "string" ? Number(raw) : Number.NaN;
    return Number.isFinite(n) && n > 0 ? n : null;
  };
  return {
    film: text("film") ?? "./film.js",
    assets: text("assets") ?? "./assets/",
    worker: text("worker") ?? "./worker.js",
    title: text("title"),
    video: text("video"),
    events: text("events"),
    workers: number("workers"),
    scale: number("scale") ?? 1,
  };
}

const css = `
.tongue { --bg:#0d0e10; --panel:#16171a; --line:#26282c; --text:#e9e7e2; --dim:#8b8d93; --accent:#f0a64a;
  /* Everything is as wide as the screen, which fits the window: 200px is the header, bar and hint. */
  --aspect:16/9; --w:min(1280px, 100%, calc((100dvh - 200px) * (var(--aspect))));
  min-height:100vh; background:var(--bg); color:var(--text); font:14px/1.4 ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif;
  display:flex; flex-direction:column; align-items:center; padding:24px 16px 32px; box-sizing:border-box; gap:14px; }
.tongue * { box-sizing:border-box; }
.tongue header { width:var(--w); display:flex; align-items:baseline; justify-content:space-between; gap:12px; }
.tongue h1 { font-size:16px; font-weight:600; margin:0; }
.tongue .meta { color:var(--dim); font-variant-numeric:tabular-nums; }
.tongue .screen { width:var(--w); background:#000; border-radius:12px; overflow:hidden; position:relative; box-shadow:0 30px 80px rgba(0,0,0,.5), 0 0 0 1px var(--line); }
.tongue canvas { width:100%; height:auto; display:block; }
.tongue .veil { position:absolute; inset:0; display:grid; place-items:center; padding:24px; text-align:center; color:var(--dim); background:rgba(0,0,0,.45); white-space:pre-wrap; opacity:0; transition:opacity .2s; pointer-events:none; }
.tongue .veil.on { opacity:1; }
.tongue .veil.error { color:#ff9b8a; font-family:ui-monospace,monospace; font-size:13px; }
.tongue .bar { width:var(--w); min-width:min(560px, 100%); display:flex; align-items:center; gap:12px; background:var(--panel); border:1px solid var(--line); border-radius:12px; padding:10px 12px; }
.tongue button, .tongue a.btn { appearance:none; border:1px solid var(--line); background:#1e2023; color:var(--text); border-radius:8px; height:34px; padding:0 12px; font:inherit; cursor:pointer; display:inline-flex; align-items:center; gap:6px; text-decoration:none; white-space:nowrap; }
.tongue button:hover, .tongue a.btn:hover { background:#25282c; }
.tongue button.play { width:44px; justify-content:center; }
.tongue a.btn.primary { background:var(--accent); color:#1a1205; border-color:transparent; font-weight:600; }
.tongue input[type=range] { flex:1; min-width:0; accent-color:var(--accent); }
.tongue .time { font-variant-numeric:tabular-nums; color:var(--dim); min-width:150px; text-align:right; }
.tongue .hint { width:var(--w); min-width:min(560px, 100%); color:var(--dim); font-size:12px; display:flex; justify-content:space-between; gap:12px; flex-wrap:wrap; }
@media (max-width: 640px) {
  .tongue { padding:16px 16px 24px; }
  .tongue .bar { flex-wrap:wrap; row-gap:10px; }
  .tongue input[type=range] { order:-1; flex-basis:100%; }
  .tongue .time { min-width:0; margin-right:auto; text-align:left; }
  .tongue .hint { display:none; }
}
`;

function el<K extends keyof HTMLElementTagNameMap>(tag: K, className = "", text = ""): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${(seconds % 60).toFixed(2).padStart(5, "0")}`;

/** Builds the page into `root` and loads the film. */
export function mountPage(root: HTMLElement, config: PageConfig): { readonly player: Player; readonly ready: Promise<void> } {
  const style = el("style");
  style.textContent = css;
  document.head.append(style);
  const app = el("div", "tongue");
  const header = el("header");
  const title = el("h1", "", config.title ?? "");
  const meta = el("div", "meta");
  header.append(title, meta);
  const screen = el("div", "screen");
  const canvas = el("canvas");
  canvas.width = 1920;
  canvas.height = 1080;
  const veil = el("div", "veil on", "Loading the film…");
  screen.append(canvas, veil);
  const bar = el("div", "bar");
  const playButton = el("button", "play", "▶");
  const scrub = el("input");
  scrub.type = "range";
  scrub.min = "0";
  scrub.max = "0";
  scrub.value = "0";
  const time = el("div", "time");
  const quality = el("button", "", config.scale < 1 ? "Half res" : "Full res");
  const download = el("a", "btn primary", "Download MP4");
  download.style.display = "none";
  bar.append(playButton, scrub, time, quality, download);
  const hint = el("div", "hint");
  hint.append(el("span", "", "Space play/pause · ←/→ one frame · Shift+←/→ one second · Home start"), el("span"));
  app.append(header, screen, bar, hint);
  root.replaceChildren(app);

  const player = createPlayer({ canvas, workerUrl: new URL(config.worker, location.href), workers: config.workers ?? undefined, scale: config.scale });
  const showError = (message: string) => {
    veil.textContent = message;
    veil.className = "veil on error";
  };
  const refresh = () => {
    const info = player.info;
    if (!info) return;
    scrub.value = String(player.frame);
    time.textContent = `${clock(player.frame / info.fps)} · ${player.frame} / ${info.length - 1}`;
  };
  player.on("frame", refresh);
  player.on("load", ({ info }) => {
    veil.className = "veil";
    scrub.max = String(info.length - 1);
    meta.textContent = `${info.width}×${info.height} · ${info.fps} fps · ${clock(info.seconds)}${info.warnings.length ? ` · ${info.warnings.length} warning(s)` : ""}`;
    screen.style.aspectRatio = `${info.width} / ${info.height}`;
    app.style.setProperty("--aspect", `${info.width} / ${info.height}`);
    refresh();
  });
  player.on("error", ({ message }) => showError(message));
  player.on("ended", () => { playButton.textContent = "▶"; });

  const toggle = () => {
    if (player.playing) player.pause();
    else player.play();
    playButton.textContent = player.playing ? "❚❚" : "▶";
  };
  playButton.onclick = toggle;
  scrub.oninput = () => player.seek(Number(scrub.value));
  quality.onclick = () => {
    player.setScale(player.scale < 1 ? 1 : 0.5);
    quality.textContent = player.scale < 1 ? "Half res" : "Full res";
  };
  window.addEventListener("keydown", (e) => {
    if (e.target instanceof HTMLInputElement && e.target.type !== "range") return;
    const fps = player.info?.fps ?? 30;
    if (e.code === "Space") { e.preventDefault(); toggle(); }
    else if (e.code === "ArrowRight") { e.preventDefault(); player.seek(player.frame + (e.shiftKey ? fps : 1)); }
    else if (e.code === "ArrowLeft") { e.preventDefault(); player.seek(player.frame - (e.shiftKey ? fps : 1)); }
    else if (e.code === "Home") { e.preventDefault(); player.seek(0); }
  });

  if (config.video) {
    const url = config.video;
    fetch(url, { method: "HEAD" }).then((r) => {
      if (!r.ok) return;
      download.href = `${url}${url.includes("?") ? "&" : "?"}download=1`;
      download.style.display = "";
    }, () => {});
  }
  if (config.events && typeof EventSource !== "undefined") {
    const events = new EventSource(config.events);
    events.onmessage = () => {
      veil.textContent = "Reloading…";
      veil.className = "veil on";
      player.reload().then(() => { veil.className = "veil"; }, () => {});
    };
  }

  const ready = player.load({ film: new URL(config.film, location.href).href, assets: new URL(config.assets, location.href).href }).then(() => {}, () => {});
  return { player, ready };
}

// Mount when this script is loaded as the page (not when imported for its functions).
if (typeof document !== "undefined" && typeof window !== "undefined") {
  const start = () => {
    const root = document.getElementById("tongue") ?? document.body;
    const { player, ready } = mountPage(root, readConfig(Reflect.get(window, "TONGUE_PLAYER"), location.search));
    Reflect.set(window, "tonguePlayer", player);
    Reflect.set(window, "tongueReady", ready);
  };
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start, { once: true });
  else start();
}
