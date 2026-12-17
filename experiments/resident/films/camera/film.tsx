import { Clip, Film, Track } from "@tongue-core/film";
import Scene from "./scenes/main.tsx";
import { microphone } from "./lib/cut.ts";
export default (
  <Film width={1920} height={1080} fps={30} background="#131518">
    <Track id="main">
      <Clip scene={Scene} props={{}} id="picture" />
    </Track>
    <Track id="voice">
      <Clip audio={microphone} from={0} id="speech" />
    </Track>
  </Film>
);
