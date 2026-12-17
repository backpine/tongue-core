import { Film, Track, Clip, video, audio } from "@tongue-core/film";
const v = video("clock.mp4", { name: "clock" });
const a = audio("clicks.wav", { name: "clicks" });
export default (
  <Film width={320} height={192} fps={30} background="#000000">
    <Track id="picture">
      <Clip video={v} in={0} out={3.2} id="clock" />
    </Track>
    <Track id="sound">
      <Clip audio={a} from={0} id="ticks" />
    </Track>
  </Film>
);
