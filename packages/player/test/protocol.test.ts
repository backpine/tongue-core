import { describe, expect, test } from "bun:test";
import type { PlanSummary } from "@tongue/film";
import { parseFromWorker, parsePlanSummary, parseToWorker } from "../src/protocol.ts";

const summary: PlanSummary = {
  width: 640, height: 360, fps: 30, length: 90, seconds: 3,
  tracks: [{ id: "main", kind: "visual", clips: [{ id: "a", kind: "scene", what: "scene a", start: 0, end: 60 }, { id: "b", kind: "video", what: "video v", start: 60, end: 90 }], transitions: [{ style: "fade", from: "a", to: "b", start: 60, end: 70, sharedKeys: null }] }],
  assets: [{ kind: "font", name: "inter", source: "Inter.woff2" }],
  warnings: [],
};

describe("messages to a worker", () => {
  test("well-formed messages parse", () => {
    expect(parseToWorker({ kind: "init", film: "/film.js", assets: "/assets/" })).toEqual({ kind: "init", film: "/film.js", assets: "/assets/" });
    expect(parseToWorker({ kind: "frame", id: 3, frame: 10, scale: 0.5 })).toEqual({ kind: "frame", id: 3, frame: 10, scale: 0.5 });
    expect(parseToWorker({ kind: "mix" })).toEqual({ kind: "mix" });
  });
  test("anything else is dropped", () => {
    expect(parseToWorker(null)).toBeNull();
    expect(parseToWorker({ kind: "frame", id: 3, frame: "10", scale: 1 })).toBeNull();
    expect(parseToWorker({ kind: "frame", id: 3, frame: 10, scale: 0 })).toBeNull();
    expect(parseToWorker({ kind: "init", film: 1, assets: "/" })).toBeNull();
    expect(parseToWorker({ kind: "nope" })).toBeNull();
    expect(parseToWorker([1, 2])).toBeNull();
  });
});

describe("messages from a worker", () => {
  test("ready carries a checked plan summary", () => {
    expect(parseFromWorker({ kind: "ready", info: summary })).toEqual({ kind: "ready", info: summary });
    expect(parseFromWorker({ kind: "ready", info: { ...summary, fps: "30" } })).toBeNull();
    expect(parsePlanSummary({ ...summary, tracks: [{ ...summary.tracks[0], clips: [{ id: "a", kind: "hologram", what: "", start: 0, end: 1 }] }] })).toBeNull();
    expect(parsePlanSummary({ ...summary, tracks: [{ ...summary.tracks[0], transitions: [{ style: "morph", from: "a", to: "b", start: 0, end: 1, sharedKeys: ["x", 2] }] }] })).toBeNull();
  });
  test("frames must carry exactly width × height × 4 bytes", () => {
    const rgba = new Uint8Array(2 * 2 * 4);
    expect(parseFromWorker({ kind: "frame", id: 1, frame: 5, scale: 1, width: 2, height: 2, rgba, ms: 3 })).toMatchObject({ kind: "frame", width: 2, height: 2 });
    expect(parseFromWorker({ kind: "frame", id: 1, frame: 5, scale: 1, width: 3, height: 2, rgba, ms: 3 })).toBeNull();
    expect(parseFromWorker({ kind: "frame", id: 1, frame: 5, scale: 1, width: 2, height: 2, rgba: [0, 0], ms: 3 })).toBeNull();
  });
  test("mixes and errors", () => {
    const left = new Float32Array(4), right = new Float32Array(4);
    expect(parseFromWorker({ kind: "mix", sampleRate: 48000, left, right })).toEqual({ kind: "mix", sampleRate: 48000, left, right });
    expect(parseFromWorker({ kind: "mix", sampleRate: 48000, left: [0], right })).toBeNull();
    expect(parseFromWorker({ kind: "error", id: 7, message: "boom" })).toEqual({ kind: "error", id: 7, message: "boom" });
    expect(parseFromWorker({ kind: "error" })).toEqual({ kind: "error", id: null, message: "unknown error" });
  });
});
