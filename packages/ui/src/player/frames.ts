// Rendered frames kept for showing again, under a budget of bytes. A frame is kept at the best
// scale it was rendered at; when the budget is exceeded, frames go by how little they are worth to
// the focus (the playhead): paused, the furthest from it on either side; playing, every frame
// behind it first (they won't be shown again), then the furthest ahead. Whatever leaves is closed,
// so an ImageBitmap's memory is released at once.

export interface Closable {
  close(): void;
}

export interface Cached<T> {
  readonly value: T;
  readonly scale: number;
  readonly bytes: number;
  /** False when something stood in for part of it (a video's poster for its frames). */
  readonly exact: boolean;
}

/** What eviction keeps: the frames around the focus (paused: someone may step either way), or the
 *  frames ahead of it (playing: what has been played is the first to go). */
export type Keep = "around" | "ahead";

export class FrameCache<T extends Closable> {
  private readonly frames = new Map<number, Cached<T>>();
  private total = 0;
  private focus = 0;
  private keep: Keep = "around";
  private step = 1;
  private last = Infinity;

  constructor(private readonly budget: number) {}

  /** The best scale `frame` is cached at, or null. */
  scaleOf(frame: number): number | null {
    return this.frames.get(frame)?.scale ?? null;
  }

  /** True when `frame` is cached at `scale` or better. */
  has(frame: number, scale = 0): boolean {
    const hit = this.frames.get(frame);
    return hit !== undefined && hit.scale >= scale;
  }

  get(frame: number): Cached<T> | undefined {
    return this.frames.get(frame);
  }

  /** Keeps the better of what is there and what arrived (sharper; exact over stood-in), closing
   *  the other, then keeps to the budget. */
  put(frame: number, value: T, scale: number, bytes: number, exact = true): void {
    const old = this.frames.get(frame);
    if (old && (old.scale > scale || (old.scale === scale && (old.exact || !exact)))) {
      value.close();
      return;
    }
    if (old) this.remove(frame, old);
    this.frames.set(frame, { value, scale, bytes, exact });
    this.total += bytes;
    this.trim();
  }

  /** Where the playhead is, and what eviction keeps around it. */
  setFocus(frame: number, keep: Keep = "around", step = 1, last = Infinity): void {
    this.focus = frame;
    this.keep = keep;
    this.step = step;
    this.last = last;
  }

  /** How many frames of `bytes` each the budget holds (at least one: the focus is never evicted). */
  capacity(bytes: number): number {
    return Math.max(1, Math.floor(this.budget / bytes));
  }

  /** The cached frame nearest `frame`, at most `radius` away (the earlier one on a tie). */
  nearest(frame: number, radius: number): number | null {
    for (let k = 0; k <= radius; k++) {
      if (this.frames.has(frame - k)) return frame - k;
      if (this.frames.has(frame + k)) return frame + k;
    }
    return null;
  }

  clear(): void {
    for (const entry of this.frames.values()) entry.value.close();
    this.frames.clear();
    this.total = 0;
  }

  get bytes(): number {
    return this.total;
  }

  get size(): number {
    return this.frames.size;
  }

  exactRanges(): ReadonlyArray<{ readonly from: number; readonly to: number }> {
    const frames = [...this.frames].filter(([, value]) => value.exact).map(([frame]) => frame).sort((a, b) => a - b);
    const ranges: Array<{ from: number; to: number }> = [];
    for (const frame of frames) {
      const last = ranges[ranges.length - 1];
      if (last?.to === frame) last.to++;
      else ranges.push({ from: frame, to: frame + 1 });
    }
    return ranges;
  }

  private remove(frame: number, entry: Cached<T>): void {
    entry.value.close();
    this.frames.delete(frame);
    this.total -= entry.bytes;
  }

  private trim(): void {
    if (this.total <= this.budget) return;
    const evictFirst = (frame: number) => Number(this.keep === "ahead" && (
      frame < this.focus || (frame !== this.last && (frame - this.focus) % this.step !== 0)
    ));
    // Least worth first: playing, every frame behind the focus before any ahead; then the furthest.
    const byWorth = [...this.frames.keys()].sort((a, b) => evictFirst(b) - evictFirst(a) || Math.abs(b - this.focus) - Math.abs(a - this.focus));
    for (const frame of byWorth) {
      if (this.total <= this.budget) break;
      if (frame === this.focus) continue;
      const entry = this.frames.get(frame);
      if (entry) this.remove(frame, entry);
    }
  }
}
