import { Clip, Film, Track, Transition } from "@tongue-core/film";
import { sound } from "./assets.ts";
import Beacon from "./scenes/beacon.tsx";

export default (
  <Film width={1080} height={1080} fps={30}>
    <Track id="sky">
      <Clip id="day" scene={Beacon} props={{ night: false, length: 16 }} />
      <Transition.Dissolve frames={30} noise="cloud" size={240} />
      <Clip id="night" scene={Beacon} props={{ night: true, length: 55 }} />
      <Transition.Dissolve frames={28} noise="cloud" size={240} />
      <Clip id="dawn" scene={Beacon} props={{ night: false, length: 37 }} />
    </Track>
    <Track id="sound">
      <Clip audio={sound} in={0} out={3.6} />
    </Track>
  </Film>
);
