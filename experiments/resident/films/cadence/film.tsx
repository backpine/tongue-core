import Scene from "./scenes/main.tsx";
import { Clip, Film, Track } from "@tongue-core/film";
import { dial, pulse } from "./assets.ts";
export default (
  <Film width={1920} height={1080} fps={30}>
    <Track id="main">
      <Clip video={dial} in={0} out={6} id="variable" />
    </Track>
    <Track id="clock">
      <Clip scene={Scene} props={{}} id="tick" />
    </Track>
    <Track id="score">
      <Clip audio={pulse} from={0} in={0} out={6} fadeOut={12} id="beat" />
    </Track>
  </Film>
);
