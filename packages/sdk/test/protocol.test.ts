import { describe, expect, test } from "bun:test";
import { formatReport, parseJob, parseReport, parseSegment, planSegments, ProtocolError } from "../src/render/protocol.ts";

describe("planSegments", () => {
  const size = { min: 30, max: 60 };

  test("covers the range exactly, in order, without gaps", () => {
    for (const [from, to, workers] of [[0, 1065, 8], [90, 300, 4], [0, 31, 8], [0, 1, 1], [10, 2000, 3]]) {
      const segments = planSegments(from ?? 0, to ?? 0, workers ?? 1, size);
      expect(segments[0]?.from).toBe(from);
      expect(segments.at(-1)?.to).toBe(to);
      segments.forEach((s, i) => {
        expect(s.to).toBeGreaterThan(s.from);
        if (i > 0) expect(s.from).toBe(segments[i - 1]?.to ?? -1);
      });
    }
  });

  test("keeps segments within bounds and leaves no runt at the end", () => {
    const segments = planSegments(0, 1065, 8, size);
    for (const s of segments.slice(0, -1)) {
      expect(s.to - s.from).toBeGreaterThanOrEqual(size.min);
      expect(s.to - s.from).toBeLessThanOrEqual(size.max);
    }
    const last = segments.at(-1);
    expect(last ? last.to - last.from : 0).toBeGreaterThanOrEqual(size.min / 2);
  });

  test("shrinks segments towards the end", () => {
    const lengths = planSegments(0, 3000, 4, size).map((s) => s.to - s.from);
    expect(lengths[0]).toBe(size.max);
    expect(Math.min(...lengths.slice(-4))).toBeLessThan(size.max);
  });
});

describe("reports", () => {
  test("round-trip through text", () => {
    for (const r of [{ kind: "ready", ms: 812 }, { kind: "progress", id: 3, frames: 16 }, { kind: "done", id: 3, ms: 1200 }, { kind: "failed", frame: 31, message: "boom at 31\nsecond line \"quoted\"" }, { kind: "failed", frame: null, message: "no film" }] satisfies Parameters<typeof formatReport>[0][]) {
      expect(parseReport(formatReport(r))).toEqual(r);
    }
  });

  test("ignore anything else a worker prints", () => {
    expect(parseReport("loading fonts…")).toBeNull();
    expect(parseReport("done x 4")).toBeNull();
    expect(parseReport("progress 1")).toBeNull();
  });
});

describe("jobs and segments", () => {
  const job = { source: { kind: "build", dir: "/f/.tongue/build", manifest: "build.json" }, root: "/f", assetsDir: "/f/.tongue/assets", scale: 1, raster: "wasm", encoder: "x264", settings: { crf: 18 }, ffmpeg: "ffmpeg", ffprobe: "ffprobe" };

  test("a job parses, filling in encoder settings", () => {
    const parsed = parseJob(JSON.stringify(job));
    expect(parsed.raster).toBe("wasm");
    expect(parsed.settings.crf).toBe(18);
    expect(parsed.settings.preset).toBe("veryfast");
    expect(parsed.source).toEqual({ kind: "build", dir: "/f/.tongue/build", manifest: "build.json" });
    expect(parseJob(JSON.stringify({ ...job, source: { kind: "module", film: "/f/film.tsx" } })).source).toEqual({ kind: "module", film: "/f/film.tsx" });
  });

  test("a job's film is a module or a build", () => {
    expect(() => parseJob(JSON.stringify({ ...job, source: { kind: "url", href: "x" } }))).toThrow('job: "source.kind" must be "module" or "build"');
    expect(() => parseJob(JSON.stringify({ ...job, source: { kind: "build", dir: "/f" } }))).toThrow('job: "manifest" must be a string');
  });

  test("unknown rasters, encoders and missing fields are refused", () => {
    expect(() => parseJob(JSON.stringify({ ...job, raster: "metal" }))).toThrow(ProtocolError);
    expect(() => parseJob(JSON.stringify({ ...job, encoder: "av1" }))).toThrow(/unknown encoder "av1"/);
    expect(() => parseJob(JSON.stringify({ ...job, scale: "1" }))).toThrow(/"scale" must be a number/);
    expect(() => parseJob("[]")).toThrow(/JSON object/);
  });

  test("a segment parses", () => {
    expect(parseSegment('{"id":2,"from":60,"to":120,"out":"/w/seg-0002.mp4"}')).toEqual({ id: 2, from: 60, to: 120, out: "/w/seg-0002.mp4" });
    expect(() => parseSegment('{"id":2,"from":60}')).toThrow(/"to" must be a number/);
  });
});
