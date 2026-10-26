// Type tests for scenes and clips: a clip's props are checked against its scene, each kind of clip
// takes only its own props, and kits are typed inside scenes.
import { audio, Clip, font, image, scene, t, Transition, video, voiceover, type Node } from "@tongue-core/film";
import { expectType } from "./expect.ts";

const Pricing = scene({
  name: "pricing",
  props: { headline: t.string(), price: t.number(), note: t.optional(t.string()) },
  duration: 90,
  render: ({ headline, price, note }) => {
    expectType<string>(headline);
    expectType<number>(price);
    expectType<string | undefined>(note);
    return <div>{headline}</div>;
  },
});
const Logo = scene({ name: "logo", duration: 30, render: () => <div /> });
const broll = video("broll.mp4");
const photo = image("photo.jpg");
const bed = audio("bed.mp3");

// Scene clips: props must match the scene.
export const ok: ReadonlyArray<Node> = [
  <Clip scene={Pricing} props={{ headline: "Plans", price: 9 }} />,
  <Clip scene={Pricing} props={{ headline: "Plans", price: 9, note: "monthly" }} from={30} id="pricing" />,
  <Clip scene={Logo} />,
  <Clip video={broll} in={2} out={5} speed={1.5} reverse fit="contain" opacity={0.8} />,
  <Clip image={photo} duration={60} />,
  <Clip audio={bed} gain={-12} fadeIn={30} fadeOut={30} />,
  <Clip duration={45}><div /></Clip>,
  <Transition.Morph frames={20} others={{ exit: "recede" }} />,
  <Transition.Wipe direction="up" />,
];

// @ts-expect-error: `price` is missing.
export const missing = <Clip scene={Pricing} props={{ headline: "Plans" }} />;
// @ts-expect-error: `headline` must be text.
export const wrongType = <Clip scene={Pricing} props={{ headline: 1, price: 9 }} />;
// @ts-expect-error: `extra` is not a prop of the scene.
export const unknownProp = <Clip scene={Pricing} props={{ headline: "Plans", price: 9, extra: true }} />;
// @ts-expect-error: the scene has required props.
export const noProps = <Clip scene={Pricing} />;
// @ts-expect-error: a video clip takes no props.
export const propsOnVideo = <Clip video={broll} props={{}} />;
// @ts-expect-error: a clip is one kind only.
export const twoKinds = <Clip scene={Logo} video={broll} />;
// @ts-expect-error: speed is for video and audio.
export const speedOnImage = <Clip image={photo} speed={2} duration={30} />;
// @ts-expect-error: audio has no opacity.
export const opacityOnAudio = <Clip audio={bed} opacity={0.5} />;
// @ts-expect-error: the voice clip needs a voiceover, not an audio asset.
export const voiceFromAudio = <Clip voice={bed} />;
export const voiceOk = <Clip voice={voiceover({ audio: bed, transcript: { words: [] }, fps: 30 })} />;

// Kits are typed inside scenes.
const brand = t.kit({ colors: t.object({ brand: t.color() }), display: t.font() });
export const Hero = scene({
  kit: brand,
  duration: 10,
  render: (_props, kit) => <div style={{ color: kit.colors.brand, fontFamily: kit.display }} />,
});
export const Typo = scene({
  kit: brand,
  duration: 10,
  // @ts-expect-error: `colrs` is not in the kit.
  render: (_props, kit) => <div style={{ color: kit.colrs.brand }} />,
});

// Styles are typed: a font is an asset, not a name.
export const fontOk = <div style={{ fontFamily: font("inter.ttf"), fontSize: 40 }} />;
// @ts-expect-error: fontFamily takes a font asset.
export const fontName = <div style={{ fontFamily: "Inter" }} />;
