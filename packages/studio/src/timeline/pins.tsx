/** @jsxImportSource react */
import { useAtomValue } from "@effect/atom-react";
import { useTimeline } from "@tongue-core/ui/react";
import { MessageSquare } from "lucide-react";
import type { Review } from "../annotations/review.ts";
import type { Annotation } from "../annotations/model.ts";

// Coalesce nearby pins at this zoom. The panel still lists each note separately.
export function Pins({ review, track }: { review: Review; track: string | null }) {
  const timeline = useTimeline();
  const notes = useAtomValue(review.active);
  const range = useAtomValue(timeline.window);
  const scale = useAtomValue(timeline.octave);
  const groups: Array<{ first: Annotation; count: number }> = [];
  for (const note of notes) {
    if (note.track !== track || note.frame < range.from || note.frame >= range.to) continue;
    const last = groups.at(-1);
    if (last && (note.frame - last.first.frame) * scale < 21) last.count++;
    else groups.push({ first: note, count: 1 });
  }
  return groups.map(({ first, count }) => <button key={first.id} className="pin"
    style={{ "--frame": first.frame }} title={first.text} aria-label={`Annotation #${first.id}: ${first.text}`}
    onClick={() => review.open(first)}>
    {count > 1 ? count : <MessageSquare />}
  </button>);
}
