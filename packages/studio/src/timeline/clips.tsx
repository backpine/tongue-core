/** @jsxImportSource react */
import { memo } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { TransitionDoc } from "@tongue-core/project/doc";
import { Filmstrip, Timeline, useTimeline } from "@tongue-core/ui/react";
import type { RowItem, TimelineClip, TimelineTransition } from "@tongue-core/ui/timeline";
import { AudioLines, Clapperboard, Film, Image, Layers } from "lucide-react";

const icons = { scene: Clapperboard, video: Film, image: Image, audio: AudioLines };

const Clip = memo(function Clip({ clip }: { clip: TimelineClip }) {
  const timeline = useTimeline();
  const Icon = icons[clip.kind];
  const wide = useAtomValue(timeline.octave, scale => (clip.end - clip.start) * scale >= 20);
  const doc = clip.doc;
  const blend = doc.kind !== "audio" && doc.blend;
  return <Timeline.Clip clip={clip} className="clip">
    {wide && clip.kind !== "audio" && <Filmstrip clip={clip} className="strip" />}
    <div className="clip-title">
      <Icon />
      <span className="clip-name ellipsis">{clip.detail ?? clip.label}</span>
      {blend && <small>{blend}</small>}
      {doc.kind !== "audio" && doc.opacity !== 1 && <small>{Math.round(doc.opacity * 100)}%</small>}
    </div>
  </Timeline.Clip>;
});

export const drawClip = (clip: TimelineClip) => <Clip key={clip.id} clip={clip} />;

function transitionText(t: TransitionDoc): string {
  switch (t.style) {
    case "fade": return `Fade, ${t.frames} frames`;
    case "wipe": return `Wipe ${t.direction}, ${t.frames} frames`;
    case "push": return `Push ${t.direction}, ${t.frames} frames`;
    case "morph": return `Morph, ${t.frames} frames`;
    case "dissolve": return `Dissolve, ${t.noise} noise at ${t.size} px${t.edge ? `, ${t.edge} edge` : ""}, ${t.frames} frames`;
  }
}

export const drawTransition = (t: TimelineTransition) => (
  <Timeline.Transition key={`${t.from}>${t.to}`} transition={t} title={transitionText(t.doc)}
    style={{ pointerEvents: "auto" }} className="transition" />
);

type Run = Extract<RowItem, { kind: "run" }>;

function Overview({ run }: { run: Run }) {
  const wide = useAtomValue(useTimeline().octave, scale => (run.end - run.start) * scale >= 48);
  if (!wide) return null;
  return <>
    {run.clips[0]?.kind !== "audio" && <Filmstrip clip={run} className="strip" />}
    <div className="clip-title"><Layers /><span className="ellipsis">{run.clips.length} clips</span></div>
  </>;
}

export const drawRun = (run: Run) => <Overview run={run} />;
