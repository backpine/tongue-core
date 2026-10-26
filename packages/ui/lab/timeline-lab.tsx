/** @jsxImportSource react */
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { Effect } from "effect";
import { Profiler, useState } from "react";
import { createRoot } from "react-dom/profiling";
import { parseFilmDoc } from "@tongue-core/project/doc";
import { Timeline, TimelineProvider, useTimelineKeys } from "../src/react/index.ts";
import { makeTimeline, xToFrame } from "../src/timeline/index.ts";
import type { FrameCost, TimelineLab } from "./timeline-lab-api.ts";

// The timeline primitives alone on a page, for the check: a film.json's rows, ruler and playhead,
// with no player (the check plays the playhead itself). Styled just enough to see and to click.

const registry = AtomRegistry.make();
const timeline = makeTimeline();
const errors: Array<string> = [];
window.addEventListener("error", (e) => errors.push(e.message));
let commits = 0;
let setFollow: (follow: boolean) => void = () => {};

const sent: Array<string> = [];
registry.subscribe(timeline.commands, (c) => {
  if (!c) return;
  const command = c.command;
  sent.push(command.type === "seek" ? `seek ${command.frame}` : command.type === "range" ? `range ${command.from}-${command.to}` : command.type);
  // The lab plays its own playhead: a seek lands at once.
  if (command.type === "seek") registry.set(timeline.playhead, command.frame);
});

const css = `
  body { margin: 0; background: #101114; color: #ddd; font: 12px system-ui; }
  [data-tl-ruler] { height: 24px; border-bottom: 1px solid #333; }
  [data-tl-tick] { border-left: 1px solid #444; padding-left: 3px; }
  [data-tl-tick]:not([data-major]) { top: 16px !important; }
  [data-tl-row] { height: 40px; border-bottom: 1px solid #222; }
  [data-tl-clip] { box-sizing: border-box; border: 1px solid #5a6a8a; background: #2a3550; overflow: hidden; white-space: nowrap; }
  [data-tl-clip][data-selected] { background: #c0613a; }
  [data-tl-run] { background: repeating-linear-gradient(90deg, #2a3550 0 3px, #3a4a70 3px 4px); }
  [data-tl-playhead] { width: 2px; background: #ff5b3a; }
`;

function Keys() {
  useTimelineKeys();
  return null;
}

function App() {
  const [follow, setFollowState] = useState(true);
  setFollow = setFollowState;
  return (
    <TimelineProvider timeline={timeline} registry={registry}>
      <Keys />
      <Profiler id="timeline" onRender={() => { commits++; }}>
        <Timeline.Root style={{ width: 1200 }}>
          <Timeline.Scroller style={{ width: 1200, height: 420 }}>
            <Timeline.Ruler />
            <Timeline.Rows>{(row) => <Timeline.Row key={row.id} row={row} renderClip={(clip) => <Timeline.Clip key={clip.id} clip={clip}>{clip.detail ?? clip.label}</Timeline.Clip>} />}</Timeline.Rows>
            <Timeline.Playhead follow={follow} />
          </Timeline.Scroller>
        </Timeline.Root>
      </Profiler>
    </TimelineProvider>
  );
}

const style = document.createElement("style");
style.textContent = css;
document.head.append(style);
const host = document.createElement("div");
document.body.append(host);
createRoot(host).render(<App />);

const nextFrame = () => new Promise<number>((r) => requestAnimationFrame(r));
const scroller = () => document.querySelector("[data-tl-scroller]");
const p95 = (values: ReadonlyArray<number>) => [...values].sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * 0.95))] ?? 0;

/** Runs `step` once per animation frame, timing its synchronous work (with style and layout forced). */
async function measure(steps: number, step: (i: number) => void): Promise<FrameCost> {
  const costs: Array<number> = [], frames: Array<number> = [];
  const before = commits;
  let last = await nextFrame();
  for (let i = 0; i < steps; i++) {
    const t = await nextFrame();
    frames.push(t - last);
    last = t;
    const started = performance.now();
    step(i);
    void scroller()?.scrollWidth;
    costs.push(performance.now() - started);
  }
  await nextFrame();
  return { p95: p95(costs), max: Math.max(...costs), frameP95: p95(frames), commits: commits - before, steps };
}

const lab: TimelineLab = {
  async load(url) {
    const started = performance.now();
    const text = await (await fetch(url)).text();
    const doc = await Effect.runPromise(parseFilmDoc(text));
    registry.set(timeline.doc, doc);
    const rows = registry.get(timeline.rows).length;
    while (document.querySelectorAll("[data-tl-row]").length < rows) await nextFrame();
    await nextFrame();
    return { ms: performance.now() - started, clips: registry.get(timeline.model)?.clips.size ?? 0, drawn: document.querySelectorAll("[data-tl-clip], [data-tl-run], [data-tl-transition]").length, rows };
  },
  async play(frames, follow) {
    setFollow(follow);
    await nextFrame();
    await nextFrame();
    const before = commits, scroll = registry.get(timeline.view).scroll;
    registry.set(timeline.playState, "playing");
    const start = registry.get(timeline.playhead);
    for (let i = 1; i <= frames; i++) {
      await nextFrame();
      registry.set(timeline.playhead, start + i);
    }
    await nextFrame();
    registry.set(timeline.playState, "paused");
    return { commits: commits - before, frames, scrolled: registry.get(timeline.view).scroll !== scroll };
  },
  async zoom(steps, deltaY, anchorX) {
    const el = scroller();
    if (!el) throw new Error("no timeline");
    const left = el.getBoundingClientRect().left;
    const before = xToFrame(registry.get(timeline.view), anchorX);
    const cost = await measure(steps, () => {
      el.dispatchEvent(new WheelEvent("wheel", { deltaY, ctrlKey: true, clientX: left + anchorX, bubbles: true, cancelable: true }));
    });
    return { ...cost, anchorDrift: Math.abs(xToFrame(registry.get(timeline.view), anchorX) - before) };
  },
  async pan(steps, dx) {
    const el = scroller();
    if (!el) throw new Error("no timeline");
    return measure(steps, () => { el.scrollLeft += dx; });
  },
  clipBox: (index) => {
    // The part in sight of the nth clip in sight (mounted ones reach past the viewport either side).
    const view = scroller()?.getBoundingClientRect();
    if (!view) return null;
    const seen = [...document.querySelectorAll("[data-tl-clip]")].map((el) => el.getBoundingClientRect()).filter((r) => r.right > view.left + 4 && r.left < view.right - 4);
    const r = seen[index];
    if (!r) return null;
    const left = Math.max(r.left, view.left), right = Math.min(r.right, view.right);
    return { x: left, y: r.y, width: right - left, height: r.height };
  },
  rulerBox: () => {
    // The part of the ruler in sight.
    const ruler = document.querySelector("[data-tl-ruler]")?.getBoundingClientRect(), view = scroller()?.getBoundingClientRect();
    return ruler && view ? { x: view.x, y: ruler.y, width: view.width, height: ruler.height } : null;
  },
  commands: () => sent.splice(0, sent.length),
  selection: () => [...registry.get(timeline.selection).ids],
  mountedClips: () => [...document.querySelectorAll("[data-tl-clip]")].map((el) => el.getAttribute("data-id") ?? ""),
  clipIdAt: (x, y) => document.elementFromPoint(x, y)?.closest("[data-tl-clip]")?.getAttribute("data-id") ?? null,
  view: () => {
    const v = registry.get(timeline.view);
    return { pxPerFrame: v.pxPerFrame, scroll: v.scroll, width: v.width };
  },
  errors: () => errors,
};
window.timelineLab = lab;
