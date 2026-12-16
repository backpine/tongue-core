import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { availableParallelism, freemem } from "node:os";
import { isRecord } from "../guards.ts";

// How many workers a render runs. One per physical core, as long as the machine has the memory for
// them: a worker's memory is mostly frames, its raster's (the frame in floats, its layers), its
// video decoders' (ffmpeg holds a few dozen decoded frames of a video) and its encoder's, so it is
// estimated from the frame size, the film's largest videos and the encoder. The constants are fitted to the
// render bench's peaks (docs/render-performance.md); they are meant to be a little high. Plain
// TypeScript: the coordinator calls it once.

const MiB = 1024 * 1024;

/** What a worker holds besides frames: Bun, the film, its fonts and images. */
const WORKER_BASE = 500;
/** Float frames the raster keeps at the render's size: the frame and its layers. */
const RASTER_FRAMES = 4;
/** Decoded frames an ffmpeg decoder holds (its references and threads' frames), and its own size. */
const DECODER_FRAMES = 40;
const DECODER_BASE = 30;
/** Frames an encoder holds: x264's lookahead and references, which grow with its preset (fitted to
 *  its peaks at 1080p: 250 MB an encoder at veryfast, 445 at medium, 935 at veryslow); a GPU
 *  encoder's, which are few. A preset not listed counts as the slowest. */
const X264_FRAMES: Readonly<Record<string, number>> = { ultrafast: 60, superfast: 60, veryfast: 80, faster: 100, fast: 120, medium: 145, slow: 180, slower: 300, veryslow: 300 };
const GPU_ENCODER_FRAMES = 50;

/** Frames the encoder `name` holds with x264 `preset`. */
export const encoderFrames = (name: string, preset: string): number => (name === "x264" || name === "x265" ? (X264_FRAMES[preset] ?? 300) : GPU_ENCODER_FRAMES);
/** Videos a worker decodes at once: the two clips of a transition, or a scene's two videos. */
const VIDEOS_AT_ONCE = 2;
/** Of the memory available when the render starts, the share its workers may use. */
const USABLE = 0.8;

export interface WorkerBudget {
  readonly workers: number;
  /** MiB one worker is expected to use at its peak, with its decoders and encoder. */
  readonly perWorker: number;
  /** MiB available when the render started (null where the system doesn't say). */
  readonly available: number | null;
  /** What set the number: the request, the cores, the memory, or how many segments there are. */
  readonly limit: "requested" | "cores" | "memory" | "segments";
}

export interface BudgetInput {
  /** Workers asked for, if any: used as asked. */
  readonly requested: number | undefined;
  /** At most this many (the raster's own limit). */
  readonly most: number;
  readonly segments: number;
  /** The frames drawn, and every video's decoded size. */
  readonly frame: { readonly width: number; readonly height: number };
  readonly videos: ReadonlyArray<{ readonly width: number; readonly height: number }>;
  /** Frames the encoder holds (`encoderFrames`). */
  readonly encoder: number;
  /** MiB available now; null where unknown. */
  readonly available: number | null;
  readonly cores: number;
}

/** MiB a worker is expected to use at its peak. */
export function perWorker(frame: BudgetInput["frame"], videos: BudgetInput["videos"], encoderFrames: number): number {
  const pixels = frame.width * frame.height;
  const raster = (pixels * 16 * RASTER_FRAMES) / MiB;
  const encoder = (pixels * 1.5 * encoderFrames) / MiB;
  const decoders = [...videos]
    .map((v) => (v.width * v.height * 1.5 * DECODER_FRAMES) / MiB + DECODER_BASE)
    .sort((a, b) => b - a)
    .slice(0, VIDEOS_AT_ONCE)
    .reduce((sum, mb) => sum + mb, 0);
  return Math.ceil(WORKER_BASE + raster + encoder + decoders);
}

/** The workers for a render: as asked, else one per physical core, fewer if memory is short. */
export function budget(input: BudgetInput): WorkerBudget {
  const each = perWorker(input.frame, input.videos, input.encoder);
  const cap = (workers: number, limit: WorkerBudget["limit"]): WorkerBudget => {
    const most = Math.max(1, Math.min(input.most, input.segments));
    if (workers <= most) return { workers: Math.max(1, workers), perWorker: each, available: input.available, limit };
    return { workers: most, perWorker: each, available: input.available, limit: input.segments < input.most ? "segments" : limit };
  };
  if (input.requested !== undefined) return cap(input.requested, "requested");
  const cores = Math.max(1, Math.round(input.cores / 2));
  const fit = input.available === null ? cores : Math.max(1, Math.floor((input.available * USABLE) / each));
  return fit < cores ? cap(fit, "memory") : cap(cores, "cores");
}

/** Account for inherited cgroup v2 limits, including a container mounted at the root. */
export function cgroupMemory(host: number, membership: string, read: (file: string) => string): number {
  const group = /^0::(\/.*)$/m.exec(membership)?.[1];
  if (!group) return host;
  const parts = group.split("/").filter(part => part && part !== ".." && part !== ".");
  let available = host;
  for (let i = 0; i <= parts.length; i++) {
    const dir = ["/sys/fs/cgroup", ...parts.slice(0, i)].join("/");
    try {
      const max = read(dir + "/memory.max").trim();
      if (!/^\d+$/.test(max)) continue;
      const used = read(dir + "/memory.current").trim();
      if (/^\d+$/.test(used)) available = Math.min(available, Math.max(0, Math.floor((Number(max) - Number(used)) / MiB)));
    } catch {
      // A controller can be absent or inaccessible at any level.
    }
  }
  return available;
}

/** MiB the system says can be used now without swapping: Linux's MemAvailable, else free memory. */
export function availableMemory(): number | null {
  try {
    const line = /^MemAvailable:\s+(\d+) kB$/m.exec(readFileSync("/proc/meminfo", "utf8"));
    if (line?.[1]) {
      const host = Math.floor(Number(line[1]) / 1024);
      try {
        return cgroupMemory(host, readFileSync("/proc/self/cgroup", "utf8"), file => readFileSync(file, "utf8"));
      } catch {
        return host;
      }
    }
  } catch {
    // Not Linux: fall through.
  }
  if (process.platform === "darwin") {
    // macOS keeps the free list small. Only count reclaimable file cache
    // up to the inactive page count, never compressed or wired pages.
    try {
      const stats = execFileSync("/usr/bin/vm_stat", { encoding: "utf8", timeout: 1000 });
      const page = Number(/page size of (\d+)/.exec(stats)?.[1]);
      const inactive = Number(/Pages inactive:\s+(\d+)/.exec(stats)?.[1]);
      const files = Number(/File-backed pages:\s+(\d+)/.exec(stats)?.[1]);
      const bytes = freemem() + page * Math.min(files, inactive);
      if (Number.isFinite(bytes) && bytes > 0) return Math.floor(bytes / MiB);
    } catch { /* Fall back to the free list. */ }
  }
  const free = freemem();
  return free > 0 ? Math.floor(free / MiB) : null;
}

/** A video's decoded size from its imported facts (`video/<name>/info.json`), or null. */
export function videoSize(text: string): { readonly width: number; readonly height: number } | null {
  try {
    const value: unknown = JSON.parse(text);
    if (!isRecord(value)) return null;
    const { width, height } = value;
    return typeof width === "number" && typeof height === "number" && width > 0 && height > 0 ? { width, height } : null;
  } catch {
    return null;
  }
}

/** Logical processors (two per physical core on most machines). */
export const logicalCores = (): number => availableParallelism();
