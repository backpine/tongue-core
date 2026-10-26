import { describe, expect, test } from "bun:test";
import { audio, Center, Clip, Say, Show, Typing, video, voiceover } from "@tongue-core/film";
import { enterPose, enterSpec } from "@tongue-core/film/model";
import { evaluate } from "../src/evaluate/evaluate.ts";
import { schedule, typedAt } from "../src/evaluate/typing.ts";
import { byId, evalEnv, lay } from "./helpers.ts";

const vo = voiceover({
  audio: audio("evaluate-voice.wav"),
  transcript: { words: [{ text: "Use", start: 1, end: 1.2 }, { text: "Heysegment", start: 1.3, end: 1.8 }, { text: "to", start: 1.9, end: 2 }, { text: "build", start: 2, end: 2.3 }, { text: "sites.", start: 2.4, end: 2.9 }] },
  fps: 30,
});

describe("evaluation", () => {
  test("Show enters with its preset and leaves after its exit", () => {
    const markup = <Show from={10} until={40} enter="fade" exit="fade"><div id="s" style={{ width: 10, height: 10 }} /></Show>;
    expect(byId(lay(markup, 5), "s")).toBeNull();
    expect(byId(lay(markup, 15), "s")?.box.pose.opacity).toBeCloseTo(enterPose(enterSpec("fade"), 5, 30).opacity);
    expect(byId(lay(markup, 25), "s")?.box.pose.opacity).toBe(1);
    expect(byId(lay(markup, 60), "s")).toBeNull();
  });

  test("Typing lays out to the end of the word being typed, and follows a span of narration", () => {
    const ev = evaluate([<Typing at={0} cps={30}>hello world</Typing>], 2, evalEnv);
    const c = ev.root.content.kind === "boxes" ? ev.root.content.children[0]?.content : undefined;
    const run = c?.kind === "text" ? c.runs[0] : undefined;
    expect([run?.visible, run?.text]).toEqual([2, "hello"]);
    const text = "Use Heysegment to build sites.";
    const plan = schedule(text, vo.span("use", "sites"), null, 18, 30);
    expect(plan.times[text.indexOf("Heysegment") + "Heysegment".length - 1] ?? 0).toBeCloseTo(vo("Heysegment").end, 0);
    expect(typedAt(text, plan, vo("to build").start).visible).toBe(text.indexOf("to build"));
  });

  test("Say matches its own narration (a segment counts from the scene's start)", () => {
    const segment = vo.segment("Heysegment");
    const ev = evaluate([<Center><Say voice={segment} enter="fade">Heysegment to build</Say></Center>], 12, evalEnv);
    const center = ev.root.content.kind === "boxes" ? ev.root.content.children[0] : undefined;
    const say = center?.content.kind === "boxes" ? center.content.children[0] : undefined;
    const words = say?.content.kind === "text" ? say.content.say?.words : undefined;
    expect(words?.[0]?.opacity).toBe(1);
    expect(words?.[2]?.opacity ?? 1).toBeLessThan(1);
  });

  test("<video> plays from its start through in → out at its speed, frozen, reversed or looped", () => {
    const clip = video("evaluate-clip.mp4");
    const frameOf = (markup: Parameters<typeof evaluate>[0][number], at: number) => {
      const root = evaluate([markup], at, evalEnv).root;
      const content = root.content.kind === "boxes" ? root.content.children[0]?.content : undefined;
      return content?.kind === "image" && content.picture.kind === "video" ? content.picture.frame : -1;
    };
    expect(frameOf(<video src={clip} in={2} speed={2} start={10} />, 25)).toBe(90); // 2 s + 15 frames × 2
    expect(frameOf(<video src={clip} in={2} speed={2} start={10} />, 0)).toBe(60);
    expect(frameOf(<video src={clip} in={2} out={3} />, 300)).toBe(90);
    expect(frameOf(<video src={clip} in={2} out={3} loop />, 45)).toBe(75);
    expect(frameOf(<video src={clip} in={2} out={3} reverse />, 15)).toBe(75);
    expect(frameOf(<video src={clip} in={2} freeze />, 100)).toBe(60);
  });

  test("timeline nodes are refused inside a scene", () => {
    expect(() => evaluate([<Clip duration={10}><div /></Clip>], 0, evalEnv)).toThrow("<Clip> belongs in the timeline, not inside a scene.");
  });
});
