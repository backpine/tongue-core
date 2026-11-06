import { describe, expect, test } from "bun:test";
import { Effect } from "effect";
import { clipRange, everyFrames, parseFrame, parsePoint, parseRange, spreadFrames, type Planned } from "../src/points.ts";

// Points in a film as people and agents write them, against a 30 fps film of 300 frames with a
// clip "site" on frames 90–180.

const clip = { id: "site", start: 90, end: 180 };
const plan: Planned = {
  fps: 30, length: 300,
  tracks: [{ id: "main", index: 0, kind: "visual", transitions: [], clips: [{ ...clip, track: "main", duration: 90, opacity: 1, blend: "normal", origin: null, source: { kind: "inline", children: [] } }] }],
};
const value = <A, E>(effect: Effect.Effect<A, E>) => Effect.runSync(effect);
const message = <A, E extends { readonly message: string }>(effect: Effect.Effect<A, E>) => Effect.runSync(Effect.flip(effect)).message;

describe("points", () => {
  test("frames, seconds, shares, the end, clips and points inside them", () => {
    expect(["0", "90", "3s", "2.5s", "50%", "end", "site", "site+30", "site+1s", "site+50%"].map((t) => value(parsePoint(plan, t)))).toEqual([0, 90, 90, 75, 150, 300, 90, 120, 120, 135]);
  });

  test("what isn't a point says how to write one", () => {
    expect(message(parsePoint(plan, "1.5"))).toBe('"1.5" isn\'t a whole frame; write seconds as "1.5s".');
    expect(message(parsePoint(plan, "nope"))).toBe('There is no clip "nope" in the film (clips: site).');
    expect(message(parsePoint(plan, "site+x"))).toBe('"site+x": after "+" write frames (30), seconds (1.5s) or a share of the clip (50%).');
    expect(message(parsePoint(plan, "-3"))).toBe('"-3" isn\'t a point in the film: write a frame (90), seconds (3s), a share (50%) or a clip (site, site+30).');
    expect(Effect.runSync(Effect.flip(parsePoint(plan, "nope")))._tag).toBe("InvalidRequest");
  });

  test("a frame to draw: the end is the last frame, past it is refused", () => {
    expect(value(parseFrame(plan, "end"))).toBe(299);
    expect(value(parseFrame(plan, "100%"))).toBe(299);
    expect(message(parseFrame(plan, "400"))).toBe("Frame 400 is past the film's last frame (299).");
    expect(message(parseFrame(plan, "20s"))).toBe('"20s" is frame 600, past the film\'s last frame (299).');
  });

  test("a clip that starts between frames starts on the next whole one", () => {
    const between: Planned = { ...plan, tracks: [{ ...plan.tracks[0], id: "main", index: 0, kind: "visual", transitions: [], clips: (plan.tracks[0]?.clips ?? []).map((c) => ({ ...c, start: 99.5, end: 180 })) }] };
    expect(value(clipRange(between, "site"))).toEqual({ from: 100, to: 180 });
    expect(value(parsePoint(between, "site+30"))).toBe(130);
  });

  test("a range: the film, a clip, or either end moved", () => {
    expect(value(parseRange(plan, {}))).toEqual({ from: 0, to: 300 });
    expect(value(parseRange(plan, { clip: "site" }))).toEqual({ from: 90, to: 180 });
    expect(value(parseRange(plan, { clip: "site", to: "site+1s" }))).toEqual({ from: 90, to: 120 });
    expect(value(parseRange(plan, { from: "1s", to: "end" }))).toEqual({ from: 30, to: 300 });
    expect(value(clipRange(plan, "site"))).toEqual({ from: 90, to: 180 });
  });

  test("frames spread over the film, or every n-th", () => {
    expect(spreadFrames(300, 4)).toEqual([0, 100, 199, 299]);
    expect(spreadFrames(300, 1)).toEqual([0]);
    expect(everyFrames(10, 4)).toEqual([0, 4, 8, 9]);
    expect(everyFrames(9, 4)).toEqual([0, 4, 8]);
  });
});
