import { Clip, Fill, Film, scene, Stage, Track, video } from "@tongue-core/film";

// Two <video>s of one file in a scene, the way a wall of cards shows one card twice. The left one
// starts 0.2 s before the file ends, so it reaches the last frame (59) on film frame 5 and holds it
// there; the right one plays on from the start. Every film frame needs both.

const pattern = video("media/pattern.mp4", { name: "scene-pattern" });

const Held = scene({
  name: "held",
  props: {},
  duration: 30,
  render: () => (
    <Stage>
      <Fill color="#101010" />
      <video src={pattern} in={1.8} style={{ position: "absolute", left: 0, top: 45, width: 160, height: 90 }} />
      <video src={pattern} in={0} style={{ position: "absolute", left: 160, top: 45, width: 160, height: 90 }} />
    </Stage>
  ),
});

export default (
  <Film width={320} height={180} fps={30} background="#000000">
    <Track id="main">
      <Clip scene={Held} props={{}} id="held" />
    </Track>
  </Film>
);
