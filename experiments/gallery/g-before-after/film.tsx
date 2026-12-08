import { Clip, Film, Track } from "@tongue-core/film";
import { sound } from "./assets.ts";
import Study from "./scenes/elevation.tsx";

export default (
  <Film width={1080} height={1080} fps={30}>
    <Track id="picture">
      <Clip scene={Study} props={{}} />
    </Track>
    <Track id="sound">
      <Clip audio={sound} in={0} out={3.6} />
    </Track>
  </Film>
);
