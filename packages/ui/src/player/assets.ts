// The player's one fetcher of imported asset files. Files are fetched most urgent first (a lower
// priority number is sooner; a file keeps the most urgent priority anyone asked it at), a few at a
// time, each checked against the hash its build gives it. Every file has a status, and the loader
// says when one changes: that is what readiness, progress bars and "can this frame be drawn
// exactly" are made of. Nothing here knows about frames.
import { MediaFailure } from "@tongue-core/project/media";

export interface AssetFailureInfo {
  readonly message: string;
  readonly reason?: MediaFailure["reason"];
  readonly status?: number;
  readonly retryable?: boolean;
}

export interface AssetFileInfo {
  readonly url?: string;
  /** Relative to the build's assets folder: fonts/inter.ttf. */
  readonly path: string;
  /** Its size, when the build says (0 when unknown). */
  readonly bytes: number;
  /** SHA-256, hex, when the build says. */
  readonly hash: string | null;
}

export type AssetStatus = "waiting" | "loading" | "ready" | "failed";

export interface AssetProgress {
  /** Counts describe the current fetch window when streaming. */
  readonly streaming?: boolean;
  readonly files: number;
  readonly ready: number;
  readonly failed: number;
  /** Bytes of every file, and of those ready (sizes the build gives). */
  readonly bytes: number;
  readonly bytesReady: number;
}

export type FetchBytes = (path: string, signal: AbortSignal) => Promise<Uint8Array>;

interface Entry {
  readonly info: AssetFileInfo;
  status: AssetStatus;
  priority: number;
  data: Uint8Array | null;
  error: string | null;
  abort: AbortController | null;
  used: number;
  failure: MediaFailure | null;
}

