import type { ClipPlan, FilmPlan, PlannedSource, TransitionPlan } from "./types.ts";

// A planned film as an agent reads it: a text listing (`describePlan`) and the same facts as plain
// JSON (`summarizePlan`). Text first: cheaper and more exact than looking at frames.

const seconds = (frames: number, fps: number) => `${(frames / fps).toFixed(2)} s`;
const f = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

function sourceText(s: PlannedSource): string {
  switch (s.kind) {
    case "scene": return `scene ${s.name}${s.keys.length ? ` (keys: ${s.keys.join(", ")})` : ""}`;
    case "inline": return "inline markup";
    case "image": return `image ${s.asset.name} (${s.fit})`;
    case "video": return `video ${s.asset.name} ${s.in.toFixed(2)}–${s.out.toFixed(2)} s${s.speed !== 1 ? ` ×${s.speed}` : ""}${s.reverse ? " reversed" : ""}${s.freeze ? " frozen" : ""}`;
    case "audio": return `${s.voice === null ? "audio" : `voice (${s.voice.words.length} words)`} ${s.asset.name} ${s.in.toFixed(2)}–${s.out.toFixed(2)} s${s.speed !== 1 ? ` ×${s.speed}` : ""}${s.gain !== 0 ? ` ${s.gain > 0 ? "+" : ""}${s.gain} dB` : ""}`;
  }
}

const transitionText = (t: TransitionPlan) =>
  `${t.style} ${t.frames}f${t.style === "wipe" || t.style === "push" ? ` ${t.direction}` : ""}${t.sharedKeys ? ` (shared keys: ${t.sharedKeys.join(", ") || "none"})` : ""}`;

/** The timeline as text. */
export function describePlan(plan: FilmPlan): string {
  const lines = [`film ${plan.width}×${plan.height} at ${plan.fps} fps, ${plan.length} frames (${seconds(plan.length, plan.fps)})`];
  for (const track of plan.tracks) {
    lines.push(`track ${track.id} (${track.kind})`);
    for (const clip of track.clips) {
      const into = track.transitions.find((t) => t.to === clip.id);
      if (into) lines.push(`  ${f(into.start).padStart(7)} → ${f(into.end).padEnd(7)}  ↳ ${transitionText(into)}`);
      lines.push(`  ${f(clip.start).padStart(7)} → ${f(clip.end).padEnd(7)}  ${clip.id}: ${sourceText(clip.source)}${clip.opacity !== 1 ? `, opacity ${clip.opacity}` : ""}`);
    }
  }
  if (plan.assets.length) lines.push(`assets: ${plan.assets.map((a) => `${a.kind} ${a.name}`).join(", ")}`);
  for (const w of plan.warnings) lines.push(`warning: ${w}`);
  return lines.join("\n");
}

export interface ClipSummary {
  readonly id: string;
  readonly kind: PlannedSource["kind"];
  readonly what: string;
  readonly start: number;
  readonly end: number;
}

export interface PlanSummary {
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly length: number;
  readonly seconds: number;
  readonly tracks: ReadonlyArray<{
    readonly id: string;
    readonly kind: string;
    readonly clips: ReadonlyArray<ClipSummary>;
    readonly transitions: ReadonlyArray<{ readonly style: string; readonly from: string; readonly to: string; readonly start: number; readonly end: number; readonly sharedKeys: ReadonlyArray<string> | null }>;
  }>;
  readonly assets: ReadonlyArray<{ readonly kind: string; readonly name: string; readonly source: string }>;
  readonly warnings: ReadonlyArray<string>;
}

const clipSummary = (c: ClipPlan): ClipSummary => ({ id: c.id, kind: c.source.kind, what: sourceText(c.source), start: c.start, end: c.end });

/** The timeline as plain JSON. */
export function summarizePlan(plan: FilmPlan): PlanSummary {
  return {
    width: plan.width,
    height: plan.height,
    fps: plan.fps,
    length: plan.length,
    seconds: plan.length / plan.fps,
    tracks: plan.tracks.map((t) => ({
      id: t.id,
      kind: t.kind,
      clips: t.clips.map(clipSummary),
      transitions: t.transitions.map((x) => ({ style: x.style, from: x.from, to: x.to, start: x.start, end: x.end, sharedKeys: x.sharedKeys })),
    })),
    assets: plan.assets.map((a) => ({ kind: a.kind, name: a.name, source: a.source })),
    warnings: plan.warnings,
  };
}
