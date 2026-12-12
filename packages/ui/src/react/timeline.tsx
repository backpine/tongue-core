/** @jsxImportSource react */
import { useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import { memo, useEffect, useLayoutEffect, useMemo, useRef, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { TimelineClip, TimelineRow, TimelineTransition } from "../timeline/model.ts";
import { clipInRun, type RowItem } from "../timeline/items.ts";
import { filmstrip } from "../timeline/previews.ts";
import { timecode, type Tick } from "../timeline/ticks.ts";
import { frameToX, maxScroll } from "../timeline/view.ts";
import { THUMB_WIDTH, useTimelineContext } from "./context.tsx";
import "./css.ts";
import { useAtomEffect, useAtomsEffect, useTransport } from "./hooks.ts";

// Unstyled timeline primitives. Every position is a frame in a CSS variable, multiplied by the
// zoom (--tl-ppf, pixels per frame) in CSS, so zooming and scrolling are the browser's work: no
// React render. React renders when what is drawn changes (the clips in the window, the ruler's
// step, the selection); the things that move every frame (the playhead, the time) write to their
// own element directly. Elements carry data-* attributes to style by.

const px = (frames: string) => `calc(var(${frames}) * var(--tl-ppf) * 1px)`;

interface Styled {
  readonly className?: string;
  readonly style?: CSSProperties;
}

/** The timeline's frame, around the scroller and whatever sits beside it (headers, readouts). */
export function Root(props: Styled & { readonly children?: ReactNode }) {
  return <div data-tl-root="" className={props.className} style={{ position: "relative", ...props.style }}>{props.children}</div>;
}

/** Ctrl/Cmd + wheel zooms by this much per wheel pixel (a notch is about 100). */
const WHEEL_ZOOM = 0.0015;

/** The one scroll container: the ruler, the rows and the playhead all scroll in it. Its width is
 *  the view's; its scroll is the view's scroll, both ways. Ctrl/Cmd + wheel zooms at the pointer. */
export function Scroller(props: Styled & { readonly children?: ReactNode }) {
  const { timeline, registry } = useTimelineContext();
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const resize = () => registry.set(timeline.view, { type: "resize", width: el.clientWidth });
    resize();
    const observer = new ResizeObserver(resize);
    observer.observe(el);
    // A scroll within a pixel of the view's own is the echo of setting it (the browser rounds
    // scrollLeft): taking it back would round the view, and at a wide zoom a pixel is many frames.
    const onScroll = () => {
      if (Math.abs(el.scrollLeft - registry.get(timeline.view).scroll) < 1) return;
      registry.set(timeline.view, { type: "scroll", scroll: el.scrollLeft });
    };
    // Not passive: the browser's own page zoom is what Ctrl + wheel would do otherwise.
    const onWheel = (e: WheelEvent) => {
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();
      const anchor = e.clientX - el.getBoundingClientRect().left;
      registry.set(timeline.view, { type: "zoom", factor: Math.exp(-e.deltaY * WHEEL_ZOOM), anchor });
    };
    el.addEventListener("scroll", onScroll, { passive: true });
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      observer.disconnect();
      el.removeEventListener("scroll", onScroll);
      el.removeEventListener("wheel", onWheel);
    };
  }, [registry, timeline]);
  // The view, applied in one go: the zoom and length first (the content's new width), then the
  // scroll (after a zoom, a reveal), so the browser never clamps a scroll to the old width. The
  // container's own scrolling comes back as the same number, which changes nothing.
  useAtomEffect(timeline.view, (v) => {
    const el = ref.current;
    if (!el) return;
    el.style.setProperty("--tl-ppf", String(v.pxPerFrame));
    el.style.setProperty("--tl-length", String(v.length));
    if (Math.abs(el.scrollLeft - v.scroll) > 0.5) el.scrollLeft = Math.min(v.scroll, maxScroll(v));
  });
  return (
    <div ref={ref} data-tl-scroller="" className={props.className} style={{ overflowX: "auto", overflowY: "hidden", position: "relative", ...props.style }}>
      <div data-tl-content="" style={{ position: "relative", width: px("--tl-length"), minHeight: "100%" }}>{props.children}</div>
    </div>
  );
}

