// Where the timeline is looking: how wide the viewport is, how many pixels a frame takes, and how
// far it is scrolled. Pure: a reducer of intents and the geometry around it. Pixels stay
// fractional; only frames round. Zooming keeps one point still (the pointer, or the playhead), so
// the thing you are looking at stays under your eye.

export interface View {
  /** Viewport width in CSS pixels (the tracks' area, without headers). */
  readonly width: number;
  /** Frames in the film: what the view can scroll over. */
  readonly length: number;
  readonly pxPerFrame: number;
  /** Pixels from frame 0 to the viewport's left edge. */
  readonly scroll: number;
  /** Whether the zoom still follows "the whole film fits" (until someone zooms). */
  readonly fitted: boolean;
}

export type ViewAction =
  | { readonly type: "resize"; readonly width: number }
  | { readonly type: "length"; readonly length: number }
  /** Multiplies the zoom, keeping the frame under `anchor` (viewport pixels) where it is. */
  | { readonly type: "zoom"; readonly factor: number; readonly anchor: number }
  | { readonly type: "zoomTo"; readonly pxPerFrame: number; readonly anchor: number }
  | { readonly type: "scroll"; readonly scroll: number }
  | { readonly type: "fit" }
  /** Shows a frame that is out of view (or near its edges): it goes near the left edge. */
  | { readonly type: "reveal"; readonly frame: number };

/** Closest zoom: a frame this many pixels wide. */
export const MAX_PX_PER_FRAME = 48;
/** Room kept between a revealed frame and the viewport's edge, as a share of its width. */
const REVEAL_MARGIN = 0.1;

export const initialView = (width = 0, length = 0): View => ({ width, length, pxPerFrame: fitZoom(width, length), scroll: 0, fitted: true });

/** The zoom at which the whole film fits the viewport. */
export const fitZoom = (width: number, length: number): number => (width > 0 && length > 0 ? width / length : 1);

/** The furthest out it can zoom: the whole film fits (and never closer than MAX_PX_PER_FRAME). */
const minZoom = (v: View) => Math.min(MAX_PX_PER_FRAME, fitZoom(v.width, v.length));

const clampZoom = (v: View, px: number) => Math.max(minZoom(v), Math.min(MAX_PX_PER_FRAME, px));

/** The scroll limits: frame 0 at the left edge, the end at the right. */
export const maxScroll = (v: View): number => Math.max(0, v.length * v.pxPerFrame - v.width);
const clampScroll = (v: View, scroll: number) => Math.max(0, Math.min(maxScroll(v), scroll));

/** Frame → viewport x (CSS pixels from the viewport's left edge). */
export const frameToX = (v: View, frame: number): number => frame * v.pxPerFrame - v.scroll;
/** Viewport x → the frame under it (fractional). */
export const xToFrame = (v: View, x: number): number => (x + v.scroll) / v.pxPerFrame;

/** The frames in view, [from, to), fractional. */
export const visibleFrames = (v: View): { readonly from: number; readonly to: number } => ({ from: v.scroll / v.pxPerFrame, to: (v.scroll + v.width) / v.pxPerFrame });

function zoomAround(v: View, px: number, anchor: number): View {
  const next = clampZoom(v, px);
  if (next === v.pxPerFrame) return v;
  const frame = xToFrame(v, anchor);
  const zoomed: View = { ...v, pxPerFrame: next, fitted: false };
  return { ...zoomed, scroll: clampScroll(zoomed, frame * next - anchor) };
}

export function reduceView(v: View, action: ViewAction): View {
  switch (action.type) {
    case "resize": {
      if (action.width === v.width) return v;
      const sized: View = { ...v, width: action.width };
      if (v.fitted) return { ...sized, pxPerFrame: fitZoom(action.width, v.length), scroll: 0 };
      const px = clampZoom(sized, v.pxPerFrame);
      const zoomed: View = { ...sized, pxPerFrame: px };
      return { ...zoomed, scroll: clampScroll(zoomed, v.scroll) };
    }
    case "length": {
      if (action.length === v.length) return v;
      const sized: View = { ...v, length: action.length };
      if (v.fitted) return { ...sized, pxPerFrame: fitZoom(v.width, action.length), scroll: 0 };
      const zoomed: View = { ...sized, pxPerFrame: clampZoom(sized, v.pxPerFrame) };
      return { ...zoomed, scroll: clampScroll(zoomed, v.scroll) };
    }
    case "zoom":
      return zoomAround(v, v.pxPerFrame * action.factor, action.anchor);
    case "zoomTo":
      return zoomAround(v, action.pxPerFrame, action.anchor);
    case "scroll": {
      const scroll = clampScroll(v, action.scroll);
      return scroll === v.scroll ? v : { ...v, scroll };
    }
    case "fit": {
      const px = fitZoom(v.width, v.length);
      return v.fitted && v.pxPerFrame === px && v.scroll === 0 ? v : { ...v, pxPerFrame: px, scroll: 0, fitted: true };
    }
    case "reveal": {
      const x = frameToX(v, action.frame), margin = v.width * REVEAL_MARGIN;
      if (x >= margin && x <= v.width - margin) return v;
      // A page on (or back): the frame goes to the left margin, with the view ahead of it.
      const next = clampScroll(v, action.frame * v.pxPerFrame - margin);
      return next === v.scroll ? v : { ...v, scroll: next };
    }
  }
}

/** The stretch of frames a timeline keeps drawn: what is in view and as much again either side,
 *  snapped to a grid of power-of-two frames, so it changes only when the view crosses a step
 *  (scrolling a pixel, or playing, leaves it alone). */
export interface FrameWindow {
  readonly from: number;
  readonly to: number;
}

export function frameWindow(v: View): FrameWindow {
  const { from, to } = visibleFrames(v);
  const span = Math.max(1, to - from);
  const step = 2 ** Math.ceil(Math.log2(span / 2));
  const a = Math.max(0, Math.floor(from / step) * step - step);
  const b = Math.min(v.length, Math.ceil(to / step) * step + step);
  return { from: a, to: Math.max(a, b) };
}

export const sameWindow = (a: FrameWindow, b: FrameWindow): boolean => a.from === b.from && a.to === b.to;
