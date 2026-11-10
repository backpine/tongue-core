// A film's frame size at a render scale. Its own module, with nothing else in it, so code that only
// sizes frames (the player's page, deciding how many fit its cache) doesn't carry the renderer.

export interface FrameSize {
  readonly width: number;
  readonly height: number;
}

/** A film's frame size at a render scale: rounded to even numbers (what video encoders take). */
export function sizeAtScale(film: FrameSize, scale: number): FrameSize {
  const even = (v: number) => Math.max(2, Math.round((v * scale) / 2) * 2);
  return { width: even(film.width), height: even(film.height) };
}
