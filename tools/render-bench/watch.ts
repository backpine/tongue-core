import { readdirSync, readFileSync } from "node:fs";

// Runs a render child and watches it: every descendant process's memory, sampled from /proc and
// grouped by what it is (render workers, video decoders, encoders, the soundtrack), the machine's
// memory, and two guards. A render that leaves less than `minAvailableMiB` free, or runs past its
// time, is stopped with its whole process tree rather than taking the machine down. Afterwards,
// any ffmpeg still running against the render's files is reported (and stopped): a render must
// leave nothing behind.

export type Kind = "coordinator" | "worker" | "decoder" | "encoder" | "soundtrack" | "other";
const KINDS: ReadonlyArray<Kind> = ["coordinator", "worker", "decoder", "encoder", "soundtrack", "other"];

/** Peak memory of one kind of process, in MiB: all of them at once, and the largest one. */
export interface Peak {
  readonly total: number;
  readonly largest: number;
}

export interface Watched {
  readonly code: number;
  readonly stdout: string;
  readonly stderr: string;
  readonly seconds: number;
  readonly peaks: Readonly<Record<Kind, Peak>>;
  /** The machine's used memory at its highest, in MiB. */
  readonly machinePeak: number;
  /** Why the render was stopped, if it was. */
  readonly aborted: string | null;
  /** Processes that outlived the render (their command lines). */
  readonly leftovers: ReadonlyArray<string>;
}

export interface WatchOptions {
  readonly cwd: string;
  readonly timeoutSeconds: number;
  readonly minAvailableMiB: number;
  /** A process still running afterwards whose command line contains one of these is a leftover. */
  readonly markers: ReadonlyArray<string>;
}

interface Proc {
  readonly pid: number;
  readonly ppid: number;
}

function processes(): ReadonlyArray<Proc> {
  const out: Array<Proc> = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      // "pid (comm) state ppid …": comm may hold spaces, so read after its closing parenthesis.
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
      out.push({ pid: Number(name), ppid });
    } catch {
      // Gone between listing and reading.
    }
  }
  return out;
}

function descendants(root: number): ReadonlyArray<number> {
  const children = new Map<number, Array<number>>();
  for (const p of processes()) children.set(p.ppid, [...(children.get(p.ppid) ?? []), p.pid]);
  const out: Array<number> = [];
  const visit = (pid: number) => {
    for (const child of children.get(pid) ?? []) {
      out.push(child);
      visit(child);
    }
  };
  visit(root);
  return out;
}

const read = (path: string): string | null => {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return null;
  }
};

const argsOf = (pid: number): ReadonlyArray<string> => (read(`/proc/${pid}/cmdline`) ?? "").split("\0").filter((a) => a.length > 0);
const rssOf = (pid: number): number => Number(/VmRSS:\s+(\d+)/.exec(read(`/proc/${pid}/status`) ?? "")?.[1] ?? 0) / 1024;

/** What a process in a render's tree is, from its command line. */
export function kindOf(args: ReadonlyArray<string>): Kind {
  const line = args.join(" ");
  if (line.includes("render/worker")) return "worker";
  if (line.includes("soundtrack-process")) return "soundtrack";
  if (!(args[0] ?? "").endsWith("ffmpeg")) return "other";
  // An encoder reads raw frames from its stdin; a decoder seeks into a file and writes raw frames.
  if (args.includes("-i") && args[args.indexOf("-i") + 1] === "-" && args.includes("rawvideo")) return "encoder";
  if (args.includes("-ss") && args.includes("rawvideo")) return "decoder";
  return "other";
}

function machineUsedMiB(): { readonly used: number; readonly available: number } {
  const info = read("/proc/meminfo") ?? "";
  const kib = (key: string) => Number(new RegExp(`${key}:\\s+(\\d+)`).exec(info)?.[1] ?? 0);
  return { used: (kib("MemTotal") - kib("MemAvailable")) / 1024, available: kib("MemAvailable") / 1024 };
}

function killTree(root: number): void {
  for (const pid of [...descendants(root), root]) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

export async function watch(cmd: ReadonlyArray<string>, options: WatchOptions): Promise<Watched> {
  const started = performance.now();
  const child = Bun.spawn([...cmd], { cwd: options.cwd, stdout: "pipe", stderr: "pipe" });
  const stdout = new Response(child.stdout).text();
  const stderr = new Response(child.stderr).text();
  const peaks = new Map<Kind, { total: number; largest: number }>(KINDS.map((k) => [k, { total: 0, largest: 0 }]));
  let machinePeak = 0;
  let aborted: string | null = null;
  const sample = () => {
    const sums = new Map<Kind, { total: number; largest: number }>(KINDS.map((k) => [k, { total: 0, largest: 0 }]));
    for (const pid of [child.pid, ...descendants(child.pid)]) {
      const kind = pid === child.pid ? "coordinator" : kindOf(argsOf(pid));
      const rss = rssOf(pid);
      const sum = sums.get(kind) ?? { total: 0, largest: 0 };
      sums.set(kind, { total: sum.total + rss, largest: Math.max(sum.largest, rss) });
    }
    for (const [kind, sum] of sums) {
      const peak = peaks.get(kind) ?? { total: 0, largest: 0 };
      peaks.set(kind, { total: Math.max(peak.total, sum.total), largest: Math.max(peak.largest, sum.largest) });
    }
    const machine = machineUsedMiB();
    machinePeak = Math.max(machinePeak, machine.used);
    if (aborted === null && machine.available < options.minAvailableMiB) aborted = `memory: only ${Math.round(machine.available)} MiB left free`;
    if (aborted === null && performance.now() - started > options.timeoutSeconds * 1000) aborted = `time: past ${options.timeoutSeconds} s`;
    if (aborted !== null) killTree(child.pid);
  };
  const timer = setInterval(sample, 250);
  const code = await child.exited;
  clearInterval(timer);
  const seconds = (performance.now() - started) / 1000;
  // What outlived it: ffmpeg (or a worker) still running against the render's files.
  await Bun.sleep(500);
  const leftovers = processes()
    .map((p) => ({ pid: p.pid, line: argsOf(p.pid).join(" ") }))
    .filter((p) => p.pid !== process.pid && options.markers.some((m) => p.line.includes(m)) && /ffmpeg|render\/worker|soundtrack-process/.test(p.line));
  for (const p of leftovers) killTree(p.pid);
  const out: Record<Kind, Peak> = { coordinator: { total: 0, largest: 0 }, worker: { total: 0, largest: 0 }, decoder: { total: 0, largest: 0 }, encoder: { total: 0, largest: 0 }, soundtrack: { total: 0, largest: 0 }, other: { total: 0, largest: 0 } };
  for (const [kind, peak] of peaks) out[kind] = { total: Math.round(peak.total), largest: Math.round(peak.largest) };
  return { code, stdout: await stdout, stderr: await stderr, seconds, peaks: out, machinePeak: Math.round(machinePeak), aborted, leftovers: leftovers.map((p) => p.line.slice(0, 200)) };
}
