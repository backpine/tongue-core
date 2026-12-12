/** @jsxImportSource react */
import { useAtomValue } from "@effect/atom-react";
import type { Player } from "@tongue-core/ui/player";
import { Timeline, useTimelineContext, useTimelineKeys, useTransport } from "@tongue-core/ui/react";
import { timecode } from "@tongue-core/ui/timeline";
import { ChevronLeft, ChevronRight, Keyboard, Maximize, MessageSquarePlus, MessagesSquare, Minimize, Pause, Play, SkipBack, SkipForward, Volume2, VolumeX } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { Review } from "./annotations/review.ts";
import { Dialog, Tool } from "./controls.tsx";

const shortcuts = [
  ["Play / pause", "Space"], ["Previous / next frame", "←  →"], ["Back / forward one second", "Shift  ←  →"],
  ["Previous / next edit", "↑  ↓"], ["Start / end", "Home  End"], ["Zoom out / in", "−  +"],
  ["Fit timeline", "0"], ["Keyboard shortcuts", "?"],
];

function useShortcuts(review: Review | null, help: () => void) {
  const { registry, timeline } = useTimelineContext();
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.target instanceof Element && e.target.closest("dialog, [role=separator]")) return;
      if (e.metaKey || e.ctrlKey || e.altKey || e.defaultPrevented) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, select, [contenteditable]")) return;
      if (e.key === " " && e.repeat) e.preventDefault();
      if (e.key === "?" && !e.repeat) help();
      if (e.key.toLowerCase() === "n" && review && !e.repeat) { e.preventDefault(); review.create(); }
      if (e.key === "Escape") {
        registry.set(timeline.selection, { type: "clear" });
        if (review) registry.set(review.panel, false);
      }
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [help, registry, review, timeline]);
  useTimelineKeys();
}

function Clock() {
  const { timeline, registry } = useTimelineContext();
  const model = useAtomValue(timeline.model);
  const transport = useTransport();
  const [input, setInput] = useState<string | null>(null);
  const fps = model?.fps ?? 30;
  const rate = Math.round(fps);
  const length = model?.length ?? 0;
  const jump = () => {
    if (input === null || !/^\d+(?::\d{1,2}){0,3}$/.test(input)) return false;
    const parts = input.split(":").map(Number).reverse();
    const at = (parts[0] ?? 0) + rate * ((parts[1] ?? 0) + 60 * (parts[2] ?? 0) + 3600 * (parts[3] ?? 0));
    if (at >= length || (parts.length > 1 && (parts[0] ?? 0) >= rate)) return false;
    transport.seek(at);
    registry.set(timeline.view, { type: "reveal", frame: at });
    setInput(null);
    return true;
  };
  return <div className="clock">
    {input === null ? <button title="Jump to timecode or frame" aria-label="Jump to timecode or frame" disabled={!model}
      onClick={() => { transport.pause(); setInput(timecode(registry.get(timeline.playhead), fps)); }}>
      <Timeline.Timecode />
    </button> : <input autoFocus aria-label="Timecode or frame" value={input} onFocus={e => e.currentTarget.select()}
      onChange={e => { setInput(e.target.value); e.currentTarget.setCustomValidity(""); }}
      onBlur={() => setInput(null)} onKeyDown={e => {
        if (e.key === "Escape") setInput(null);
        if (e.key === "Enter" && !jump()) {
          e.currentTarget.setCustomValidity(`Enter HH:MM:SS:FF or a frame from 0 to ${length - 1}.`);
          e.currentTarget.reportValidity();
        }
      }} />}
    <span className="duration"> / {timecode(length, fps)}</span>
  </div>;
}

function Playback() {
  const { timeline } = useTimelineContext();
  const transport = useTransport();
  const state = useAtomValue(timeline.playState);
  return <div className="playback">
    <Tool label="Previous edit" shortcut="↑" onClick={() => transport.send({ type: "previousEdge" })}><SkipBack /></Tool>
    <Tool label="Previous frame" shortcut="←" onClick={() => transport.step(-1)}><ChevronLeft /></Tool>
    <Tool className="play" label={state === "paused" ? "Play" : "Pause"} shortcut="Space" onClick={transport.toggle}>
      {state === "paused" ? <Play /> : <Pause />}
    </Tool>
    <Tool label="Next frame" shortcut="→" onClick={() => transport.step(1)}><ChevronRight /></Tool>
    <Tool label="Next edit" shortcut="↓" onClick={() => transport.send({ type: "nextEdge" })}><SkipForward /></Tool>
  </div>;
}

function ReviewTools({ review }: { review: Review }) {
  const { registry } = useTimelineContext();
  const count = useAtomValue(review.active, notes => notes.length);
  const open = useAtomValue(review.panel);
  return <>
    <Tool label="New annotation" shortcut="N" onClick={() => review.create()}><MessageSquarePlus /></Tool>
    <Tool className="notes-toggle" label="Annotations" pressed={open} onClick={() => registry.set(review.panel, !open)}>
      <MessagesSquare /><span>Annotations</span>{count > 0 && <b>{count}</b>}
    </Tool>
  </>;
}

export function Transport({ player, review, title }: { player: Player | null; review: Review | null; title: string }) {
  const { timeline } = useTimelineContext();
  const transport = useTransport();
  const rate = useAtomValue(timeline.playbackRate);
  const [muted, setMuted] = useState(false);
  const [help, setHelp] = useState(false);
  const [full, setFull] = useState(false);
  useShortcuts(review, useCallback(() => setHelp(true), []));
  useEffect(() => {
    const change = () => setFull(!!document.fullscreenElement);
    document.addEventListener("fullscreenchange", change);
    return () => document.removeEventListener("fullscreenchange", change);
  }, []);
  useEffect(() => {
    const volume = () => player?.setVolume(muted ? 0 : 1);
    volume();
    return player?.on("load", volume);
  }, [player, muted]);

  return <div className="transport">
    <div className="identity">
      <img src="/mark.svg" alt="Tongue" width="32" height="32" />
      <strong className="ellipsis" title={title}>{title}</strong>
      <Clock />
    </div>
    <Playback />
    <div className="tools">
      <select className="speed" title="Playback speed" aria-label="Playback speed" value={rate}
        onChange={e => { transport.send({ type: "playbackRate", rate: Number(e.target.value) }); e.target.blur(); }}>
        {[0.5, 1, 1.5, 2, 3, 4].map(speed => <option key={speed} value={speed}>{speed}×</option>)}
      </select>
      <Tool label={muted ? "Unmute" : "Mute"} onClick={() => setMuted(!muted)}>{muted ? <VolumeX /> : <Volume2 />}</Tool>
      <Tool label="Keyboard shortcuts" shortcut="?" onClick={() => setHelp(true)}><Keyboard /></Tool>
      {document.fullscreenEnabled && <Tool label={full ? "Exit full screen" : "Full screen"}
        onClick={() => void (full ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => setFull(!!document.fullscreenElement))}>
        {full ? <Minimize /> : <Maximize />}
      </Tool>}
      {review && <ReviewTools review={review} />}
    </div>
    {help && <Dialog title="Keyboard shortcuts" close={() => setHelp(false)}>
      <dl>{[...shortcuts, ...(review ? [["New annotation", "N"]] : [])].map(([label, key]) =>
        <div key={key}><dt>{label}</dt><dd><kbd>{key}</kbd></dd></div>)}</dl>
    </Dialog>}
  </div>;
}
