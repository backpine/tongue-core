import { audio, Center, Clip, Fill, Film, font, scene, Stage, t, Track, Transition, video } from "@tongue-core/film";

// The SDK's test film: a titled scene, a fade into a video clip, a tone underneath. Small enough
// to import, plan and render in a test.

const figtree = font("fonts/Figtree.woff2", { name: "tiny-figtree" });
const pattern = video("media/pattern.mp4", { name: "tiny-pattern" });
const tone = audio("media/tone.m4a", { name: "tiny-tone" });

const Title = scene({
  name: "title",
  props: { text: t.string() },
  duration: 20,
  render: ({ text }) => (
    <Stage>
      <Fill color="#1b2a4a" />
      <Center>
        <div style={{ fontFamily: figtree, fontSize: 40, fontWeight: 700, color: "#ffffff" }}>{text}</div>
      </Center>
    </Stage>
  ),
});

export default (
  <Film width={320} height={180} fps={30} background="#000000">
    <Track id="main">
      <Clip scene={Title} props={{ text: "Tiny" }} id="title" />
      <Transition.Fade frames={6} />
      <Clip video={pattern} in={0} out={1} id="pattern" />
    </Track>
    <Track id="sound">
      <Clip audio={tone} from={0} id="tone" />
    </Track>
  </Film>
);
