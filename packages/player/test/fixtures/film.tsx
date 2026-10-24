import { audio, Clip, Film, font, image, scene, Show, t, Track, Transition, Typing, video } from "@tongue/film";

// The film the player check plays: scenes with text, an image, typing (with key sounds), a morph,
// a fade into a video clip (shown as its poster), an inline overlay, and an audio clip.
// tools/player-check.ts writes the imported assets these names point at.

export const inter = font("Inter.woff2", { name: "player-inter" });
export const swatch = image("swatch.png", { name: "player-swatch" });
export const tone = audio("tone.wav", { name: "player-tone" });
export const footage = video("footage.mp4", { name: "player-footage" });

const Card = scene({
  name: "card",
  props: { title: t.string() },
  duration: 45,
  keys: ["title"],
  render: ({ title }) => (
    <div style={{ width: "100%", height: "100%", background: "linear-gradient(135deg, #1b2a3a 0%, #40324a 100%)", display: "flex", alignItems: "center", justifyContent: "center", gap: 28, fontFamily: inter }}>
      <img src={swatch} style={{ width: 140, height: 140, borderRadius: 24, objectFit: "cover", boxShadow: "0 18px 40px rgba(0,0,0,0.45)" }} />
      <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
        <Show from={4} enter="rise">
          <div morph="title" style={{ fontSize: 42, fontWeight: 700, color: "#f4efe6" }}>{title}</div>
        </Show>
        <div style={{ fontSize: 20, color: "#c9c2b6" }}>
          <Typing at={12} cps={20} keys>Frames from Web Workers.</Typing>
        </div>
      </div>
    </div>
  ),
});

const Title = scene({
  name: "title",
  props: { title: t.string() },
  duration: 40,
  keys: ["title"],
  render: ({ title }) => (
    <div style={{ width: "100%", height: "100%", background: "#f3eee4", display: "flex", alignItems: "center", justifyContent: "center", fontFamily: inter }}>
      <div morph="title" style={{ fontSize: 64, fontWeight: 800, color: "#1c2430", letterSpacing: -1 }}>{title}</div>
    </div>
  ),
});

export default (
  <Film width={640} height={360} fps={30} background="#000000">
    <Track id="main">
      <Clip scene={Card} props={{ title: "Tongue player" }} id="card" />
      <Transition.Morph frames={14} />
      <Clip scene={Title} props={{ title: "Tongue player" }} id="title" />
      <Transition.Fade frames={10} />
      <Clip video={footage} in={0} out={1} id="footage" />
    </Track>
    <Track id="overlay">
      <Clip from={0} duration={115} opacity={0.8} id="bar">
        <div style={{ position: "absolute", left: 0, right: 0, bottom: 0, height: 6, background: "#f0a64a" }} />
      </Clip>
    </Track>
    <Track id="audio">
      <Clip audio={tone} out={1.5} gain={-12} fadeOut={10} id="tone" />
    </Track>
  </Film>
);
