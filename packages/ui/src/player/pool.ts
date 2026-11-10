import type { PlanSummary } from "@tongue-core/film";
import { parseFromWorker, parseMediaNeed, type Epoch, type FramePixels, type FrameOutput, type FromWorker, type ToWorker } from "./protocol.ts";

// The workers. Frame workers each do one thing at a time, so nothing piles up inside a worker:
// requests wait here, in one queue ordered by priority (lower is sooner), where requests nobody
// wants any more are dropped before they start. Files go to the workers that use them, in order
// with the requests, so a frame asked for after its files were sent always finds them. One frame
// worker also mixes the soundtrack (only it is sent the audio); one video worker decodes proxies
// for all of them, each frame worker asking it directly over a port of its own. A jump supersedes
// what playback asked before it (`supersede`): the video worker skips those decodes still queued.

export interface FrameResult {
  readonly frame: number;
  readonly scale: number;
  readonly width: number;
  readonly height: number;
  readonly pixels: FramePixels;
  /** How long the worker took. */
  readonly ms: number;
  /** A video's poster stood in for its frames (it has no proxy, or a frame didn't decode). */
  readonly standIn: boolean;
}

/** Which workers a file is for. */
export type FileFor = "frames" | "audio" | "video" | "frames+video";

export interface MixResult {
  readonly sampleRate: number;
  readonly left: Float32Array;
  readonly right: Float32Array;
}

export class Cancelled extends Error {
  override readonly name = "Cancelled";
  constructor() {
    super("The request was dropped before it was drawn.");
  }
}

/** How a frame is asked for. */
export interface FrameRequest {
  readonly output: FrameOutput;
  /** Lower is sooner. */
  readonly priority: number;
  /** Playback's own requests: the ones `cancelWhere` and `wants` see. Default false. */
  readonly playback?: boolean;
  /** Drops the request if it aborts before a worker takes it. */
  readonly signal?: AbortSignal;
}

type Job =
  | { readonly kind: "frame"; readonly frame: number; readonly scale: number; readonly output: FrameOutput; readonly playback: boolean; readonly epoch: Epoch; readonly resolve: (r: FrameResult) => void }
  | { readonly kind: "mix"; readonly from: number; readonly to: number; readonly resolve: (r: MixResult) => void };

interface Request {
  readonly id: number;
  readonly priority: number;
  readonly job: Job;
  readonly reject: (e: Error) => void;
}

interface Slot {
  readonly worker: Worker;
  readonly port: MessagePort;
  opened: boolean;
  /** The request it is working on. */
  current: Request | null;
  /** The last frame it drew: its raster holds that scene's glyphs and pictures. */
  last: number;
}

export interface PoolOptions {
  /** The worker script (@tongue-core/ui/player/worker, bundled). */
  readonly workerUrl: string | URL;
  /** Frame workers. */
  readonly workers: number;
}

export class WorkerPool {
  private readonly slots: ReadonlyArray<Slot>;
  private readonly video: { readonly worker: Worker; readonly port: MessagePort };
  private queue: Array<Request> = [];
  private nextId = 1;
  /** Seeks so far: playback's requests carry the one they were made in. */
  private epoch = 0;
  private opening: { readonly resolve: (info: PlanSummary) => void; readonly reject: (e: Error) => void; waiting: number; info: PlanSummary | null } | null = null;
  /** Called when a worker reports a failure that isn't a request's (a file it couldn't read). */
  onProblem: (message: string) => void = () => {};
  onMediaNeed: (paths: ReadonlyArray<string>) => void = () => {};

  constructor(options: PoolOptions) {
    const videoWorker = new Worker(options.workerUrl, { type: "module" });
    const videoChannel = new MessageChannel();
    videoWorker.postMessage({ role: "video" }, [videoChannel.port2]);
    this.video = { worker: videoWorker, port: videoChannel.port1 };
    this.video.port.onmessage = (event: MessageEvent) => { const paths = parseMediaNeed(event.data); if (paths) this.onMediaNeed(paths); };
    this.slots = Array.from({ length: Math.max(1, options.workers) }, () => {
      const worker = new Worker(options.workerUrl, { type: "module" });
      const channel = new MessageChannel();
      // Its own line to the video worker.
      const toVideo = new MessageChannel();
      this.video.port.postMessage({ kind: "client" }, [toVideo.port2]);
      worker.postMessage({ role: "frames" }, [channel.port2, toVideo.port1]);
      const slot: Slot = { worker, port: channel.port1, opened: false, current: null, last: -1 };
      slot.port.onmessage = (e: MessageEvent) => {
        const msg = parseFromWorker(e.data);
        if (msg) this.received(slot, msg);
      };
      return slot;
    });
  }

