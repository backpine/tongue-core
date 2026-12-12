// Pictures of the film for a timeline: which frames a clip's filmstrip shows, and a cache of
// preview bitmaps from whatever draws them (the player does: preview(frame, width, signal)).
// Filmstrip frames sit on a power-of-two grid, so zooming within an octave reuses the same
// pictures; requests nobody wants any more are aborted before they are drawn.

/** Something that draws a frame `width` pixels wide (the player). The caller closes the bitmap. */
export interface PreviewSource {
  preview(frame: number, width: number, signal?: AbortSignal): Promise<ImageBitmap>;
}

export interface StripFrame {
  readonly frame: number;
  /** Pixels from the clip's left edge. */
  readonly x: number;
}

/** A clip's filmstrip: a picture every `thumbWidth` pixels or so, each the frame at its left edge,
 *  on a grid of power-of-two frames. Only those within frames [from, to) when given. */
export function filmstrip(clip: { readonly start: number; readonly end: number }, pxPerFrame: number, thumbWidth: number, within?: { readonly from: number; readonly to: number }): ReadonlyArray<StripFrame> {
  if (pxPerFrame <= 0 || clip.end <= clip.start) return [];
  const step = 2 ** Math.max(0, Math.ceil(Math.log2(thumbWidth / pxPerFrame)));
  const from = within?.from ?? clip.start, to = within?.to ?? clip.end;
  const out: Array<StripFrame> = [];
  if (clip.start >= from && clip.start < to) out.push({ frame: clip.start, x: 0 });
  // Grid frames at least half a step past the clip's start (the first picture has that room).
  const gridStart = Math.ceil((clip.start + step / 2) / step) * step;
  for (let f = Math.max(gridStart, Math.ceil(from / step) * step); f < Math.min(clip.end, to); f += step) {
    out.push({ frame: f, x: (f - clip.start) * pxPerFrame });
  }
  return out;
}

interface Pending {
  readonly done: Promise<ImageBitmap>;
  readonly abort: AbortController;
  wanted: number;
}

/** Preview bitmaps at one width, the most recently used kept. Bitmaps leaving it are closed. */
export class PreviewCache {
  private readonly bitmaps = new Map<number, ImageBitmap>();
  private readonly pending = new Map<number, Pending>();
  private readonly listeners = new Set<(frame: number) => void>();
  private generation = 0;

  constructor(private source: PreviewSource | null, readonly width: number, private readonly keep = 400) {}

  /** A frame's bitmap if it is here. */
  get(frame: number): ImageBitmap | null {
    const bitmap = this.bitmaps.get(frame);
    if (!bitmap) return null;
    this.bitmaps.delete(frame);
    this.bitmaps.set(frame, bitmap);
    return bitmap;
  }

  /** Asks for a frame; returns a function to say it isn't wanted any more (the request is aborted
   *  when nobody wants it). Listeners hear when it arrives. */
  want(frame: number): () => void {
    if (this.bitmaps.has(frame) || !this.source) return () => {};
    let p = this.pending.get(frame);
    if (!p) {
      const abort = new AbortController();
      const generation = this.generation;
      const done = this.source.preview(frame, this.width, abort.signal);
      p = { done, abort, wanted: 0 };
      const pending = p;
      this.pending.set(frame, pending);
      done.then(
        (bitmap) => {
          if (generation !== this.generation || this.pending.get(frame) !== pending) return bitmap.close();
          this.pending.delete(frame);
          this.put(frame, bitmap);
          for (const listener of this.listeners) listener(frame);
        },
        () => { if (this.pending.get(frame) === pending) this.pending.delete(frame); },
      );
    }
    p.wanted++;
    const entry = p;
    let released = false;
    return () => {
      if (released) return;
      released = true;
      if (--entry.wanted === 0 && this.pending.get(frame) === entry) {
        // A zoom or selection can remount the same frame before abort settles.
        this.pending.delete(frame);
        entry.abort.abort();
      }
    };
  }

  onArrive(listener: (frame: number) => void): () => void {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  }

  /** A new film (or a rebuild): every picture is out of date. */
  reset(source: PreviewSource | null): void {
    this.source = source;
    this.generation++;
    for (const p of this.pending.values()) p.abort.abort();
    this.pending.clear();
    for (const b of this.bitmaps.values()) b.close();
    this.bitmaps.clear();
  }

  get size(): number {
    return this.bitmaps.size;
  }

  private put(frame: number, bitmap: ImageBitmap): void {
    this.bitmaps.get(frame)?.close();
    this.bitmaps.set(frame, bitmap);
    while (this.bitmaps.size > this.keep) {
      const oldest = this.bitmaps.keys().next();
      if (oldest.done) break;
      this.bitmaps.get(oldest.value)?.close();
      this.bitmaps.delete(oldest.value);
    }
  }
}
