import { describe, expect, test } from "bun:test";
import { formatReport, parseJob, parseReport, parseSegment, parseSoundJob, planSegments, ProtocolError, type FilmSource, type SoundJob } from "../src/render/protocol.ts";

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
    for (const r of [
      { kind: "ready", ms: 812 }, { kind: "progress", id: 3, frames: 16 }, { kind: "drawn", id: 3, ms: 1200 },
      { kind: "piece", from: 120, to: 465, out: "/w/a folder/piece-000120.mp4" },
      { kind: "failed", frame: 31, message: "boom at 31\nsecond line \"quoted\"" }, { kind: "failed", frame: null, message: "no film" },
    ] satisfies Parameters<typeof formatReport>[0][]) {
      expect(parseReport(formatReport(r))).toEqual(r);
    }
  });

  test("a worker's stats round-trip through text; anything malformed isn't a report", () => {
    const stats = { frames: 30, times: { decode: 12.5, compose: 3, upload: 40, raster: 210.25, encode: 1, finish: 88 }, decoderStarts: 2, framesSkipped: 14 };
    expect(parseReport(formatReport({ kind: "stats", stats }))).toEqual({ kind: "stats", stats });
    expect(parseReport('stats {"frames":30}')).toBeNull();
    expect(parseReport("stats {not json}")).toBeNull();
    expect(parseReport(`stats ${JSON.stringify({ ...stats, times: { ...stats.times, raster: "slow" } })}`)).toBeNull();
  });

  test("ignore anything else a worker prints", () => {
    expect(parseReport("loading fonts…")).toBeNull();
    expect(parseReport("drawn x 4")).toBeNull();
    expect(parseReport("progress 1")).toBeNull();
    expect(parseReport("piece 0 30 /w/unquoted.mp4")).toBeNull();
  });
});

describe("jobs and segments", () => {
  const job = { protocol: 1, source: { kind: "build", dir: "/f/.tongue/build", manifest: "build.json" }, work: "/f/.tongue/render/render-1", videos: { screen: "/media/screen.mp4" }, assetsDir: "/f/.tongue/assets", scale: 1, raster: "wasm", encoder: "x264", settings: { crf: 18 }, ffmpeg: "ffmpeg", ffprobe: "ffprobe" };

  test("incompatible or unversioned workers fail before asset processing", () => {
    expect(() => parseJob(JSON.stringify({ ...job, protocol: 0 }))).toThrow(/protocol/);
    expect(parseReport("ready 2 450")).toBeNull();
    expect(parseReport("ready 450")).toBeNull();
    expect(() => parseSoundJob("{}")).toThrow(/protocol/);
  });

  test("a job parses, filling in encoder settings", () => {
    const parsed = parseJob(JSON.stringify(job));
    expect(parsed.raster).toBe("wasm");
    expect(parsed.settings.crf).toBe(18);
    expect(parsed.settings.preset).toBe("veryfast");
    expect(parsed.source).toEqual({ kind: "build", dir: "/f/.tongue/build", manifest: "build.json" });
    expect(parsed.videos).toEqual({ screen: "/media/screen.mp4" });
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
    expect(() => parseJob(JSON.stringify({ ...job, videos: { screen: 3 } }))).toThrow('job: "videos.screen" must be a string');
    expect(() => parseJob(JSON.stringify({ ...job, videos: undefined }))).toThrow('job: "videos" must be an object');
  });

  test("a segment parses", () => {
    expect(parseSegment('{"id":2,"from":60,"to":120}')).toEqual({ id: 2, from: 60, to: 120 });
    expect(() => parseSegment('{"id":2,"from":60}')).toThrow(/"to" must be a number/);
  });
});

describe("soundtrack jobs", () => {
  const source: FilmSource = { kind: "build", dir: "/f/.tongue/build", manifest: "build.json" };

  test("each mode parses", () => {
    const mix = { mode: "mix", source, assetsDir: "/a", from: 0, to: 90, wav: "/w/mix.wav", out: "/w/audio.m4a", bitrate: "320k", ffmpeg: "ffmpeg" } satisfies SoundJob;
    expect(parseSoundJob(JSON.stringify({ ...mix, protocol: 1 }))).toEqual(mix);
    const stems = { mode: "stems", source, assetsDir: "/a", stems: [{ clips: ["vo-1", "vo-2"], out: "/w/stem-0.wav" }], bed: "/w/bed.wav" } satisfies SoundJob;
    expect(parseSoundJob(JSON.stringify({ ...stems, protocol: 1 }))).toEqual(stems);
    const sum = { mode: "sum", inputs: ["/w/bed.wav", "/c/x.wav"], out: "/w/mix.wav" } satisfies SoundJob;
    expect(parseSoundJob(JSON.stringify({ ...sum, protocol: 1 }))).toEqual(sum);
    const finish = { mode: "finish", inputs: ["/w/mix.wav"], fps: 30, from: 30, to: 60, wav: "/w/16.wav", out: "/w/audio.m4a", bitrate: "320k", ffmpeg: "ffmpeg" } satisfies SoundJob;
    expect(parseSoundJob(JSON.stringify({ ...finish, protocol: 1 }))).toEqual(finish);
  });

  test("anything else is refused", () => {
    expect(() => parseSoundJob(JSON.stringify({ protocol: 1, mode: "stretch" }))).toThrow('soundtrack: "mode" must be "mix", "stems", "sum" or "finish"');
    expect(() => parseSoundJob(JSON.stringify({ protocol: 1, mode: "stems", source, assetsDir: "/a", stems: [{ clips: [1], out: "/x" }], bed: "/b" }))).toThrow('"clips[0]" must be a string');
    expect(() => parseSoundJob(JSON.stringify({ protocol: 1, mode: "sum", inputs: "/a.wav", out: "/b" }))).toThrow('"inputs" must be an array');
  });
});
