// Type tests for the style contract: what agents read when they write a scene. A wrong property or
// shape has to be a compile error, because at run time drawing would otherwise ignore or reject it.
import { audio, Clip, font, image, Mask, MotionBlur, now, Transition, video, type BlendMode, type Corners, type FontAsset, type Style } from "@tongue-core/film";

const photo = image("photo.jpg");

export const origin: ReadonlyArray<Style> = [
  { transformOrigin: [0, 0] },
  { transformOrigin: [0.6, 0.55] },
];

// @ts-expect-error: a pair of fractions, not a CSS string.
export const originString: Style = { transformOrigin: "left top" };
// @ts-expect-error: exactly two numbers.
export const originThree: Style = { transformOrigin: [0, 0, 0] };

// Paths: a stroke's properties, each with its own type.
export const stroked = (
  <svg viewBox="0 0 10 10">
    <path d="M0 0H10" stroke="#fff" strokeWidth={2} strokeCap="round" strokeJoin="bevel" trim={0.5} />
    <path d="M0 0H10" stroke="#fff" trim={[0.2, 0.6]} fill="none" />
  </svg>
);
// @ts-expect-error: caps are butt, round or square.
export const badCap = <path d="M0 0" strokeCap="flat" />;
// @ts-expect-error: joins are miter, round or bevel.
export const badJoin = <path d="M0 0" strokeJoin="sharp" />;
// @ts-expect-error: strokeWidth is a number of viewBox units.
export const badWidth = <path d="M0 0" strokeWidth="2px" />;
// @ts-expect-error: trim is a fraction or a [from, to] pair, not three numbers.
export const badTrim = <path d="M0 0" trim={[0, 1, 2]} />;

// Color filters and blending.
export const filtered: Style = { contrast: 1.2, hueRotate: -14, blend: "color-dodge" };
export const modes: ReadonlyArray<BlendMode> = ["normal", "multiply", "screen", "overlay", "soft-light", "color-dodge"];
// @ts-expect-error: not a blend mode this contract offers.
export const badBlend: Style = { blend: "difference" };
// @ts-expect-error: degrees, as a number.
export const badHue: Style = { hueRotate: "14deg" };

// Masks: `by` is required markup, `invert` a flag, the rest as any box.
export const masked = (
  <Mask by={<div>WALNUT</div>} invert style={{ opacity: 0.5 }}>
    <img src={photo} />
  </Mask>
);
export const maskedSimply = <Mask by={<svg viewBox="0 0 1 1"><path d="M0 0H1V1Z" /></svg>}>hello</Mask>;
// @ts-expect-error: a mask needs a shape.
export const noShape = <Mask><img src={photo} /></Mask>;
// @ts-expect-error: invert is a flag.
export const invertText = <Mask by={<div />} invert="yes" />;

// Perspective is a camera distance and a vanishing point.
export const view: Style = { perspective: 2300, perspectiveOrigin: [0.5, 0.5] };
// @ts-expect-error: a distance in pixels, not CSS.
export const viewText: Style = { perspective: "2300px" };

// Corners: exactly four points.
const quad: Corners = [[0, 0], [100, 10], [100, 90], [0, 100]];
export const mapped = <img src={photo} corners={quad} />;
export const mappedBox = <div corners={[[0, 0], [1, 0], [1, 1], [0, 1]]} />;
// @ts-expect-error: three points aren't a quad.
export const triangle = <img src={photo} corners={[[0, 0], [1, 0], [1, 1]]} />;
// @ts-expect-error: points are pairs.
export const flat = <img src={photo} corners={[0, 0, 1, 0, 1, 1, 0, 1]} />;

// Motion blur draws through a function, so each sample can read its own moment.
export const blurred = <MotionBlur shutter={180} samples={8} render={() => <div style={{ x: now().progress(0, 10) * 100 }} />} />;
export const blurredPlain = <MotionBlur render={() => <div />} style={{ opacity: 0.5 }} />;
// @ts-expect-error: markup was worked out already, once: it can't differ between samples.
export const blurredMarkup = <MotionBlur render={<div />} />;
// @ts-expect-error: it needs something to draw.
export const blurredNothing = <MotionBlur />;
// @ts-expect-error: children would be worked out once, so they aren't accepted.
export const blurredChildren = <MotionBlur render={() => <div />}><div /></MotionBlur>;
// @ts-expect-error: samples is a count.
export const blurredText = <MotionBlur render={() => <div />} samples="8" />;

// Text and shadows.
export const serif: FontAsset = font("Serif.ttf", { italic: "Serif-Italic.ttf" });
export const text: Style = { fontStyle: "italic", fontAxes: { SOFT: 100, WONK: 0 }, textShadow: "0 2px 40px rgba(0,0,0,0.45)", boxShadow: "inset 8px 10px 22px rgba(0,0,0,0.55)" };
// @ts-expect-error: italic or normal, there is no oblique.
export const oblique: Style = { fontStyle: "oblique" };
// @ts-expect-error: axis values are numbers.
export const axisText: Style = { fontAxes: { SOFT: "100" } };
// @ts-expect-error: the italic file is a path.
export const italicAsset = font("Serif.ttf", { italic: true });

// Blending a whole clip, on any kind of clip that has a picture.
const footage = video("footage.mp4");
const sound = audio("sound.mp3");
export const blendedClips = [
  <Clip image={photo} duration={30} blend="overlay" />,
  <Clip video={footage} blend="screen" />,
  <Clip duration={30} blend="multiply"><div /></Clip>,
];
// @ts-expect-error: not a mode this contract offers.
export const clipBadBlend = <Clip image={photo} duration={30} blend="difference" />;
// @ts-expect-error: audio has no picture to blend.
export const clipAudioBlend = <Clip audio={sound} blend="screen" />;

// Dissolves.
export const dissolves = [
  <Transition.Dissolve />,
  <Transition.Dissolve frames={24} noise="ridged" size={160} edge="#ffb765" />,
];
// @ts-expect-error: the patterns are cloud and ridged.
export const dissolveBadNoise = <Transition.Dissolve noise="plasma" />;
// @ts-expect-error: size is a number of pixels.
export const dissolveBadSize = <Transition.Dissolve size="big" />;
