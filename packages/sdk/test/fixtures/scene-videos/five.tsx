import { Clip, Fill, Film, scene, Stage, Track, video } from "@tongue-core/film";

// Five <video>s of one file in a scene, each from its own place: one film frame shows five frames of
// the file at once, more than the decoder keeps for a video between film frames.

const pattern = video("media/pattern.mp4", { name: "scene-pattern" });

const Five = scene({
  name: "five",
  props: {},
  duration: 30,
  render: () => (
    <Stage>
      <Fill color="#101010" />
      {[0, 0.3, 0.6, 0.9, 1.2].map((seconds, i) => (
        <video src={pattern} in={seconds} style={{ position: "absolute", left: i * 64, top: 72, width: 64, height: 36 }} />
      ))}
    </Stage>
  ),
});

export default (
  <Film width={320} height={180} fps={30} background="#000000">
    <Track id="main">
      <Clip scene={Five} props={{}} id="five" />
    </Track>
  </Film>
);