async function sha256(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.length);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export class AssetLoader {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<(path: string) => void>();
  private readonly abort = new AbortController();
  private active = 0;
  private clock = 0;
  private readonly retained = new Set<string>();
  onEvict: (path: string) => void = () => {};
  /** A request for `path` was withdrawn before it was answered — its transfer stopped, or it never
   *  started — so whoever waits for the file hears it won't come (and asks again if it still wants it). */
  onCancel: (path: string) => void = () => {};

  constructor(files: ReadonlyArray<AssetFileInfo>, private readonly fetchBytes: FetchBytes, private readonly concurrency = 6, private readonly maxBytes = Infinity) {
    for (const info of files) this.entries.set(info.path, { info, status: "waiting", priority: Number.POSITIVE_INFINITY, data: null, error: null, abort: null, used: 0, failure: null });
  }

  /** Asks for files at a priority: lower is sooner. Files the build doesn't list are ignored. */
  want(paths: Iterable<string>, priority: number): void {
    for (const path of paths) {
      const e = this.entries.get(path);
      if (e) e.used = ++this.clock;
      if (e && priority < e.priority) e.priority = priority;
    }
    this.pump();
  }

  status(path: string): AssetStatus | null {
    return this.entries.get(path)?.status ?? null;
  }

  readonly isReady = (path: string): boolean => this.entries.get(path)?.status === "ready";

  /** A ready file's bytes. */
  data(path: string): Uint8Array | null {
    const entry = this.entries.get(path);
    if (entry) entry.used = ++this.clock;
    return entry?.data ?? null;
  }

  /** Changes the fetch window. Requests outside it are withdrawn, under way or still queued; old data
   *  is evicted under the byte budget. */
  retain(paths: Iterable<string>): void {
    this.retained.clear();
    for (const path of paths) this.retained.add(path);
    for (const [path, entry] of this.entries) {
      if (this.retained.has(path)) continue;
      const queued = entry.status === "waiting" && entry.priority < Number.POSITIVE_INFINITY;
      const transfer = entry.abort !== null && !entry.abort.signal.aborted ? entry.abort : null;
      entry.priority = Number.POSITIVE_INFINITY;
      transfer?.abort();
      if (queued || transfer) this.onCancel(path);
    }
    this.evict();
  }

  get heldBytes(): number { let bytes = 0; for (const entry of this.entries.values()) bytes += entry.data?.length ?? 0; return bytes; }

  private evict(): void {
    let bytes = this.heldBytes;
    const candidates = [...this.entries.values()].filter((entry) => entry.data && !this.retained.has(entry.info.path)).sort((a, b) => a.used - b.used);
    for (const entry of candidates) {
      if (bytes <= this.maxBytes) break;
      bytes -= entry.data?.length ?? 0;
      entry.data = null; entry.status = "waiting"; entry.priority = Infinity;
      this.onEvict(entry.info.path);
      this.changed(entry.info.path);
    }
  }

  /** Why a file failed. */
  error(path: string): string | null {
    return this.entries.get(path)?.error ?? null;
  }

  failure(path: string): AssetFailureInfo {
    const entry = this.entries.get(path), failure = entry?.failure;
    return { message: entry?.error ?? "failed", ...(failure ? { reason: failure.reason, retryable: failure.retryable, ...(failure.status === undefined ? {} : { status: failure.status }) } : {}) };
  }

  failMissing(path: string): void {
    const failure = new MediaFailure({ asset: path, source: "build.json", reason: "invalid", retryable: false, message: `The build does not list required preview file ${path}. Rebuild or repair its prepared-media manifest.` });
    this.entries.set(path, { info: { path, bytes: 0, hash: null }, status: "failed", priority: Infinity, data: null, error: failure.message, abort: null, used: ++this.clock, failure });
    this.changed(path);
  }

  failures(): ReadonlyArray<{ readonly path: string } & AssetFailureInfo> {
    return [...this.entries.values()].filter((entry) => entry.status === "failed").map((entry) => ({ path: entry.info.path, ...this.failure(entry.info.path) }));
  }

  progress(windowOnly = false): AssetProgress {
    let ready = 0, failed = 0, bytes = 0, bytesReady = 0, files = 0;
    for (const e of this.entries.values()) {
      if (windowOnly && !this.retained.has(e.info.path)) continue;
      files++;
      bytes += e.info.bytes;
      if (e.status === "ready") { ready++; bytesReady += e.info.bytes; }
      if (e.status === "failed") failed++;
    }
    return { files, ready, failed, bytes, bytesReady, ...(windowOnly ? { streaming: true } : {}) };
  }

  /** Takes over files another loader (the last build's) already has, where the hashes match: a
   *  rebuild fetches only what changed. Returns the paths taken over. */
  carryOver(previous: AssetLoader): ReadonlyArray<string> {
    const taken: Array<string> = [];
    for (const [path, e] of this.entries) {
      const old = previous.entries.get(path);
      if (!old || old.status !== "ready" || old.data === null || e.info.hash === null || old.info.hash !== e.info.hash) continue;
      e.data = old.data;
      e.status = "ready";
      taken.push(path);
    }
    return taken;
  }

  /** Files that failed go back in the queue. */
  retry(): void {
    for (const e of this.entries.values()) if (e.status === "failed" && e.failure?.reason !== "invalid") { e.status = "waiting"; e.error = null; e.failure = null; }
    this.pump();
  }

  onChange(listener: (path: string) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    this.abort.abort();
    for (const entry of this.entries.values()) entry.abort?.abort();
    this.listeners.clear();
  }

  private changed(path: string): void {
    for (const listener of this.listeners) listener(path);
  }

  /** The most urgent file asked for and not started. */
  private next(): Entry | null {
    let best: Entry | null = null;
    for (const e of this.entries.values()) {
      if (e.status === "waiting" && e.priority < Number.POSITIVE_INFINITY && (!best || e.priority < best.priority)) best = e;
    }
    return best;
  }

  private pump(): void {
    while (this.active < this.concurrency && !this.abort.signal.aborted) {
      const e = this.next();
      if (!e) return;
      this.active++;
      e.status = "loading";
      this.changed(e.info.path);
      void this.load(e).finally(() => {
        this.active--;
        this.pump();
      });
    }
  }

  private async load(e: Entry): Promise<void> {
    const abort = new AbortController();
    e.abort = abort;
    try {
      const data = await this.fetchBytes(e.info.path, AbortSignal.any([this.abort.signal, abort.signal]));
      const integrity = (message: string) => new MediaFailure({ asset: e.info.path, source: e.info.url ?? e.info.path, reason: "integrity", retryable: false, message });
      if (e.info.bytes > 0 && data.length !== e.info.bytes) throw integrity(`its size differs from the build (${data.length} bytes, expected ${e.info.bytes})`);
      if (e.info.hash !== null && (await sha256(data)) !== e.info.hash) throw integrity("its contents don't match the build (the hash differs)");
      e.data = data;
      e.status = "ready";
    } catch (error) {
      if (this.abort.signal.aborted) return;
      if (abort.signal.aborted) { e.status = "waiting"; return; }
      e.status = "failed";
      e.failure = error instanceof MediaFailure ? error : null;
      e.error = error instanceof Error ? error.message : String(error);
    } finally { e.abort = null; }
    this.changed(e.info.path);
    this.evict();
  }
}
