import { describe, expect, test } from "bun:test";
import { audio, CueError, cuesFromJson, cuesToJson, voiceover } from "@tongue-core/film";

// "To get started, install our MCP server. Out of the box, hay segment builds high-converting
//  forms. Out of the box again." (seconds in the audio file)
const timings: ReadonlyArray<readonly [string, number, number]> = [
  ["To", 10.0, 10.2], ["get", 10.2, 10.4], ["started,", 10.4, 10.9], ["install", 11.0, 11.4], ["our", 11.4, 11.5],
  ["MCP", 11.5, 11.9], ["server.", 11.9, 12.4], ["Out", 13.0, 13.2], ["of", 13.2, 13.3], ["the", 13.3, 13.4],
  ["box,", 13.4, 13.8], ["hay", 14.0, 14.2], ["segment", 14.2, 14.6], ["builds", 14.6, 15.0], ["high-converting", 15.0, 16.0],
  ["forms.", 16.0, 16.5], ["Out", 17.0, 17.2], ["of", 17.2, 17.3], ["the", 17.3, 17.4], ["box", 17.4, 17.7], ["again.", 17.7, 18.2],
];
const transcript = { words: timings.map(([text, start, end]) => ({ text, start, end })) };
const vo = voiceover({ audio: audio("narration.mp4"), transcript, fps: 30, from: 10, to: 19, fix: { "hay segment": "Heysegment" } });

describe("voiceover", () => {
  test("cues are frames from the start of the narration window", () => {
    const install = vo("install");
    expect(install.start).toBe(30);
    expect(install.end).toBeCloseTo(42);
    expect(install.text).toBe("install");
    expect(vo("MCP server").text).toBe("MCP server.");
    expect(vo.frames).toBe(270);
    expect(vo.from).toBe(10);
    expect(vo.to).toBe(19);
  });

  test("fixes and hyphens line up words with what was said", () => {
    expect(vo("Heysegment builds").text).toBe("Heysegment builds");
    expect(vo("high converting").start).toBe(150);
    expect(vo.words.some((w) => w.key === "hay")).toBe(false);
  });

  test("missing and ambiguous cues say what to do", () => {
    expect(() => vo("install the app")).toThrow(CueError);
    expect(() => vo("instal")).toThrow('"instal" is never spoken here. Similar words: "install".');
    expect(() => vo("out of the box")).toThrow("is spoken 2 times");
    expect(vo.find("out of the box").length).toBe(2);
  });

  test("a span runs from one phrase to the end of a later one", () => {
    const span = vo.span("install", "server");
    expect(span.start).toBe(30);
    expect(span.end).toBeCloseTo(72);
    expect(span.words.map((w) => w.text)).toEqual(["install", "our", "MCP", "server."]);
  });

  test("segments count from their own start and meet exactly", () => {
    const intro = vo.segment(undefined, "Out of the box, Heysegment");
    const middle = vo.segment("Out of the box, Heysegment", "again");
    const end = vo.segment("again");
    expect(intro.start).toBe(0);
    expect(intro.frames).toBe(90);
    expect(middle.start).toBe(90);
    expect(middle.start + middle.frames).toBeCloseTo(end.start);
    expect(intro.frames + middle.frames + end.frames).toBeCloseTo(vo.frames);
    // Inside a segment, cues are local and only its words are there.
    expect(middle("builds").start).toBeCloseTo(48);
    expect(middle("builds").end).toBeCloseTo(60);
    expect(middle.find("out of the box").map((c) => Math.round(c.start))).toEqual([0, 120]);
    expect(() => intro("forms")).toThrow(CueError);
    expect(middle.voice).toBe(vo);
  });

  test("segments take frames too, and refuse to be empty", () => {
    const first = vo.segment(0, 45);
    expect(first.frames).toBe(45);
    // A word belongs to the segment it starts in.
    expect(first.words.map((w) => w.text)).toEqual(["To", "get", "started,", "install", "our"]);
    expect(() => vo.segment(60, 30)).toThrow("is empty");
    expect(() => vo.segment("install", "nonsense")).toThrow("is not spoken after");
  });

  test("a bad transcript is reported", () => {
    expect(() => voiceover({ audio: audio("x.mp4"), transcript: { words: [{ text: "a" }] }, fps: 30 })).toThrow("Transcript word 0 needs text, start and end.");
    expect(() => voiceover({ audio: audio("x.mp4"), transcript: [], fps: 30 })).toThrow("`words` array");
  });

  test("narration round-trips through JSON: the same words, frames and cues", () => {
    const json = cuesToJson(vo);
    expect(json.fps).toBe(30);
    expect(json.frames).toBe(270);
    expect(json.words.map((w) => w.text)).toEqual(vo.words.map((w) => w.text));
    expect(json.words[0]?.start).toBe(0);
    expect(json.words[0]?.end).toBeCloseTo(6);
    expect(JSON.parse(JSON.stringify(json))).toEqual(json);
    const back = cuesFromJson(JSON.parse(JSON.stringify(json)));
    expect(back.words).toEqual(vo.words);
    expect(back("install").start).toBe(30);
    expect(back.find("out of the box").length).toBe(2);
    expect(back.span("install", "server").words.map((w) => w.text)).toEqual(["install", "our", "MCP", "server."]);
    // A segment's JSON counts from the segment's start, as the segment does.
    const middle = vo.segment("Out of the box, Heysegment", "again");
    expect(cuesFromJson(cuesToJson(middle))("builds").start).toBeCloseTo(48);
  });

  test("narration JSON that is not narration says what is wrong", () => {
    expect(() => cuesFromJson(null)).toThrow("Narration must be an object");
    expect(() => cuesFromJson({ fps: 0, frames: 1, words: [] })).toThrow("fps above 0");
    expect(() => cuesFromJson({ fps: 30, frames: 1, words: [{ text: "a", start: 2, end: 1 }] })).toThrow('word 0 ("a") must start at 0 or later and end after it starts');
    expect(() => cuesFromJson({ fps: 30, frames: 1, words: [{ text: 1 }] })).toThrow("word 0 needs text, start and end");
  });
});
