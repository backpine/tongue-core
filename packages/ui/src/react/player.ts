import { useEffect, useState } from "react";
import { createPlayer, type Player, type PlayerOptions } from "../player/player.ts";

// The player in a React app: made on a canvas once it is mounted, disposed with it, and kept
// rendering at the canvas's own size (fit), so a small view never draws full-size frames.

/** A player on the canvas `ref` holds (null until it is mounted). */
export function usePlayer(ref: { readonly current: HTMLCanvasElement | null }, options: Omit<PlayerOptions, "canvas">): Player | null {
  const [player, setPlayer] = useState<Player | null>(null);
  const { workerUrl, workers } = options;
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const made = createPlayer({ ...options, canvas });
    setPlayer(made);
    const observer = new ResizeObserver(() => made.fit(canvas.clientWidth));
    observer.observe(canvas);
    made.fit(canvas.clientWidth);
    return () => {
      observer.disconnect();
      made.dispose();
      setPlayer(null);
    };
    // One player per canvas and worker script; the other options are only its starting values.
  }, [ref, workerUrl, workers]);
  return player;
}
