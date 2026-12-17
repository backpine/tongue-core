import { Clip, Film, Track } from "@tongue-core/film";
import Scene from "./scenes/main.tsx";
import { pulse } from "./assets.ts";
export default (
  <Film width={1920} height={1080} fps={30} background="#131518">
    <Track id="main">
      <Clip scene={Scene} props={{}} id="picture" />
    </Track>
    <Track id="score">
      <Clip audio={pulse} from={0} in={0} out={6} id="pulses" />
    </Track>
  </Film>
);
