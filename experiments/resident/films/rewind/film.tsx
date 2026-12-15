import { Clip, Film, Track } from "@tongue-core/film";
import { orbit, pulse } from "./assets.ts";
import Scene from "./scenes/main.tsx";
export default (
  <Film width={1920} height={1080} fps={30}>
    <Track id="main">
      <Clip video={orbit} in={0} out={8} reverse id="backwards" />
    </Track>
    <Track id="time">
      <Clip scene={Scene} props={{}} id="clock" />
    </Track>
    <Track id="score">
      <Clip audio={pulse} from={0} id="beat" />
    </Track>
  </Film>
);
