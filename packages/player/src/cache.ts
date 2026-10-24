// Rendered frames kept around the playhead. A frame rendered at a higher scale serves a lower
// one; whatever is replaced or dropped is closed (an ImageBitmap's memory is released).

export interface Closable {
  close(): void;
}

export interface Cached<T extends Closable> {
  readonly value: T;
  readonly scale: number;
}

export class FrameCache<T extends Closable> {
  private readonly frames = new Map<number, Cached<T>>();

  /** True when `frame` is cached at `scale` or better. */
  has(frame: number, scale = 0): boolean {
    const hit = this.frames.get(frame);
    return hit !== undefined && hit.scale >= scale;
  }

  get(frame: number): Cached<T> | undefined {
    return this.frames.get(frame);
  }

  /** Keeps the better of what is there and what arrived; closes the other. */
  put(frame: number, value: T, scale: number): void {
    const old = this.frames.get(frame);
    if (old && old.scale >= scale) {
      value.close();
      return;
    }
    old?.value.close();
    this.frames.set(frame, { value, scale });
  }

  drop(frame: number): void {
    this.frames.get(frame)?.value.close();
    this.frames.delete(frame);
  }

  clear(): void {
    for (const entry of this.frames.values()) entry.value.close();
    this.frames.clear();
  }

  keys(): IterableIterator<number> {
    return this.frames.keys();
  }

  get size(): number {
    return this.frames.size;
  }
}
