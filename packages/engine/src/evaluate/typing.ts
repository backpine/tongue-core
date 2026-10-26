import { frameOf, keysOf, type At, type Span } from "@tongue-core/film/model";

// When each character of a Typing appears. Following the voice, every typed word is matched to
// a spoken word and its letters are spread over the time that word is said; punctuation and the
// space after a word follow it immediately.

export interface Schedule {
  /** Frame at which each UTF-16 character appears. */
  readonly times: ReadonlyArray<number>;
  /** Frames at which a key sound plays (thinned so fast speech doesn't rattle). */
  readonly keys: ReadonlyArray<number>;
}

const cache = new Map<string, Schedule>();

interface Token {
  readonly key: string;
  readonly start: number;
  readonly end: number;
}

function tokens(text: string): ReadonlyArray<Token> {
  const out: Array<Token> = [];
  const re = /[^\s\-–—]+/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const key = keysOf(m[0])[0];
    if (key) out.push({ key, start: m.index, end: m.index + m[0].length });
  }
  return out;
}

const close = (a: string, b: string) => a === b || (a.length > 3 && b.length > 3 && (a.startsWith(b) || b.startsWith(a)));

function spread(text: string, follow: Span): ReadonlyArray<number> {
  const typed = tokens(text);
  const spoken = follow.words;
  // Match typed words to spoken words in order, looking a few words ahead for each.
  const windows: Array<{ start: number; end: number } | null> = typed.map(() => null);
  let j = 0;
  typed.forEach((t, i) => {
    for (let k = j; k < Math.min(spoken.length, j + 4); k++) {
      const w = spoken[k];
      if (w && close(t.key, w.key)) { windows[i] = { start: w.start, end: w.end }; j = k + 1; return; }
    }
  });
  // Unmatched words share the gap between their matched neighbours.
  const filled = windows.map((w, i) => {
    if (w) return w;
    let prev = i - 1;
    while (prev >= 0 && !windows[prev]) prev--;
    let next = i + 1;
    while (next < windows.length && !windows[next]) next++;
    const a = prev >= 0 ? (windows[prev]?.end ?? follow.start) : follow.start;
    const b = next < windows.length ? (windows[next]?.start ?? follow.end) : follow.end;
    const n = next - prev - 1;
    const slot = (b - a) / Math.max(1, n);
    const k = i - prev - 1;
    return { start: a + slot * k, end: a + slot * (k + 1) };
  });
  const times: Array<number> = new Array<number>(text.length).fill(follow.start);
  typed.forEach((t, i) => {
    const w = filled[i] ?? { start: follow.start, end: follow.end };
    // Typing a word takes at least a little time, even if the word was said quickly.
    const end = Math.max(w.end, w.start + (t.end - t.start) * 0.55);
    for (let c = t.start; c < t.end; c++) times[c] = w.start + ((c - t.start + 1) / (t.end - t.start)) * (end - w.start);
    // Separators after this word (space, comma, hyphen) appear with its last letter.
    const nextStart = typed[i + 1]?.start ?? text.length;
    for (let c = t.end; c < nextStart; c++) times[c] = end;
  });
  const first = typed[0];
  if (first) for (let c = 0; c < first.start; c++) times[c] = follow.start;
  return times;
}

export function schedule(text: string, follow: Span | null, at: At | null, cps: number, fps: number): Schedule {
  const key = `${text}|${follow ? `${follow.start}-${follow.end}` : ""}|${at === null ? "" : frameOf(at)}|${cps}|${fps}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const times = follow ? spread(text, follow) : Array.from(text, (_, i) => (at === null ? 0 : frameOf(at)) + ((i + 1) / cps) * fps);
  const keys: Array<number> = [];
  for (let i = 0; i < times.length; i++) {
    const t = times[i];
    if (t === undefined || /\s/.test(text.charAt(i))) continue;
    const last = keys[keys.length - 1];
    if (last === undefined || t - last >= 1.6) keys.push(t);
  }
  const result = { times, keys };
  cache.set(key, result);
  return result;
}

/** Characters shown at `frame`, and how far to lay out (the end of the word being typed). */
export function typedAt(text: string, s: Schedule, frame: number): { readonly visible: number; readonly laid: number } {
  let visible = 0;
  while (visible < s.times.length && (s.times[visible] ?? Infinity) <= frame) visible++;
  let laid = visible;
  while (laid < text.length && !/\s/.test(text.charAt(laid)) && laid > 0 && !/\s/.test(text.charAt(laid - 1))) laid++;
  return { visible, laid };
}
