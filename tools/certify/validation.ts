// Pure comparisons for the lossless 320x180 profile. Encoded delivery tiers need separate thresholds.
import type { Studio } from "./bundle.ts";

export function checkTimeline(c: Studio, pts: ReadonlyArray<number>, timeBase: string): string | undefined {
  const [num, den] = timeBase.split("/").map(Number);
  if (!num || !den || num < 0 || den < 0 || pts.length !== c.frames) return "Invalid frame count or time base";
  const i = pts.findIndex((tick, index) => Math.abs(tick * num * c.fps - index * den) > num * c.fps / 2);
  return i < 0 ? undefined : "Unexpected PTS at frame " + i;
}

function semantic(c: Studio, frame: Uint8Array, n: number): string | undefined {
  const y = (x: number, row: number) => frame[row * c.width + x] ?? -1;
  if (c.id === "clock") {
    for (let bit = 0; bit < 7; bit++) {
      const expected = (n >> bit) & 1 ? 235 : 16;
      if (Math.abs(y(32 + 40 * bit, 32) - expected) > 3) return "binary frame ID";
    }
  }
  if (c.id === "black" || c.id === "white") {
    const clear = c.id === "white" ? 235 : 16;
    if (Math.abs(y(4, 90) - clear) > 3 || Math.abs(y(60 + 6*n, 90) - 77) > 5) return "opacity";
  }
  if (c.id === "cut" && Math.abs(y(8, 90) - (n < 15 ? 83 : 141)) > 3) return "cut";
  return undefined;
}

export function checkPicture(c: Studio, expected: Uint8Array, actual: Uint8Array, raster: string) {
  const stride = c.width * c.height * 3 / 2;
  if (actual.length !== expected.length || actual.length !== stride * c.frames) throw new RangeError("Invalid I420 length");
  let first: number | null = null;
  let max = 0, worst = 0, worstMse = 0;
  const errors = new Set<string>();
  const limit = raster === "gpu" ? 6 : 0;
  const curve: number[] = [];
  let previous: Buffer | undefined;
  for (let frame = 0; frame < c.frames; frame++) {
    const start = frame * stride;
    const view = Buffer.from(actual.buffer, actual.byteOffset + start, stride);
    const problem = semantic(c, view, frame);
    if (problem) { first ??= frame; errors.add(problem); }
    if (previous && raster !== "experiment" && (c.id === "variable" || c.id === "freeze")) {
      const held = c.id === "freeze" || (frame < 30 && frame % 3 !== 0);
      if (view.equals(previous) !== held) { first ??= frame; errors.add("source cadence"); }
    }
    previous = view;
    let sum = 0, peak = 0;
    for (let i = start; i < start + stride; i++) {
      const delta = (actual[i] ?? 0) - (expected[i] ?? 0);
      peak = Math.max(peak, Math.abs(delta));
      sum += delta * delta;
    }
    const mse = sum / stride;
    curve.push(Math.sqrt(mse));
    if (mse > worstMse) { worstMse = mse; worst = frame; }
    if (raster !== "experiment" && (peak > limit || mse > 1)) { first ??= frame; errors.add("picture"); }
    max = Math.max(max, peak);
  }
  return { first, worst, max, curve, worstPsnr: worstMse === 0 ? null : 10 * Math.log10(255 ** 2 / worstMse), errors: [...errors] };
}

export function checkSound(expected: Uint8Array, actual: Uint8Array) {
  if (actual.length !== expected.length || actual.length % 4) throw new RangeError("Invalid stereo PCM length");
  const a = new DataView(expected.buffer, expected.byteOffset, expected.byteLength);
  const b = new DataView(actual.buffer, actual.byteOffset, actual.byteLength);
  let first: number | null = null;
  let peak = 0, sum = 0;
  for (let i = 0; i < actual.length; i += 2) {
    const error = Math.abs(a.getInt16(i, true) - b.getInt16(i, true));
    if (error) first ??= Math.floor(i / 4);
    peak = Math.max(peak, error);
    sum += error * error;
  }
  return { first, peak, rms: Math.sqrt(sum / (actual.length / 2)) };
}

export function dependencies(log: string) {
  if (!/execve(at)?\(/.test(log) || !/openat\(/.test(log)) return ["unverified"];
  const forbidden = /(?:\/|")(?:ffmpeg|ffprobe|ffplay)"|lib(?:avcodec|avformat|avutil|avfilter|avdevice|swscale|swresample|postproc)\.so/i;
  return forbidden.test(log) ? ["FFmpeg dependency"] : [];
}

export interface DeviceEvidence {
  readonly decoded: number;
  readonly encoded: number;
  readonly device: string;
  readonly hostFrames: number;
  readonly fallback: boolean;
  readonly retainedSurfaces: number;
}

// Native residency requires both process evidence and measured surface counters.
export function pathProblems(log: string, counters: DeviceEvidence | undefined, frames: number) {
  const issues = dependencies(log);
  if (!counters?.device) return [...new Set([...issues, "unverified"])];
  if (!log.split("\n").some(line => line.includes('"' + counters.device + '"') && /openat\(.* = [0-9]+/.test(line)))
    issues.push("missing device open");
  if (counters.retainedSurfaces !== 0) issues.push("retained surfaces");
  if (counters.decoded < 0 || counters.encoded !== frames) issues.push("surface count");
  if (counters.hostFrames !== 0) issues.push("host transfer");
  if (counters.fallback) issues.push("fallback");
  return issues;
}