/** The frame under a pointer, in the scroll container's content. */
function frameAt(e: { readonly clientX: number }, content: Element, ppf: number): number {
  return (e.clientX - content.getBoundingClientRect().left) / ppf;
}

/** Seeks to the frame under the pointer while it is down (and dragged) on an element. */
function useScrub() {
  const { timeline, registry } = useTimelineContext();
  const transport = useTransport();
  const seekTo = (e: ReactPointerEvent<HTMLElement>) => {
    const content = e.currentTarget.closest("[data-tl-content]");
    if (content) transport.seek(frameAt(e, content, registry.get(timeline.zoom)));
  };
  return {
    onPointerDown: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      if (registry.get(timeline.playState) !== "paused") transport.pause();
      seekTo(e);
    },
    onPointerMove: (e: ReactPointerEvent<HTMLElement>) => {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) seekTo(e);
    },
  };
}

/** The ruler: ticks at the zoom's step, labelled ones with their time. Pressing and dragging on it
 *  scrubs. `renderTick` draws a tick's contents (default: its label). */
export function Ruler(props: Styled & { readonly renderTick?: (tick: Tick) => ReactNode }) {
  const { timeline } = useTimelineContext();
  const ruler = useAtomValue(timeline.ruler);
  const scrub = useScrub();
  return (
    <div data-tl-ruler="" className={props.className} style={{ position: "relative", touchAction: "none", ...props.style }} {...scrub}>
      {ruler.ticks.map((tick) => (
        <div key={tick.frame} data-tl-tick="" data-major={tick.major ? "" : undefined} style={{ position: "absolute", top: 0, bottom: 0, left: px("--tick"), "--tick": tick.frame }}>
          {props.renderTick ? props.renderTick(tick) : tick.label}
        </div>
      ))}
    </div>
  );
}

/** Every row, top to bottom, drawn by `children`. */
export function Rows(props: { readonly children: (row: TimelineRow) => ReactNode }) {
  const { timeline } = useTimelineContext();
  const rows = useAtomValue(timeline.rows);
  return <>{rows.map((row) => props.children(row))}</>;
}

/** One row: what it draws of the window: clips (each by `renderClip`, default <Clip>), runs of
 *  clips too narrow to draw alone (<Run>), and the transitions wide enough to see. */
export const Row = memo(function Row(props: Styled & {
  readonly row: TimelineRow;
  readonly renderRun?: (run: Extract<RowItem, { kind: "run" }>) => ReactNode;
  readonly renderClip?: (clip: TimelineClip) => ReactNode;
  readonly renderTransition?: (transition: TimelineTransition) => ReactNode;
}) {
  const { timeline } = useTimelineContext();
  const items = useAtomValue(timeline.items(props.row.id));
  const transitions = useAtomValue(timeline.drawnTransitions(props.row.id));
  return (
    <div data-tl-row="" data-kind={props.row.kind} className={props.className} style={{ position: "relative", contain: "layout style", ...props.style }}>
      {items.map((item) => item.kind === "run"
        ? <Run key={`run:${item.clips[0]?.id ?? item.start}`} start={item.start} end={item.end} clips={item.clips}>{props.renderRun?.(item)}</Run>
        : props.renderClip ? props.renderClip(item.clip) : <Clip key={item.clip.id} clip={item.clip} />)}
      {transitions.map((t) => (props.renderTransition ? props.renderTransition(t) : <Transition key={`${t.from}>${t.to}`} transition={t} />))}
    </div>
  );
});

/** Selects a clip as a click does: Shift extends over the timeline's order, Cmd/Ctrl toggles. */
function useSelect() {
  const { timeline, registry } = useTimelineContext();
  return (id: string, e: { readonly shiftKey: boolean; readonly metaKey: boolean; readonly ctrlKey: boolean }) => {
    if (e.shiftKey) {
      const order = [...(registry.get(timeline.model)?.clips.values() ?? [])].sort((a, b) => a.start - b.start).map((c) => c.id);
      registry.set(timeline.selection, { type: "extend", id, order });
    } else if (e.metaKey || e.ctrlKey) registry.set(timeline.selection, { type: "toggle", id });
    else registry.set(timeline.selection, { type: "select", id });
  };
}

