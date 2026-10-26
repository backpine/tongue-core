import { now } from "@tongue-core/film";

/** A thin line along the bottom of the frame that fills as the clip plays. */
export function ProgressLine({ frames, color }: { readonly frames: number; readonly color: string }) {
  const done = Math.min(1, now().frame / frames);
  return (
    <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 6, background: "rgba(255,255,255,0.08)" }}>
      <div style={{ width: `${done * 100}%`, height: 6, background: color }} />
    </div>
  );
}