  get size(): number {
    return this.slots.length;
  }

  /** Opens a build in every worker (dropping whatever was asked of the last one); resolves once all have. */
  open(manifest: string, files: Readonly<Record<string, string>>): Promise<PlanSummary> {
    for (const r of this.queue) r.reject(new Cancelled());
    this.queue = [];
    this.opening?.reject(new Cancelled());
    this.video.port.postMessage({ kind: "reset" });
    return new Promise((resolve, reject) => {
      this.opening = { resolve, reject, waiting: this.slots.length, info: null };
      for (const slot of this.slots) {
        // What it is drawing now belongs to the last build: its answer is dropped when it comes.
        slot.current?.reject(new Cancelled());
        slot.current = null;
        slot.opened = false;
        this.post(slot, { kind: "open", manifest, files });
      }
    });
  }

  /** Sends an imported file to the workers it is for: audio to the soundtrack's worker only
   *  (decoded there), proxy segments to the video worker. */
  file(path: string, bytes: Uint8Array, to: FileFor): void {
    if (to === "audio") {
      const slot = this.slots[0];
      if (slot) this.post(slot, { kind: "file", path, bytes, audio: true });
      return;
    }
    if (to === "video" || to === "frames+video") this.video.port.postMessage({ kind: "file", path, bytes });
    if (to === "frames" || to === "frames+video") for (const slot of this.slots) this.post(slot, { kind: "file", path, bytes, audio: false });
  }

  forget(path: string): void {
    this.video.port.postMessage({ kind: "forget", path });
    for (const slot of this.slots) this.post(slot, { kind: "forget", path });
  }

  mediaFailed(path: string, message: string): void { this.video.port.postMessage({ kind: "failure", path, message }); }

  /** Draws a frame. Rejects with Cancelled if it is dropped (or its signal aborts) before a worker takes it. */
  frame(frame: number, scale: number, request: FrameRequest): Promise<FrameResult> {
    const playback = request.playback ?? false;
    return new Promise((resolve, reject) => this.enqueue({ kind: "frame", frame, scale, output: request.output, playback, epoch: playback ? this.epoch : null, resolve }, request.priority, reject, request.signal));
  }

  /** The playhead jumped: what playback asked for until now is superseded, and the video worker
   *  skips its decodes still queued (playback asks again for what it still wants). */
  supersede(): void {
    this.epoch++;
    this.video.port.postMessage({ kind: "epoch", epoch: this.epoch });
  }

  /** Mixes the soundtrack between two frames (on the soundtrack's worker). */
  mix(from: number, to: number, priority: number): Promise<MixResult> {
    return new Promise((resolve, reject) => this.enqueue({ kind: "mix", from, to, resolve }, priority, reject));
  }

  /** Whether playback has `frame` queued or being drawn at `scale` or better. */
  wants(frame: number, scale: number): boolean {
    const match = (r: Request | null) => r !== null && r.job.kind === "frame" && r.job.playback && r.job.frame === frame && r.job.scale >= scale;
    return this.slots.some((s) => match(s.current)) || this.queue.some(match);
  }

  /** Frames being drawn right now. */
  drawing(): ReadonlyArray<{ readonly frame: number; readonly scale: number }> {
    return this.slots.flatMap((s) => (s.current?.job.kind === "frame" ? [{ frame: s.current.job.frame, scale: s.current.job.scale }] : []));
  }

  /** Drops queued playback requests `drop` picks (not ones already being drawn). */
  cancelWhere(drop: (frame: number, scale: number) => boolean): void {
    const kept: Array<Request> = [];
    for (const r of this.queue) {
      if (r.job.kind === "frame" && r.job.playback && drop(r.job.frame, r.job.scale)) r.reject(new Cancelled());
      else kept.push(r);
    }
    this.queue = kept;
  }

