// The player's one fetcher of imported asset files. Files are fetched most urgent first (a lower
// priority number is sooner; a file keeps the most urgent priority anyone asked it at), a few at a
// time, each checked against the hash its build gives it. Every file has a status, and the loader
// says when one changes: that is what readiness, progress bars and "can this frame be drawn
// exactly" are made of. Nothing here knows about frames.

export interface AssetFileInfo {
  /** Relative to the build's assets folder: fonts/inter.ttf. */
  readonly path: string;
  /** Its size, when the build says (0 when unknown). */
  readonly bytes: number;
  /** SHA-256, hex, when the build says. */
  readonly hash: string | null;
}

export type AssetStatus = "waiting" | "loading" | "ready" | "failed";

export interface AssetProgress {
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

  constructor(files: ReadonlyArray<AssetFileInfo>, private readonly fetchBytes: FetchBytes, private readonly concurrency = 6) {
    for (const info of files) this.entries.set(info.path, { info, status: "waiting", priority: Number.POSITIVE_INFINITY, data: null, error: null });
  }

  /** Asks for files at a priority: lower is sooner. Files the build doesn't list are ignored. */
  want(paths: Iterable<string>, priority: number): void {
    for (const path of paths) {
      const e = this.entries.get(path);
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
    return this.entries.get(path)?.data ?? null;
  }

  /** Why a file failed. */
  error(path: string): string | null {
    return this.entries.get(path)?.error ?? null;
  }

  progress(): AssetProgress {
    let ready = 0, failed = 0, bytes = 0, bytesReady = 0;
    for (const e of this.entries.values()) {
      bytes += e.info.bytes;
      if (e.status === "ready") { ready++; bytesReady += e.info.bytes; }
      if (e.status === "failed") failed++;
    }
    return { files: this.entries.size, ready, failed, bytes, bytesReady };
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
    for (const e of this.entries.values()) if (e.status === "failed") { e.status = "waiting"; e.error = null; }
    this.pump();
  }

  onChange(listener: (path: string) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  dispose(): void {
    this.abort.abort();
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
    try {
      const data = await this.fetchBytes(e.info.path, this.abort.signal);
      if (e.info.hash !== null && (await sha256(data)) !== e.info.hash) throw new Error("its contents don't match the build (the hash differs)");
      e.data = data;
      e.status = "ready";
    } catch (error) {
      if (this.abort.signal.aborted) return;
      e.status = "failed";
      e.error = error instanceof Error ? error.message : String(error);
    }
    this.changed(e.info.path);
  }
}