/** Clips too narrow to draw one by one at this zoom, as one element. Clicking selects the one under the pointer. */
export const Run = memo(function Run(props: Styled & { readonly start: number; readonly end: number; readonly clips: ReadonlyArray<TimelineClip>; readonly children?: ReactNode }) {
  const { timeline, registry } = useTimelineContext();
  const select = useSelect();
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    const content = e.currentTarget.closest("[data-tl-content]");
    if (e.button !== 0 || !content) return;
    const clip = clipInRun(props.clips, frameAt(e, content, registry.get(timeline.zoom)));
    if (clip) select(clip.id, e);
  };
  return (
    <div
      data-tl-run="" data-clips={props.clips.length} className={props.className}
      style={{ position: "absolute", top: 0, bottom: 0, left: px("--run-start"), width: px("--run-frames"), contain: "strict", "--run-start": props.start, "--run-frames": props.end - props.start, ...props.style }}
      onPointerDown={onPointerDown}
    >{props.children}</div>
  );
});

/** A clip: placed by its frames, selected by clicking (Shift extends, Cmd/Ctrl toggles). Memoized:
 *  a row drawing a new window leaves the clips it already had alone. */
export const Clip = memo(function Clip(props: Styled & { readonly clip: TimelineClip; readonly children?: ReactNode }) {
  const { timeline, registry } = useTimelineContext();
  const { clip } = props;
  const selected = useAtomValue(timeline.selection, (s) => s.ids.has(clip.id));
  const select = useSelect();
  const onPointerDown = (e: ReactPointerEvent<HTMLElement>) => {
    if (e.button === 0) select(clip.id, e);
  };
  return (
    <div
      data-tl-clip="" data-id={clip.id} data-kind={clip.kind} data-selected={selected ? "" : undefined} title={clip.detail ?? clip.label}
      className={props.className}
      style={{ position: "absolute", top: 0, bottom: 0, left: px("--clip-start"), width: px("--clip-frames"), contain: "strict", "--clip-start": clip.start, "--clip-frames": clip.end - clip.start, ...props.style }}
      onPointerDown={onPointerDown}
      onPointerEnter={() => registry.set(timeline.hover, clip.id)}
      onPointerLeave={() => { if (registry.get(timeline.hover) === clip.id) registry.set(timeline.hover, null); }}
    >
      {props.children}
    </div>
  );
});

/** A transition: the stretch where two clips overlap. */
export const Transition = memo(function Transition(props: Styled & { readonly transition: TimelineTransition; readonly title?: string; readonly children?: ReactNode }) {
  const t = props.transition;
  return (
    <div data-tl-transition="" data-style={t.style} title={props.title} className={props.className} style={{ position: "absolute", top: 0, bottom: 0, left: px("--t-start"), width: px("--t-frames"), contain: "strict", "--t-start": t.start, "--t-frames": t.end - t.start, pointerEvents: "none", ...props.style }}>
      {props.children}
    </div>
  );
});

/** The playhead. It moves without React: its frame is a CSS variable on itself, set as reports
 *  come in. When it moves out of view (playing on, a jump) the view follows it (`follow`, on by
 *  default); scrolling away while it stands still leaves it be. */
export function Playhead(props: Styled & { readonly follow?: boolean; readonly children?: ReactNode }) {
  const { timeline, registry } = useTimelineContext();
  const ref = useRef<HTMLDivElement>(null);
  const follow = props.follow ?? true;
  useAtomEffect(timeline.playhead, (frame) => {
    ref.current?.style.setProperty("--tl-playhead", String(frame));
    if (!follow) return;
    const v = registry.get(timeline.view);
    const x = frameToX(v, frame);
    if (x < 0 || x > v.width) registry.set(timeline.view, { type: "reveal", frame });
  });
  return (
    <div ref={ref} data-tl-playhead="" className={props.className} style={{ position: "absolute", top: 0, bottom: 0, left: 0, transform: `translateX(${px("--tl-playhead")})`, pointerEvents: "none", ...props.style }}>
      {props.children}
    </div>
  );
}

