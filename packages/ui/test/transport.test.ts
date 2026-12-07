import { describe, expect, test } from "bun:test";
import { Transport, type TickInput } from "../src/player/transport.ts";

// The playhead and its clock, with time passed in: paused, buffering, playing, waiting, ending.

const input = (now: number, over: Partial<TickInput> = {}): TickInput => ({ now, first: 0, last: 299, showable: () => true, canStart: () => true, ...over });

describe("Transport", () => {
  test("paused, the playhead moves only by seeking (clamped to the bounds)", () => {
    const t = new Transport(30);
    expect(t.tick(input(5)).frame).toBe(0);
    t.seek(120.6, 0, 299);
    expect(t.playhead).toBe(121);
    t.seek(9000, 0, 299);
    expect(t.playhead).toBe(299);
    expect(t.state).toBe("paused");
  });

  test("play waits until it can start, then the clock moves the playhead", () => {
    const t = new Transport(30);
    t.seek(30, 0, 299);
    t.play(0, 299);
    expect(t.state).toBe("buffering");
    expect(t.tick(input(1, { canStart: () => false })).started).toBe(false);
    const start = t.tick(input(2));
    expect([start.started, start.frame, t.state]).toEqual([true, 30, "playing"]);
    expect(t.tick(input(2.5)).frame).toBe(45);
    expect(t.tick(input(3)).frame).toBe(60);
  });

  test("a frame that isn't there stops the clock at it, and playing resumes from there", () => {
    const t = new Transport(30);
    t.play(0, 299);
    t.tick(input(0));
    const stalled = t.tick(input(1, { showable: (f) => f < 20 }));
    expect([stalled.stopped, stalled.frame, t.state]).toEqual([true, 30, "buffering"]);
    // Ready again a second later: the clock restarts at 30, not at 60.
    const resumed = t.tick(input(2));
    expect([resumed.started, resumed.frame]).toEqual([true, 30]);
    expect(t.tick(input(2.5)).frame).toBe(45);
  });

  test("a seek while playing restarts the clock from the new frame", () => {
    const t = new Transport(30);
    t.play(0, 299);
    t.tick(input(0));
    t.tick(input(1));
    t.seek(200, 0, 299);
    expect(t.state).toBe("buffering");
    expect(t.tick(input(1.2)).started).toBe(true);
    expect(t.tick(input(1.7)).frame).toBe(215);
  });

  test("playback ends on the last frame (of a range too); play again starts over", () => {
    const t = new Transport(30);
    t.seek(50, 50, 80);
    t.play(50, 80);
    t.tick(input(0, { first: 50, last: 80 }));
    const end = t.tick(input(2, { first: 50, last: 80 }));
    expect([end.ended, end.stopped, end.frame, t.state]).toEqual([true, true, 80, "paused"]);
    t.play(50, 80);
    expect(t.playhead).toBe(50);
  });

  test("the clock never runs backwards (a clock read before the start)", () => {
    const t = new Transport(30);
    t.seek(100, 0, 299);
    t.play(0, 299);
    t.tick(input(10));
    expect(t.tick(input(9.5)).frame).toBe(100);
  });

  test("changing speed during playback reanchors after buffering and preserves the exact range end", () => {
    const t = new Transport(30);
    t.play(0, 299);
    t.tick(input(0));
    expect(t.tick(input(1)).frame).toBe(30);
    expect(t.setPlaybackRate(4.5)).toBe(true);
    expect([t.playbackRate, t.step, t.playhead, t.state]).toEqual([4, 4, 30, "buffering"]);
    expect(t.tick(input(5, { canStart: () => false })).frame).toBe(30);
    expect(t.tick(input(6, { startDelay: 0.05 })).started).toBe(true);
    expect(t.tick(input(6.04)).frame).toBe(30);
    expect(t.tick(input(6.55)).frame).toBe(90);
    expect(t.tick(input(7.05, { last: 101 }))).toEqual({ frame: 101, started: false, stopped: true, ended: true });
  });

  test("half speed and tenths keep frame-accurate paused seeks", () => {
    const t = new Transport(30);
    t.setPlaybackRate(0.7 - 0.1 - 0.1);
    expect(t.playbackRate).toBe(0.5);
    t.seek(11, 0, 299);
    t.play(0, 299);
    t.tick(input(0));
    expect(t.tick(input(1)).frame).toBe(26);
    t.pause();
    t.seek(27, 0, 299);
    expect(t.tick(input(8)).frame).toBe(27);
  });
});
