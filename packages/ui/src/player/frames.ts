// Rendered frames kept for showing again, under a budget of bytes. A frame is kept at the best
// scale it was rendered at; when the budget is exceeded, the frames furthest from the focus (the
// playhead) go first, and whatever leaves is closed, so an ImageBitmap's memory is released at once.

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

export class FrameCache<T extends Closable> {
  private readonly frames = new Map<number, Cached<T>>();
  private total = 0;
  private focus = 0;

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

  /** Where the playhead is: eviction starts furthest from it. */
  setFocus(frame: number): void {
    this.focus = frame;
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
    const byDistance = [...this.frames.keys()].sort((a, b) => Math.abs(b - this.focus) - Math.abs(a - this.focus));
    for (const frame of byDistance) {
      if (this.total <= this.budget) break;
      if (frame === this.focus) continue;
      const entry = this.frames.get(frame);
      if (entry) this.remove(frame, entry);
    }
  }
}