/** The stretches of the film ready to draw (everything they need is loaded), as bars. */
export function Ready(props: Styled) {
  const { timeline } = useTimelineContext();
  const ranges = useAtomValue(timeline.readiness, (r) => r?.ranges ?? null);
  return (
    <div data-tl-ready="" className={props.className} style={{ position: "relative", ...props.style }}>
      {(ranges ?? []).map((r) => (
        <div key={r.from} data-tl-ready-range="" style={{ position: "absolute", top: 0, bottom: 0, left: px("--r-from"), width: px("--r-frames"), "--r-from": r.from, "--r-frames": r.to - r.from }} />
      ))}
    </div>
  );
}

/** The playback range, when there is one. */
export function PlayRange(props: Styled) {
  const { timeline } = useTimelineContext();
  const range = useAtomValue(timeline.range);
  if (!range) return null;
  return <div data-tl-range="" className={props.className} style={{ position: "absolute", top: 0, bottom: 0, left: px("--r-from"), width: px("--r-frames"), "--r-from": range.from, "--r-frames": range.to - range.from + 1, pointerEvents: "none", ...props.style }} />;
}

/** The playhead's time as HH:MM:SS:FF, written straight into its element. */
export function Timecode(props: Styled) {
  const { timeline } = useTimelineContext();
  const ref = useRef<HTMLSpanElement>(null);
  const fps = useMemo(() => Atom.map(timeline.model, (m) => m?.fps ?? 30), [timeline]);
  useAtomsEffect(timeline.playhead, fps, (frame, rate) => {
    if (ref.current) ref.current.textContent = timecode(frame, rate);
  });
  return <span ref={ref} data-tl-timecode="" className={props.className} style={{ fontVariantNumeric: "tabular-nums", ...props.style }} />;
}

/** One picture of a filmstrip: asks the cache for its frame and draws it when it comes. */
const Thumb = memo(function Thumb(props: { readonly frame: number; readonly x: number; readonly step: number }) {
  const { previews } = useTimelineContext();
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    if (!previews) return;
    const draw = () => {
      const bitmap = previews.get(props.frame);
      const canvas = ref.current;
      if (!bitmap || !canvas) return false;
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
      return true;
    };
    if (draw()) return;
    const off = previews.onArrive((f) => { if (f === props.frame) draw(); });
    const release = previews.want(props.frame);
    return () => { off(); release(); };
  }, [previews, props.frame]);
  return <canvas ref={ref} data-tl-thumb="" style={{ position: "absolute", top: 0, height: "100%", left: px("--thumb-at"), width: px("--thumb-frames"), "--thumb-at": props.x, "--thumb-frames": props.step, objectFit: "cover" }} />;
});

/** A clip's filmstrip: a picture every THUMB_WIDTH pixels or so. Its frames change only when the
 *  zoom crosses an octave; between, the pictures stretch with the clip. */
export function Filmstrip(props: Styled & { readonly clip: Pick<TimelineClip, "start" | "end"> }) {
  const { timeline } = useTimelineContext();
  const step = useAtomValue(useMemo(() => Atom.map(timeline.zoom, (ppf) => 2 ** Math.max(0, Math.ceil(Math.log2(THUMB_WIDTH / ppf)))), [timeline]));
  const window = useAtomValue(timeline.window);
  // At the octave's own zoom, `step` frames make exactly THUMB_WIDTH pixels.
  const strip = useMemo(
    () => filmstrip(props.clip, THUMB_WIDTH / step, THUMB_WIDTH, window).map((s) => ({ frame: s.frame, x: s.frame - props.clip.start })),
    [props.clip, step, window],
  );
  return (
    <div data-tl-filmstrip="" className={props.className} style={{ position: "absolute", inset: 0, overflow: "hidden", pointerEvents: "none", ...props.style }}>
      {strip.map((s, i) => <Thumb key={s.frame} frame={s.frame} x={s.x} step={(strip[i + 1]?.x ?? props.clip.end - props.clip.start) - s.x} />)}
    </div>
  );
}

/** The timeline primitives together. */
export const Timeline = { Root, Scroller, Ruler, Rows, Row, Clip, Run, Transition, Playhead, Ready, PlayRange, Timecode, Filmstrip };
