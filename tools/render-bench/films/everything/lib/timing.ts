// The film's sections, in frames at 30 fps: one place for every length the timeline adds up, so
// the narration, the music and the overlays line up with the main track.

export const FPS = 30;

/** Each feature scene. */
export const SCENE = 150;
/** The walkthrough: two big videos zooming inside cards over a blurred backdrop. */
export const WALKTHROUGH = 600;
export const MORPH_A = 90;
export const MORPH_B = 120;

/** Timeline footage: clip.mp4 2–6 s at double speed, 0–2 s reversed, a frozen frame, vfr.mp4 0–2 s
 *  at half speed, then a still image. */
export const FOOTAGE = { fast: 60, reversed: 60, frozen: 30, slow: 120, still: 60 };
const footage = FOOTAGE.fast + FOOTAGE.reversed + FOOTAGE.frozen + FOOTAGE.slow + FOOTAGE.still;

/** Where each part of the main track starts. */
export const AT = {
  footage: 6 * SCENE,
  walkthrough: 6 * SCENE + footage,
  morph: 6 * SCENE + footage + WALKTHROUGH,
  narration: 6 * SCENE + footage + WALKTHROUGH + MORPH_A + MORPH_B,
};

/** The narration scene: the voice's length plus a beat. */
export const NARRATION_TAIL = 20;
