import type { FilmDoc } from "@tongue-core/project/doc";

// The film's narration, as a player shows it: every word of every audio clip that plays narration
// (`voice` in film.json), placed on the film's clock — the clip's start, and its speed, applied —
// in the order they are said. What a transcript panel, captions and word markers on a timeline
// read; `wordAt` is the one lookup they all make, by binary search.

export interface NarrationWord {
  readonly text: string;
  /** Film frames [start, end). */
  readonly start: number;
  readonly end: number;
  /** The clip it is said in, and its row. */
  readonly clip: string;
  readonly row: string;
}

/** Every word of the film's narration on the film's clock, by start. Empty for a film with none. */
export function narration(doc: FilmDoc): ReadonlyArray<NarrationWord> {
  const out: Array<NarrationWord> = [];
  for (const track of doc.tracks) {
    for (const clip of track.clips) {
      if (clip.kind !== "audio" || clip.voice === undefined) continue;
      for (const word of clip.voice.words) {
        const start = clip.start + word.start / clip.speed;
        const end = clip.start + word.end / clip.speed;
        if (start >= clip.end) continue;
        out.push({ text: word.text, start, end: Math.min(end, clip.end), clip: clip.id, row: track.id });
      }
    }
  }
  return out.sort((a, b) => a.start - b.start || a.end - b.end);
}

/** The index of the last word that has started by `frame`; -1 before the first. */
export function lastStartedBy(words: ReadonlyArray<NarrationWord>, frame: number): number {
  let low = 0;
  let high = words.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >>> 1;
    if ((words[mid]?.start ?? Number.POSITIVE_INFINITY) <= frame) {
      found = mid;
      low = mid + 1;
    } else high = mid - 1;
  }
  return found;
}

/** The word being said at `frame` (its start reached, its end not), or null between words. */
export function wordAt(words: ReadonlyArray<NarrationWord>, frame: number): NarrationWord | null {
  const index = lastStartedBy(words, frame);
  const word = words[index];
  return word !== undefined && frame < word.end ? word : null;
}

/** The words said in `[from, to)`, in order. */
export const wordsIn = (words: ReadonlyArray<NarrationWord>, from: number, to: number): ReadonlyArray<NarrationWord> =>
  words.filter((word) => word.end > from && word.start < to);
