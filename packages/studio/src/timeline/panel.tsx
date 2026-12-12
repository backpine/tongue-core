/** @jsxImportSource react */
import { useAtomValue } from "@effect/atom-react";
import { Timeline, useTimelineContext, useTransport } from "@tongue-core/ui/react";
import { fitZoom, frameToX, MAX_PX_PER_FRAME, type TimelineRow } from "@tongue-core/ui/timeline";
import { AudioLines, FoldHorizontal, MessageSquarePlus, Minus, Plus, Video } from "lucide-react";
import { useLayoutEffect, useRef, type MouseEvent } from "react";
import type { Review } from "../annotations/review.ts";
import { Tool } from "../controls.tsx";
import { drawClip, drawRun, drawTransition } from "./clips.tsx";
import { Pins } from "./pins.tsx";

function Zoom() {
  const { timeline, registry } = useTimelineContext();
  const min = useAtomValue(timeline.view, v => v.pxPerFrame <= fitZoom(v.width, v.length));
  const max = useAtomValue(timeline.view, v => v.pxPerFrame >= MAX_PX_PER_FRAME);
  function zoom(factor: number) {
    const view = registry.get(timeline.view);
    const anchor = Math.max(0, Math.min(view.width, frameToX(view, registry.get(timeline.playhead))));
    registry.set(timeline.view, { type: "zoom", factor, anchor });
  }
  return <div className="zoom">
    <Tool label="Zoom out" shortcut="−" disabled={min} onClick={() => zoom(1 / 1.5)}><Minus /></Tool>
    <Tool label="Fit timeline" shortcut="0" onClick={() => registry.set(timeline.view, { type: "fit" })}><FoldHorizontal /></Tool>
    <Tool label="Zoom in" shortcut="+" disabled={max} onClick={() => zoom(1.5)}><Plus /></Tool>
  </div>;
}

function Header({ row, review }: { row: TimelineRow; review: Review | null }) {
  return <div className="track-head" data-kind={row.kind}>
    {row.kind === "audio" ? <AudioLines /> : <Video />}
    <span className="ellipsis" title={row.id}>{row.id}</span>
    {review && <Tool label={`Annotate track ${row.id}`} onClick={() => review.create(row.id)}><MessageSquarePlus /></Tool>}
  </div>;
}

export function TimelinePanel({ review }: { review: Review | null }) {
  const { timeline, registry } = useTimelineContext();
  const rows = useAtomValue(timeline.rows);
  const transport = useTransport();
  const body = useRef<HTMLDivElement>(null);
  const headers = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const scroller = body.current?.querySelector("[data-tl-scroller]");
    const labels = headers.current;
    if (!scroller || !labels) return;
    let previous = -1;
    const sync = () => {
      if (scroller.scrollTop === previous) return;
      previous = scroller.scrollTop;
      labels.style.transform = `translateY(-${previous}px)`;
    };
    sync();
    scroller.addEventListener("scroll", sync, { passive: true });
    return () => scroller.removeEventListener("scroll", sync);
  }, []);

  function frame(event: MouseEvent<HTMLDivElement>) {
    return (event.clientX - event.currentTarget.getBoundingClientRect().left) / registry.get(timeline.zoom);
  }
  function annotate(event: MouseEvent<HTMLDivElement>, track: string | null) {
    if (!review) return;
    event.preventDefault();
    review.create(track, frame(event));
  }
  return <section aria-label="Timeline" className="timeline" ref={body}>
    <div className="labels">
      <Zoom />
      <div ref={headers}>{rows.map(row => <Header key={row.id} row={row} review={review} />)}</div>
    </div>
    <Timeline.Scroller className="scroller" style={{ overflowY: "auto" }}>
      <div className="ruler" onContextMenu={event => annotate(event, null)}>
        <Timeline.Ruler renderTick={tick => tick.label && <span>{tick.label}</span>} />
        <Timeline.Ready style={{ position: "absolute", left: 0, right: 0, bottom: 0 }} />
        {review && <Pins review={review} track={null} />}
      </div>
      {rows.map(row => <div key={row.id} className="track" data-kind={row.kind}
        onContextMenu={event => annotate(event, row.id)}
        onPointerDown={event => {
          if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
          if (event.target instanceof Element && event.target.closest("button")) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          transport.seek(frame(event));
        }}
        onPointerMove={event => {
          if (event.currentTarget.hasPointerCapture(event.pointerId)) transport.seek(frame(event));
        }}>
        <Timeline.Row row={row} renderClip={drawClip} renderRun={drawRun} renderTransition={drawTransition} />
        {review && <Pins review={review} track={row.id} />}
      </div>)}
      <Timeline.Playhead className="playhead"><span /></Timeline.Playhead>
    </Timeline.Scroller>
  </section>;
}
