/** @jsxImportSource react */
import { Radio, RadioGroup, RadioIndicator } from "@ui-sdk/react/radio";
import { clipAt, type TimelineModel, type TimelineRow } from "@tongue-core/ui/timeline";
import { AudioLines, Check, Layers, Video } from "lucide-react";
import { memo, useLayoutEffect, useRef } from "react";

// Track IDs cannot contain a colon. Even a track named "timeline" stays distinct.
const timelineValue = ":timeline";
const colors = { scene: "#a6a2ed", image: "#80bcc6", video: "#81b7eb", audio: "#75cfb5" };

// A fixed-size summary of the actual clip spans. Moving the frame only moves
// the playhead in CSS, and even a long film needs one canvas per option.
const LayerMap = memo(function LayerMap({ model, row }: { model: TimelineModel; row: TimelineRow | null }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useLayoutEffect(() => {
    const context = canvas.current?.getContext("2d");
    if (!context) return;
    const { width, height } = context.canvas;
    context.clearRect(0, 0, width, height);
    const scale = width / model.length;
    const rows = row ? [row] : model.rows;
    const lane = height / Math.max(1, rows.length);
    const bar = Math.max(1, Math.min(20, lane - 4));
    rows.forEach((track, index) => {
      for (const clip of track.clips) {
        const start = Math.round(clip.start * scale);
        const end = Math.round(clip.end * scale);
        context.fillStyle = colors[clip.kind];
        context.fillRect(start, Math.floor((index + 0.5) * lane - bar / 2), Math.max(1, end - start - 2), bar);
      }
    });
  }, [model, row]);
  return <span className="layer-map" aria-hidden="true"><canvas ref={canvas} width={320} height={48} /></span>;
});

function Layer({ model, row, frame }: { model: TimelineModel; row: TimelineRow | null; frame: number | null }) {
  const Icon = !row ? Layers : row.kind === "audio" ? AudioLines : Video;
  const clip = row && frame !== null ? clipAt(row, frame) : null;
  const detail = !row
    ? (model.rows.length > 1 ? `All ${model.rows.length} tracks` : "Whole film")
    : frame === null ? "Choose a frame" : clip?.detail ?? clip?.label ?? "No clip at this frame";
  return <Radio value={row?.id ?? timelineValue} className="layer" data-kind={row?.kind ?? "timeline"}
    title={row ? `${row.id} · ${detail}` : "Entire timeline"}>
    <Icon aria-hidden="true" />
    <span className="layer-name">
      <span className="ellipsis">{row?.id ?? "Entire timeline"}</span>
      <small className="ellipsis">{detail}</small>
    </span>
    <LayerMap model={model} row={row} />
    <span className="layer-check" aria-hidden="true"><RadioIndicator><Check /></RadioIndicator></span>
  </Radio>;
}

export const LayerPicker = memo(function LayerPicker({ model, frame, track, onChange }: {
  model: TimelineModel; frame: number | null; track: string | null; onChange: (track: string | null) => void;
}) {
  const list = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const el = list.current;
    const checked = el?.querySelector('[aria-checked="true"]');
    if (!el || !checked) return;
    const bounds = el.getBoundingClientRect();
    const item = checked.getBoundingClientRect();
    if (item.top < bounds.top) el.scrollTop -= bounds.top - item.top;
    if (item.bottom > bounds.bottom) el.scrollTop += item.bottom - bounds.bottom;
  }, [model, track]);

  return <RadioGroup className="layers" aria-label="Annotation layer" value={track ?? timelineValue}
    onValueChange={value => onChange(value === timelineValue ? null : value)}
    style={{ "--at": frame === null ? undefined : `${100 * frame / model.length}%` }}>
    <Layer model={model} row={null} frame={frame} />
    <div className="track-options" ref={list}>
      {model.rows.map(row => <Layer key={row.id} model={model} row={row} frame={frame} />)}
    </div>
  </RadioGroup>;
});
