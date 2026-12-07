import { useAtom, useAtomSet, useAtomValue } from "@effect/atom-react";
import { useLayoutEffect, useRef, useState } from "react";
import type { PointerEvent } from "react";
import { corners, hitTest } from "./geometry.ts";
import type { Point } from "./geometry.ts";
import { Icon, IconButton } from "./icons.tsx";
import { paintScene } from "./media.ts";
import type { Media } from "./media.ts";
import { actionAtom, dragAtom, hiddenAtom, layerName, previewAtom, selectedLayerAtom, selectionAtom, zoomAtom } from "./state.ts";

type Gesture = {
  pointer: number;
  id: string;
  start: Point;
  origin: Point;
  latest: Point;
};

export function Stage({ media, loading }: { media: Media; loading: boolean }) {
  const scene = useAtomValue(previewAtom);
  const selected = useAtomValue(selectedLayerAtom);
  const hidden = useAtomValue(hiddenAtom);
  const select = useAtomSet(selectionAtom);
  const drag = useAtomSet(dragAtom);
  const dispatch = useAtomSet(actionAtom);
  const [zoom, setZoom] = useAtom(zoomAtom);
  const viewport = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const frame = useRef(0);
  const [space, setSpace] = useState({ width: 0, height: 0 });
  const [outline, setOutline] = useState<readonly Point[]>([]);

  useLayoutEffect(() => {
    const target = viewport.current;
    if (!target) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setSpace({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!canvas.current) return;
    paintScene(canvas.current, scene, media);
    const context = canvas.current.getContext("2d");
    setOutline(context && selected && !hidden.has(selected.id) ? corners(selected, context, media) : []);
  }, [scene, selected, hidden, media]);

  useLayoutEffect(() => () => cancelAnimationFrame(frame.current), []);

  const padding = space.width < 500 ? 36 : 90;
  const fit = Math.max(0.05, Math.min(1, (space.width - padding) / scene.width, (space.height - 94) / scene.height));
  const scale = zoom ?? fit;
  const step = (factor: number) => setZoom(Math.min(2, Math.max(0.1, Math.round(scale * factor * 100) / 100)));

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const rect = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - rect.left) * scene.width / rect.width, y: (event.clientY - rect.top) * scene.height / rect.height };
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || gesture.current) return;
    const context = event.currentTarget.getContext("2d");
    if (!context) return;
    const start = point(event);
    const hit = hitTest(scene.layers, start, context, media);
    select(hit?.id ?? null);
    event.currentTarget.focus({ preventScroll: true });
    if (!hit) return;
    const origin = { x: hit.x, y: hit.y };
    gesture.current = { pointer: event.pointerId, id: hit.id, start, origin, latest: origin };
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    const cursor = point(event);
    active.latest = {
      x: Math.round(active.origin.x + cursor.x - active.start.x),
      y: Math.round(active.origin.y + cursor.y - active.start.y),
    };
    if (!frame.current) frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (gesture.current === active) drag({ id: active.id, ...active.latest });
    });
  }

  function finish(event: PointerEvent<HTMLCanvasElement>, commit: boolean) {
    const active = gesture.current;
    if (!active || active.pointer !== event.pointerId) return;
    gesture.current = null;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    if (commit && (active.latest.x !== active.origin.x || active.latest.y !== active.origin.y)) {
      dispatch({ type: "edits", edits: [{ op: "move", id: active.id, to: active.latest }] });
    } else drag(null);
  }

  return <section className="stage" aria-label="Canvas workspace">
    <div className="stage-heading">
      <button type="button" className="artboard-button" onClick={() => select(null)} title="Show artboard properties"><Icon name="frame" size={15}/> Artboard</button>
      <span>{scene.width} × {scene.height}</span>
    </div>
    <div className="viewport" ref={viewport}>
      <div className="viewport-content">
        <div className="artwork" style={{ width: scene.width * scale, height: scene.height * scale }}>
          <canvas ref={canvas} aria-label="Editable thumbnail canvas" tabIndex={0}
            onPointerDown={begin} onPointerMove={move} onPointerUp={(event) => finish(event, true)}
            onPointerCancel={(event) => finish(event, false)} onLostPointerCapture={(event) => finish(event, false)}/>
          {!!outline.length && selected && <svg className="selection-outline" viewBox={`0 0 ${scene.width} ${scene.height}`} aria-hidden="true">
            <polygon points={outline.map(({ x, y }) => `${x},${y}`).join(" ")} vectorEffect="non-scaling-stroke"/>
          </svg>}
          {loading && <span className="stage-loading" role="status">Loading artwork…</span>}
        </div>
      </div>
    </div>
    <div className="stage-footer">
      <span className="stage-tip"><Icon name="cursor" size={14}/>{selected ? `${layerName(selected)} selected` : "Click a layer to select it"}</span>
      <div className="zoom" aria-label="Canvas zoom">
        <IconButton icon="minus" label="Zoom out" onClick={() => step(0.8)}/>
        <span aria-label="Zoom level">{Math.round(scale * 100)}%</span>
        <IconButton icon="plus" label="Zoom in" onClick={() => step(1.25)}/>
        <span className="zoom-divider"/>
        <IconButton icon="fit" label="Fit canvas to workspace" onClick={() => setZoom(null)}/>
      </div>
      <span className="stage-shortcut"><kbd>↑</kbd> <kbd>↓</kbd> Nudge</span>
    </div>
  </section>;
}