  dispose(): void {
    for (const r of this.queue) r.reject(new Cancelled());
    this.queue = [];
    for (const slot of this.slots) {
      slot.current?.reject(new Cancelled());
      slot.port.close();
      slot.worker.terminate();
    }
    this.video.port.close();
    this.video.worker.terminate();
  }

  private post(slot: Slot, msg: ToWorker): void {
    slot.port.postMessage(msg);
  }

  private enqueue(job: Job, priority: number, reject: (e: Error) => void, signal?: AbortSignal): void {
    if (signal?.aborted) return reject(new Cancelled());
    const request: Request = { id: this.nextId++, priority, job, reject };
    signal?.addEventListener("abort", () => {
      const at = this.queue.indexOf(request);
      if (at < 0) return;
      this.queue.splice(at, 1);
      reject(new Cancelled());
    }, { once: true });
    // Sorted insert: stable for equal priorities, so requests made in order are drawn in order.
    let at = this.queue.length;
    while (at > 0 && (this.queue[at - 1]?.priority ?? 0) > priority) at--;
    this.queue.splice(at, 0, request);
    this.pump();
  }

  /** Hands the most urgent requests to idle workers. A frame goes to the idle worker that last drew
   *  nearest it: that worker has the scene's glyphs and pictures in its raster already, so the
   *  frame isn't paying for a cold start. Mixes run on the first worker only. */
  private pump(): void {
    for (;;) {
      const idle = this.slots.filter((s) => s.opened && !s.current);
      if (idle.length === 0) return;
      const first = this.slots[0];
      const index = this.queue.findIndex((r) => r.job.kind === "frame" || (first !== undefined && idle.includes(first)));
      const request = index < 0 ? undefined : this.queue[index];
      if (!request) return;
      const job = request.job;
      const slot = job.kind === "mix" ? first : nearest(idle, job.frame);
      if (!slot) return;
      this.queue.splice(index, 1);
      slot.current = request;
      if (job.kind === "frame") {
        slot.last = job.frame;
        this.post(slot, { kind: "frame", id: request.id, frame: job.frame, scale: job.scale, output: job.output, epoch: job.epoch });
      } else this.post(slot, { kind: "mix", id: request.id, from: job.from, to: job.to });
    }
  }

  private received(slot: Slot, msg: FromWorker): void {
    switch (msg.kind) {
      case "opened": {
        slot.opened = true;
        const opening = this.opening;
        if (opening) {
          opening.info ??= msg.info;
          if (--opening.waiting === 0) {
            this.opening = null;
            opening.resolve(opening.info);
          }
        }
        break;
      }
      case "error": {
        if (msg.id === null) {
          if (this.opening && !slot.opened) {
            const opening = this.opening;
            this.opening = null;
            opening.reject(new Error(msg.message));
          } else this.onProblem(msg.message);
          break;
        }
        if (slot.current?.id === msg.id) {
          slot.current.reject(msg.cancelled ? new Cancelled() : new Error(msg.message));
          slot.current = null;
        }
        break;
      }
      case "frame": {
        const current = slot.current;
        if (current?.id === msg.id && current.job.kind === "frame") {
          slot.current = null;
          current.job.resolve({ frame: msg.frame, scale: msg.scale, width: msg.width, height: msg.height, pixels: msg.pixels, ms: msg.ms, standIn: msg.standIn });
        } else if (msg.pixels.kind === "bitmap") msg.pixels.bitmap.close();
        break;
      }
      case "mix": {
        const current = slot.current;
        if (current?.id === msg.id && current.job.kind === "mix") {
          slot.current = null;
          current.job.resolve({ sampleRate: msg.sampleRate, left: msg.left, right: msg.right });
        }
        break;
      }
    }
    this.pump();
  }
}

/** The worker whose last frame is nearest `frame` (one that has drawn nothing yet counts as far). */
function nearest(slots: ReadonlyArray<Slot>, frame: number): Slot | undefined {
  let best: Slot | undefined;
  for (const s of slots) {
    if (!best || distance(s, frame) < distance(best, frame)) best = s;
  }
  return best;
}

const distance = (s: Slot, frame: number) => (s.last < 0 ? Number.MAX_SAFE_INTEGER : Math.abs(s.last - frame));
