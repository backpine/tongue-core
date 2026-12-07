import { useEffect } from "react";
import { frameToX } from "../timeline/view.ts";
import { useTimelineContext } from "./context.tsx";

// The keys every timeline answers: Space plays and pauses; ←/→ step a frame (Shift: a second);
// ↑/↓ jump to the previous or next edit; Home/End go to the start or end; = and − zoom around the
// playhead; 0 fits the whole film. Keys typed into a field are left alone.

const typing = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "SELECT");

export function useTimelineKeys(target: Window | HTMLElement | null = typeof window === "undefined" ? null : window): void {
  const { timeline, registry } = useTimelineContext();
  useEffect(() => {
    if (!target) return;
    const zoom = (factor: number) => {
      const v = registry.get(timeline.view);
      const anchor = Math.max(0, Math.min(v.width, frameToX(v, registry.get(timeline.playhead))));
      registry.set(timeline.view, { type: "zoom", factor, anchor });
    };
    const fps = () => registry.get(timeline.model)?.fps ?? 30;
    const onKey = (event: Event) => {
      if (!(event instanceof KeyboardEvent) || event.defaultPrevented || typing(event.target) || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === " " && event.target instanceof Element && event.target.closest("button")) return;
      let handled = true;
      switch (event.key) {
        case " ": registry.set(timeline.commands, { type: "toggle" }); break;
        case "ArrowLeft": registry.set(timeline.commands, { type: "step", frames: event.shiftKey ? -fps() : -1 }); break;
        case "ArrowRight": registry.set(timeline.commands, { type: "step", frames: event.shiftKey ? fps() : 1 }); break;
        case "ArrowUp": registry.set(timeline.commands, { type: "previousEdge" }); break;
        case "ArrowDown": registry.set(timeline.commands, { type: "nextEdge" }); break;
        case "Home": registry.set(timeline.commands, { type: "start" }); break;
        case "End": registry.set(timeline.commands, { type: "end" }); break;
        case "=": case "+": zoom(1.5); break;
        case "-": case "_": zoom(1 / 1.5); break;
        case "0": registry.set(timeline.view, { type: "fit" }); break;
        default: handled = false;
      }
      if (handled) event.preventDefault();
    };
    target.addEventListener("keydown", onKey);
    return () => target.removeEventListener("keydown", onKey);
  }, [target, registry, timeline]);
}
